// Every way to look at a crawl as a spreadsheet. Each table says which rows it
// has, its columns, and the quick filters that matter for it.

import type { Page } from "./types";
import { num, secs, size, type Site, type SitePage } from "./site";
import { searchFor } from "./google";

export interface Row { id: string; p: SitePage | null; u: string; [k: string]: unknown }
export interface Col { key: string; name: string; w: number; num?: boolean; get: (r: Row) => string | number | null | undefined; show?: (r: Row) => string; bad?: (r: Row) => boolean; page?: boolean }
export interface Filter { name: string; test: (r: Row) => boolean; good?: boolean }
export interface Table { id: string; name: string; group: string; note: string; rows: (s: Site) => Row[]; cols: (s: Site) => Col[]; filters: Filter[]; most?: string; /** Lowest first. */ up?: boolean; empty?: string; /** Checks this table is about. */ fixes?: RegExp }

const f = (r: Row) => r.p!.full!;
const pages = (s: Site): Row[] => s.pages.filter((p) => p.full).map((p) => ({ id: p.u, p, u: p.u }));
const live = (s: Site) => pages(s).filter((r) => f(r).status === 200);
const PAGE: Col = { key: "page", name: "Page", w: 230, get: (r) => r.p?.name ?? r.u, page: true };
const PATH: Col = { key: "address", name: "Address", w: 240, get: (r) => r.p?.path ?? r.u };
const n = (key: string, name: string, get: (p: Page, r: Row) => number | null | undefined, o: Partial<Col> = {}): Col => ({ key, name, w: 92, num: true, get: (r) => get(f(r), r), show: (r) => { const v = get(f(r), r); return v == null ? "" : num(v); }, ...o });
const t = (key: string, name: string, get: (p: Page, r: Row) => string | null | undefined, w = 180, o: Partial<Col> = {}): Col => ({ key, name, w, get: (r) => get(f(r), r) ?? "", ...o });
const yes = (key: string, name: string, get: (p: Page) => boolean | undefined, w = 110, badWhen: boolean | null = false): Col => ({ key, name, w, get: (r) => (get(f(r)) ? "Yes" : "No"), bad: (r) => badWhen !== null && !!get(f(r)) === badWhen });

/** Rows that also know how many pages share the same words. */
function shared(s: Site, get: (p: Page) => string | null | undefined): Row[] {
  const l = live(s), c = new Map<string, number>();
  for (const r of l) { const v = get(f(r))?.trim().toLowerCase(); if (v) c.set(v, (c.get(v) ?? 0) + 1); }
  return l.map((r) => ({ ...r, same: c.get(get(f(r))?.trim().toLowerCase() ?? "") ?? 0 }));
}
const same = (r: Row) => (r.same as number) > 1;
let pen: CanvasRenderingContext2D | null = null;
/** How wide words are in a Google result, in pixels. */
const wide = (s: string | null | undefined, font: string) => { if (!s) return 0; pen ??= document.createElement("canvas").getContext("2d"); if (!pen) return 0; if (pen.font !== font) pen.font = font; return Math.round(pen.measureText(s).width); };
const T = "20px Arial", D = "14px Arial";

const kb = (r: Row) => size(f(r).sizeBytes);
const REGION: Record<string, string> = { nav: "Menu", header: "Header", footer: "Footer", content: "Page text", aside: "Side" };

/** One row for every link on every page. */
function links(s: Site, want: (internal: boolean) => boolean): Row[] {
  const loose = (u: string) => u.split("#")[0].replace(/\/$/, ""), find = new Map([...s.by].map(([u, p]) => [loose(u), p])), dead = new Map((s.result?.brokenLinks ?? []).map((b) => [loose(b.url), b.status]));
  const host = s.host, out: Row[] = [];
  for (const p of s.pages) {
    const g = p.full;
    if (!g) continue;
    const meta = g.linkMeta?.length ? g.linkMeta : [...g.internalLinks, ...g.externalLinks].map((url) => ({ url, anchor: "", region: "" }));
    meta.forEach((m, i) => {
      const to = find.get(loose(m.url)); let inside = !!to;
      if (!to) try { inside = new URL(m.url).host.replace(/^www\./, "") === host; } catch { return; }
      if (!want(inside)) return;
      const hop = to?.full?.redirectChain.length && loose(to.u) !== loose(m.url) ? to.full.redirectChain[0].status : 0;
      out.push({ id: `${p.u}#${i}`, p, u: p.u, to: m.url, toPage: to ?? null, text: m.anchor, where: REGION[m.region] ?? m.region, status: dead.get(loose(m.url)) ?? (hop || to?.status || null) });
    });
  }
  return out;
}
const LINKS: Col[] = [
  { ...PAGE, name: "On this page", w: 190 }, { key: "to", name: "Goes to", w: 330, get: (r) => String(r.to) }, { key: "text", name: "Link text", w: 200, get: (r) => String(r.text) || "", show: (r) => String(r.text) || "No text", bad: (r) => !r.text },
  { key: "where", name: "Where", w: 90, get: (r) => String(r.where ?? "") }, { key: "status", name: "Answer", w: 80, num: true, get: (r) => r.status as number | null, show: (r) => (r.status === null ? "" : r.status === 0 ? "None" : String(r.status)), bad: (r) => r.status !== null && (r.status === 0 || (r.status as number) >= 400) },
];
const VAGUE = /^(click here|here|read more|learn more|more|this|link|see more|find out more|continue|details)\W*$/i;
const upper = (p: SitePage) => /[A-Z]/.test(p.path);

export const TABLES: Table[] = [
  {
    id: "all", name: "Every page", group: "Pages", fixes: /./, note: "The main numbers for each page", most: "score", up: true, rows: pages,
    cols: () => [PAGE, t("title", "Title", (p) => (p.status === 200 ? p.title : p.status ? `${p.status} error` : "Didn’t answer"), 250, { bad: (r) => f(r).status !== 200 || !f(r).title }),
      { key: "problems", name: "Problems", w: 100, num: true, get: (r) => r.p!.issues.length, show: (r) => (r.p!.issues.length ? String(r.p!.issues.length) : "") },
      n("score", "Score", (p) => p.seoScore, { w: 84 }), { key: "clicks", name: "Clicks away", w: 104, num: true, get: (r) => r.p!.clicks ?? 999, show: (r) => (r.p!.clicks === null ? "Cut off" : String(r.p!.clicks)), bad: (r) => r.p!.clicks === null }, { key: "from", name: "Links in", w: 80, num: true, get: (r) => r.p!.from, show: (r) => num(r.p!.from), bad: (r) => !r.p!.from && r.p!.path !== "/" }, n("out", "Links out", (p) => p.internalLinks.length + p.externalLinks.length, { w: 86 }), n("words", "Words", (p) => p.wordCount, { w: 76 }), n("speed", "Speed", (p) => p.responseTimeMs, { w: 80, show: (r) => secs(f(r).responseTimeMs), bad: (r) => f(r).responseTimeMs > 1500 }), n("size", "Size", (p) => p.sizeBytes, { w: 80, show: kb }), t("section", "Section", (_, r) => r.p!.group, 120), PATH],
    filters: [{ name: "Has a big problem", test: (r) => r.p!.issues.some((i) => i.severity === "error") }, { name: "Nothing to fix", test: (r) => !r.p!.issues.length, good: true }, { name: "Cut off from home", test: (r) => r.p!.clicks === null }, { name: "4 clicks or more", test: (r) => (r.p!.clicks ?? 0) >= 4 }],
  },
  {
    id: "codes", name: "Status codes", group: "Pages", fixes: /^(connection|server|client)-error|^redirect|slow-response|soft-404/, note: "What each address answers with", rows: (s) => (s.result?.pages ?? []).map((g) => { const p = s.by.get(g.finalUrl) ?? s.by.get(g.url) ?? null; return { id: g.url, p, u: g.url, g }; }),
    cols: () => { const g = (r: Row) => r.g as Page, first = (r: Row) => g(r).redirectChain[0]?.status ?? g(r).status; return [
      { key: "url", name: "Address", w: 380, get: (r) => r.u, page: true }, { key: "code", name: "Answer", w: 84, num: true, get: first, show: (r) => (first(r) ? String(first(r)) : "None"), bad: (r) => !first(r) || first(r) >= 400 }, { key: "end", name: "Ends up at", w: 320, get: (r) => (g(r).redirectChain.length ? g(r).finalUrl : "") }, { key: "hops", name: "Hops", w: 68, num: true, get: (r) => g(r).redirectChain.length || null, bad: (r) => g(r).redirectChain.length > 1 }, { key: "type", name: "Type", w: 150, get: (r) => g(r).contentType ?? "" }, { key: "server", name: "Server", w: 120, get: (r) => g(r).server ?? "" }, { key: "why", name: "Error", w: 200, get: (r) => g(r).error ?? "" }]; },
    filters: [{ name: "Works", good: true, test: (r) => (r.g as Page).status === 200 && !(r.g as Page).redirectChain.length }, { name: "Redirects", test: (r) => (r.g as Page).redirectChain.length > 0 }, { name: "Not found", test: (r) => { const c = (r.g as Page).status; return c >= 400 && c < 500; } }, { name: "Server error", test: (r) => (r.g as Page).status >= 500 }, { name: "No answer", test: (r) => (r.g as Page).status === 0 }],
  },
  {
    id: "urls", name: "Addresses", group: "Pages", fixes: /^url-/, note: "How the addresses are written", rows: pages,
    cols: () => [{ ...PATH, w: 420, page: true }, { key: "len", name: "Length", w: 80, num: true, get: (r) => r.u.length, bad: (r) => r.u.length > 115 }, { key: "depth", name: "Folders", w: 80, num: true, get: (r) => r.p!.path.split("/").filter(Boolean).length }, t("section", "Section", (_, r) => r.p!.group, 140)],
    filters: [{ name: "Too long", test: (r) => r.u.length > 115 }, { name: "Capital letters", test: (r) => upper(r.p!) }, { name: "Underscores", test: (r) => r.p!.path.includes("_") }, { name: "Has a ?", test: (r) => r.p!.path.includes("?") }, { name: "Odd characters", test: (r) => /%|[^\x20-\x7e]/.test(r.p!.path) }],
  },
  {
    id: "titles", name: "Titles", group: "In Google", fixes: /title/, note: "The blue line in a Google result", rows: (s) => shared(s, (p) => p.title),
    cols: () => [PAGE, t("title", "Title", (p) => p.title, 420, { show: (r) => f(r).title ?? "No title", bad: (r) => !f(r).title }), n("len", "Letters", (p) => p.title?.length ?? 0, { w: 80, bad: (r) => (f(r).title?.length ?? 0) > 60 }), n("px", "Width", (p) => wide(p.title, T), { w: 80, show: (r) => `${wide(f(r).title, T)} px`, bad: (r) => wide(f(r).title, T) > 580 }), { key: "same", name: "Same on", w: 100, num: true, get: (r) => r.same as number, show: (r) => (same(r) ? `${num(r.same as number)} pages` : ""), bad: same }, n("many", "Title tags", (p) => p.markup?.titleCount, { bad: (r) => (f(r).markup?.titleCount ?? 1) > 1 })],
    filters: [{ name: "Missing", test: (r) => !f(r).title }, { name: "Google cuts it off", test: (r) => wide(f(r).title, T) > 580 }, { name: "Too short", test: (r) => !!f(r).title && f(r).title!.length < 30 }, { name: "Shared", test: same }, { name: "Same as the heading", test: (r) => !!f(r).title && f(r).title === f(r).h1[0] }, { name: "More than one", test: (r) => (f(r).markup?.titleCount ?? 1) > 1 }],
  },
  {
    id: "descriptions", name: "Descriptions", group: "In Google", fixes: /description/, note: "The grey words under it", rows: (s) => shared(s, (p) => p.metaDescription),
    cols: () => [PAGE, t("description", "Description", (p) => p.metaDescription, 520, { show: (r) => f(r).metaDescription ?? "No description", bad: (r) => !f(r).metaDescription }), n("len", "Letters", (p) => p.metaDescription?.length ?? 0, { w: 80, bad: (r) => (f(r).metaDescription?.length ?? 0) > 160 }), n("px", "Width", (p) => wide(p.metaDescription, D), { w: 86, show: (r) => `${num(wide(f(r).metaDescription, D))} px` }), { key: "same", name: "Same on", w: 100, num: true, get: (r) => r.same as number, show: (r) => (same(r) ? `${num(r.same as number)} pages` : ""), bad: same }],
    filters: [{ name: "Missing", test: (r) => !f(r).metaDescription }, { name: "Google cuts it off", test: (r) => (f(r).metaDescription?.length ?? 0) > 160 }, { name: "Too short", test: (r) => !!f(r).metaDescription && f(r).metaDescription!.length < 70 }, { name: "Shared", test: same }, { name: "More than one", test: (r) => (f(r).markup?.metaDescriptionCount ?? 1) > 1 }],
  },
  {
    id: "index", name: "Indexing", group: "In Google", fixes: /noindex|nofollow$|robots|canonical|sitemap|amp-/, note: "Which pages Google may show, and why not", rows: live,
    cols: () => [PAGE, yes("can", "Can show", (p) => p.indexable, 100), t("why", "Why not", (p) => p.indexability, 170), t("canonical", "Canonical", (p) => p.canonical, 340, { show: (r) => f(r).canonical ?? "None", bad: (r) => !f(r).canonical || f(r).canonicalized }), t("robots", "Robots tag", (p) => p.metaRobots, 150), t("xrobots", "X-Robots-Tag", (p) => p.xRobotsTag, 140), n("canonicals", "Canonicals", (p) => p.markup?.canonicalCount, { bad: (r) => (f(r).markup?.canonicalCount ?? 1) > 1 }), t("prev", "Previous page", (p) => p.markup?.relPrev, 160), t("next", "Next page", (p) => p.markup?.relNext, 160), t("amp", "AMP", (p) => p.markup?.ampUrl, 160)],
    filters: [{ name: "Can’t show", test: (r) => !f(r).indexable }, { name: "Points elsewhere", test: (r) => f(r).canonicalized }, { name: "No canonical", test: (r) => !f(r).canonical }, { name: "noindex", test: (r) => /noindex/i.test(`${f(r).metaRobots} ${f(r).xRobotsTag}`) }, { name: "nofollow", test: (r) => /nofollow/i.test(`${f(r).metaRobots} ${f(r).xRobotsTag}`) }, { name: "Canonicals disagree", test: (r) => !!f(r).markup?.canonicalConflict }],
  },
  {
    id: "search", name: "Search Console", group: "In Google", note: "Clicks from Google, next to each page", most: "clicks", empty: "gsc", rows: (s) => { const g = searchFor(s.host); return g ? live(s).map((r) => ({ ...r, g: g.get(r.u.replace(/\/$/, "")) ?? null })) : []; },
    cols: () => { const g = (r: Row, k: "clicks" | "shown" | "place") => (r.g as Record<string, number> | null)?.[k] ?? 0; return [PAGE, { key: "clicks", name: "Clicks", w: 90, num: true, get: (r) => g(r, "clicks"), show: (r) => num(g(r, "clicks")) }, { key: "shown", name: "Times shown", w: 110, num: true, get: (r) => g(r, "shown"), show: (r) => num(g(r, "shown")) }, { key: "rate", name: "Clicked", w: 86, num: true, get: (r) => (g(r, "shown") ? g(r, "clicks") / g(r, "shown") : 0), show: (r) => (g(r, "shown") ? `${((100 * g(r, "clicks")) / g(r, "shown")).toFixed(1)}%` : "") }, { key: "place", name: "Position", w: 86, num: true, get: (r) => g(r, "place") || 999, show: (r) => (g(r, "place") ? g(r, "place").toFixed(1) : "") }, t("title", "Title", (p) => p.title, 320), { key: "problems", name: "Problems", w: 92, num: true, get: (r) => r.p!.issues.length }, { key: "from", name: "Links in", w: 80, num: true, get: (r) => r.p!.from }]; },
    filters: [{ name: "Just off page one", test: (r) => { const g = r.g as { place: number; shown: number } | null; return !!g && g.place > 10 && g.place <= 20; } }, { name: "Shown, never clicked", test: (r) => { const g = r.g as { clicks: number; shown: number } | null; return !!g && g.shown > 20 && !g.clicks; } }, { name: "Never shown", test: (r) => !r.g }, { name: "Clicked, but has problems", test: (r) => !!(r.g as { clicks: number } | null)?.clicks && r.p!.issues.some((i) => i.severity !== "notice") }],
  },
  {
    id: "headings", name: "Headings", group: "What pages say", fixes: /^h[12]|heading|render-h1/, note: "The main heading and the ones under it", rows: (s) => shared(s, (p) => p.h1[0]),
    cols: () => [PAGE, t("h1", "Main heading (H1)", (p) => p.h1[0], 360, { show: (r) => f(r).h1[0] ?? "No main heading", bad: (r) => !f(r).h1.length }), n("len", "Letters", (p) => p.h1[0]?.length ?? 0, { w: 80 }), n("h1s", "H1s", (p) => p.h1.length, { w: 66, bad: (r) => f(r).h1.length !== 1 }), n("h2s", "H2s", (p) => p.h2Count, { w: 66 }), n("h3s", "H3s", (p) => p.h3Count, { w: 66 }), { key: "same", name: "Same on", w: 100, num: true, get: (r) => r.same as number, show: (r) => (same(r) ? `${num(r.same as number)} pages` : ""), bad: same }, t("order", "Outline", (p) => (p.headingOutline ?? []).slice(0, 8).map(([l, x]) => `H${l} ${x}`).join("  "), 420)],
    filters: [{ name: "No main heading", test: (r) => !f(r).h1.length }, { name: "More than one", test: (r) => f(r).h1.length > 1 }, { name: "Shared", test: same }, { name: "Too long", test: (r) => (f(r).h1[0]?.length ?? 0) > 70 }, { name: "Skips a level", test: (r) => !!f(r).a11y?.skippedHeading }, { name: "No H2s", test: (r) => !f(r).h2Count }],
  },
  {
    id: "words", name: "Words", group: "What pages say", fixes: /thin|duplicate-content|near-dup|readab|lorem|spell|text-ratio|charset/, note: "Length, reading ease and copies", rows: live,
    cols: (s) => [PAGE, n("words", "Words", (p) => p.wordCount, { w: 80, bad: (r) => f(r).wordCount < 200 }), n("ease", "Reading ease", (p) => (p.readability == null ? null : Math.round(p.readability)), { w: 112, bad: (r) => f(r).readability != null && f(r).readability! < 30 }), n("ratio", "Words vs code", (p) => p.textRatio * 100, { w: 116, show: (r) => `${(f(r).textRatio * 100).toFixed(1)}%` }), t("copy", "Copy of", (p) => (p.duplicateOf ? s.by.get(p.duplicateOf)?.path ?? p.duplicateOf : ""), 220, { bad: (r) => !!f(r).duplicateOf }), t("lang", "Language", (p) => p.lang, 92, { bad: (r) => !f(r).lang }), PATH],
    filters: [{ name: "Under 200 words", test: (r) => f(r).wordCount < 200 }, { name: "Exact copy", test: (r) => !!f(r).duplicateOf }, { name: "Nearly the same", test: (r) => r.p!.issues.some((i) => i.rule.includes("near-dup")) }, { name: "Hard to read", test: (r) => f(r).readability != null && f(r).readability! < 30 }, { name: "Placeholder text", test: (r) => !!f(r).markup?.loremIpsum }],
  },
  {
    id: "images", name: "Images", group: "What pages say", fixes: /image/, note: "Pictures on each page", most: "none", rows: live,
    cols: () => [PAGE, n("all", "Pictures", (p) => p.imagesTotal), n("none", "No description", (p) => p.imagesMissingAlt, { w: 124, bad: (r) => f(r).imagesMissingAlt > 0 }), n("nosize", "No set size", (p) => p.markup?.imgsNoDimensions, { w: 104 }), PATH],
    filters: [{ name: "Some have no description", test: (r) => f(r).imagesMissingAlt > 0 }, { name: "No set size", test: (r) => (f(r).markup?.imgsNoDimensions ?? 0) > 0 }, { name: "No pictures", test: (r) => !f(r).imagesTotal }],
  },
  {
    id: "files", name: "Image files", group: "What pages say", fixes: /image/, note: "Every picture and where it’s used", most: "used", rows: (s) => { const m = new Map<string, Row>(); for (const p of s.pages) for (const u of p.full?.imageUrls ?? []) { const r = m.get(u); if (r) r.used = (r.used as number) + 1; else m.set(u, { id: u, p, u, used: 1 }); } return [...m.values()]; },
    cols: () => [{ key: "file", name: "File", w: 460, get: (r) => r.u, page: true }, { key: "type", name: "Type", w: 80, get: (r) => /\.(\w{2,5})(?:$|[?#])/.exec(r.u)?.[1].toLowerCase() ?? "" }, { key: "used", name: "Used on", w: 90, num: true, get: (r) => r.used as number, show: (r) => `${r.used} ${r.used === 1 ? "page" : "pages"}` }, { key: "first", name: "First seen on", w: 220, get: (r) => r.p!.path }],
    filters: [{ name: "Old formats", test: (r) => /\.(jpe?g|png|gif|bmp)(?:$|[?#])/i.test(r.u) }, { name: "Modern formats", good: true, test: (r) => /\.(webp|avif|svg)(?:$|[?#])/i.test(r.u) }],
  },
  { id: "links", name: "Links inside", group: "Links", fixes: /link|orphan|dead-end|anchor|deep-page/, note: "Every link between your pages", rows: (s) => links(s, (i) => i), cols: () => LINKS, filters: [{ name: "Broken", test: (r) => r.status === 0 || ((r.status as number) ?? 200) >= 400 }, { name: "Goes through a redirect", test: (r) => { const c = r.status as number | null; return c !== null && c >= 300 && c < 400; } }, { name: "No text", test: (r) => !r.text }, { name: "Vague text", test: (r) => VAGUE.test(String(r.text).trim()) }, { name: "In page text", good: true, test: (r) => r.where === "Page text" }] },
  { id: "outside", name: "Links outside", group: "Links", fixes: /broken-link|https-to-http/, note: "Every link to other websites", rows: (s) => links(s, (i) => !i), cols: () => LINKS, filters: [{ name: "Broken", test: (r) => r.status === 0 || ((r.status as number) ?? 200) >= 400 }, { name: "Not secure", test: (r) => String(r.to).startsWith("http:") }, { name: "No text", test: (r) => !r.text }] },
  {
    id: "broken", name: "Broken links", group: "Links", fixes: /broken-link/, note: "Links that lead nowhere", most: "count", rows: (s) => (s.result?.brokenLinks ?? []).flatMap((b) => b.sources.map((x, i) => { const p = s.by.get(x) ?? null, at = b.at?.find((a) => a.page === x); return { id: b.url + i, p, u: x, to: b.url, status: b.status, count: b.count, text: at?.anchor ?? "", where: REGION[at?.region ?? ""] ?? at?.region ?? "" }; })),
    cols: () => [...LINKS, { key: "count", name: "Times used", w: 100, num: true, get: (r) => r.count as number }], filters: [{ name: "Not found", test: (r) => (r.status as number) >= 400 && (r.status as number) < 500 }, { name: "Server error", test: (r) => (r.status as number) >= 500 }, { name: "No answer", test: (r) => r.status === 0 }],
  },
  {
    id: "power", name: "Link strength", group: "Links", fixes: /orphan|dead-end|deep|anchor|nofollow-int/, note: "How well your own links support each page", most: "from", rows: live,
    cols: () => [PAGE, { key: "from", name: "Links in", w: 86, num: true, get: (r) => r.p!.from, show: (r) => num(r.p!.from), bad: (r) => !r.p!.from && r.p!.path !== "/" }, n("strength", "Strength", (p) => p.linkScore, { w: 90, show: (r) => String(Math.round(f(r).linkScore)) }), n("inside", "Links to pages", (p) => p.internalLinks.length, { w: 112 }), n("outside", "Links to other sites", (p) => p.externalLinks.length, { w: 136 }), n("nofollow", "nofollow", (p) => p.markup?.nofollowLinks), n("vague", "Vague text", (p) => p.markup?.genericAnchors, { w: 100 }), { key: "clicks", name: "Clicks away", w: 104, num: true, get: (r) => r.p!.clicks ?? 999, show: (r) => (r.p!.clicks === null ? "Cut off" : String(r.p!.clicks)), bad: (r) => r.p!.clicks === null }, t("text", "What links say", (p) => (p.inlinkAnchors ?? []).slice(0, 4).map((a) => `${a.text} (${a.count})`).join(", "), 320)],
    filters: [{ name: "Nothing links here", test: (r) => !r.p!.from && r.p!.path !== "/" }, { name: "Only one link", test: (r) => r.p!.from === 1 }, { name: "Dead end", test: (r) => !f(r).internalLinks.length }],
  },
  {
    id: "schema", name: "Structured data", group: "For machines", fixes: /schema|structured/, note: "Facts written for Google and AI", rows: live,
    cols: () => [PAGE, t("types", "Types", (p) => [...new Set(p.schemaTypes)].join(", "), 280, { show: (r) => [...new Set(f(r).schemaTypes)].join(", ") || "None" }), t("must", "Required, missing", (p) => [...new Set((p.schemaValidations ?? []).flatMap((v) => v.missingRequired.map((m) => `${v.typeName}: ${m}`)))].join(", "), 260, { bad: () => true }), t("could", "Could add", (p) => [...new Set((p.schemaValidations ?? []).flatMap((v) => v.missingRecommended.map((m) => `${v.typeName}: ${m}`)))].join(", "), 360), n("broken", "Can’t be read", (p) => p.invalidJsonld || null, { w: 110, bad: () => true })],
    filters: [{ name: "None", test: (r) => !f(r).schemaTypes.length }, { name: "Missing required facts", test: (r) => (f(r).schemaValidations ?? []).some((v) => v.missingRequired.length) }, { name: "Can’t be read", test: (r) => (f(r).invalidJsonld ?? 0) > 0 }],
  },
  {
    id: "ai", name: "AI search", group: "For machines", fixes: /^geo|^agent/, note: "How easy each page is to quote", most: "score", up: true, rows: live,
    cols: () => [PAGE, n("score", "Score", (p) => p.geo.score, { w: 84, bad: (r) => f(r).geo.score < 40 }), yes("answers", "Answers clearly", (p) => p.geo.answerable, 124), yes("facts", "Has facts", (p) => p.geo.structuredData), yes("author", "Says who wrote it", (p) => p.geo.hasAuthor, 136), yes("date", "Has a date", (p) => p.geo.hasDate), yes("faq", "FAQ facts", (p) => p.geo.faqSchema, 100, null), n("questions", "Question headings", (p) => p.geo.questionHeadings, { w: 136 }), n("blocks", "Lists and tables", (p) => p.geo.structuredBlocks, { w: 122 })],
    filters: [{ name: "Hard to quote", test: (r) => !f(r).geo.answerable }, { name: "No author", test: (r) => !f(r).geo.hasAuthor }, { name: "No date", test: (r) => !f(r).geo.hasDate }],
  },
  {
    id: "social", name: "Social cards", group: "For machines", fixes: /^og|twitter/, note: "How a shared link looks", rows: live,
    cols: () => [PAGE, t("ogtitle", "Card title", (p) => p.ogTitle, 260, { bad: (r) => !f(r).ogTitle, show: (r) => f(r).ogTitle ?? "None" }), t("ogdesc", "Card words", (p) => p.ogDescription, 280), t("ogimage", "Card picture", (p) => p.ogImage, 280, { bad: (r) => !f(r).ogImage, show: (r) => f(r).ogImage ?? "None" }), t("twitter", "X card", (p) => p.twitterCard, 150)],
    filters: [{ name: "No picture", test: (r) => !f(r).ogImage }, { name: "No title", test: (r) => !f(r).ogTitle }, { name: "No X card", test: (r) => !f(r).twitterCard }],
  },
  {
    id: "languages", name: "Languages", group: "For machines", fixes: /lang/, note: "Language tags (hreflang)", rows: live,
    cols: () => [PAGE, t("lang", "Page language", (p) => p.lang, 118, { bad: (r) => !f(r).lang, show: (r) => f(r).lang ?? "None" }), n("n", "Versions", (p) => p.hreflang.length), t("list", "hreflang", (p) => p.hreflang.map((h) => h.lang).join(", "), 260), t("where", "Goes to", (p) => p.hreflang.map((h) => h.href).join(", "), 420)],
    filters: [{ name: "No language", test: (r) => !f(r).lang }, { name: "Has versions", good: true, test: (r) => f(r).hreflang.length > 0 }, { name: "No x-default", test: (r) => f(r).hreflang.length > 0 && !f(r).hreflang.some((h) => h.lang.toLowerCase() === "x-default") }],
  },
  {
    id: "speed", name: "Speed", group: "How it’s built", fixes: /slow|large|compress|lcp|cls|fcp|dimens|heavy/, note: "Answer times, size and page speed", most: "answer", rows: live,
    cols: () => [PAGE, n("answer", "Answered in", (p) => p.responseTimeMs, { w: 104, show: (r) => secs(f(r).responseTimeMs), bad: (r) => f(r).responseTimeMs > 1500 }), n("size", "Page code", (p) => p.sizeBytes, { w: 96, show: kb }), t("shrunk", "Shrunk with", (p) => p.contentEncoding, 108, { show: (r) => f(r).contentEncoding ?? "Nothing", bad: (r) => !f(r).contentEncoding }), t("cache", "Cache", (p) => p.cacheControl, 220), n("lcp", "Main content (LCP)", (p) => p.webVitals?.lcpMs, { w: 144, show: (r) => (f(r).webVitals ? secs(f(r).webVitals!.lcpMs) : ""), bad: (r) => (f(r).webVitals?.lcpMs ?? 0) > 2500 }), n("cls", "Jumps (CLS)", (p) => p.webVitals?.cls, { w: 104, show: (r) => f(r).webVitals?.cls.toFixed(2) ?? "", bad: (r) => (f(r).webVitals?.cls ?? 0) > 0.1 }), n("fcp", "First paint (FCP)", (p) => p.webVitals?.fcpMs, { w: 130, show: (r) => (f(r).webVitals ? secs(f(r).webVitals!.fcpMs) : "") })],
    filters: [{ name: "Slow to answer", test: (r) => f(r).responseTimeMs > 1000 }, { name: "Over 500 KB", test: (r) => f(r).sizeBytes > 512000 }, { name: "Not shrunk", test: (r) => !f(r).contentEncoding }, { name: "Slow to show", test: (r) => (f(r).webVitals?.lcpMs ?? 0) > 2500 }, { name: "Jumps about", test: (r) => (f(r).webVitals?.cls ?? 0) > 0.1 }],
  },
  {
    id: "scripts", name: "Changed by scripts", group: "How it’s built", fixes: /^render|requires-js/, note: "What’s different once scripts have run", rows: (s) => live(s).filter((r) => f(r).rendered || f(r).renderDiff), empty: "render",
    cols: () => [PAGE, n("before", "Words before", (p) => p.preRenderWordCount, { w: 112 }), n("after", "Words after", (p) => p.wordCount, { w: 106 }), n("links", "Links only scripts add", (p) => p.renderDiff?.jsOnlyLinks, { w: 160 }), yes("title", "Title changes", (p) => p.renderDiff?.titleModified || p.renderDiff?.titleRenderedOnly, 112, true), yes("desc", "Description changes", (p) => p.renderDiff?.descriptionModified || p.renderDiff?.descriptionRenderedOnly, 150, true), yes("h1", "Heading changes", (p) => p.renderDiff?.h1Modified || p.renderDiff?.h1RenderedOnly, 130, true), yes("canon", "Canonical changes", (p) => p.renderDiff?.canonicalMismatch || p.renderDiff?.canonicalRenderedOnly, 140, true)],
    filters: [{ name: "Something changes", test: (r) => !!f(r).renderDiff }, { name: "Mostly empty without scripts", test: (r) => (f(r).preRenderWordCount ?? 1e9) < f(r).wordCount * 0.3 }],
  },
  {
    id: "secure", name: "Security", group: "How it’s built", fixes: /secur|mixed|hsts|http-link|form-to|protocol|^no-(csp|content-type|frame|referrer)/, note: "Secure pages and safety headers", rows: live,
    cols: () => [PAGE, yes("https", "Secure", (p) => p.finalUrl.startsWith("https:"), 90), yes("hsts", "Stays secure (HSTS)", (p) => p.hsts, 146), yes("csp", "CSP", (p) => p.secHeaders?.csp, 74), yes("nosniff", "No sniffing", (p) => p.secHeaders?.xContentTypeOptions, 104), yes("frame", "Framing blocked", (p) => p.secHeaders?.xFrameOptions, 126), yes("referrer", "Referrer rule", (p) => p.secHeaders?.referrerPolicy, 112), n("mixed", "Insecure files", (p) => p.mixedContent || null, { w: 112, bad: () => true })],
    filters: [{ name: "Not secure", test: (r) => !f(r).finalUrl.startsWith("https:") }, { name: "Insecure files", test: (r) => f(r).mixedContent > 0 }, { name: "No HSTS", test: (r) => !f(r).hsts }, { name: "Form isn’t secure", test: (r) => !!f(r).markup?.formToHttp }],
  },
  {
    id: "access", name: "Accessibility", group: "How it’s built", fixes: /^a11y|missing-alt|deprecated/, note: "Things that stop people using a page", most: "score", up: true, rows: live,
    cols: () => { const a = (k: keyof NonNullable<Page["a11y"]>) => (p: Page) => (typeof p.a11y?.[k] === "number" ? (p.a11y[k] as number) || null : null), b = { bad: () => true }; return [PAGE, n("score", "Score", (p) => p.a11y?.score, { w: 84 }), n("contrast", "Hard to see", a("contrastFailures"), { w: 102, ...b }), n("links", "Links with no text", a("linksNoText"), { w: 134, ...b }), n("buttons", "Buttons with no text", a("buttonsNoText"), { w: 146, ...b }), n("fields", "Boxes with no label", a("inputsNoLabel"), { w: 142, ...b }), n("frames", "Frames with no title", a("iframesNoTitle"), { w: 144, ...b }), n("alt", "Pictures with no description", (p) => p.imagesMissingAlt || null, { w: 186, ...b }), yes("zoom", "Blocks zoom", (p) => p.a11y?.viewportBlocksZoom, 110, true)]; },
    filters: [{ name: "Hard to see text", test: (r) => (f(r).a11y?.contrastFailures ?? 0) > 0 }, { name: "Unnamed links", test: (r) => (f(r).a11y?.linksNoText ?? 0) > 0 }, { name: "Unlabelled boxes", test: (r) => (f(r).a11y?.inputsNoLabel ?? 0) > 0 }],
  },
  {
    id: "yours", name: "Your own columns", group: "Yours", note: "Anything you asked Crawlie to pull out", empty: "extract", rows: (s) => (s.result?.config.extract?.length || s.result?.pages.some((p) => p.extractions?.length) ? live(s) : []),
    cols: (s) => { const names = [...new Set([...(s.result?.config.extract ?? []).map((e) => e.name), ...s.pages.flatMap((p) => p.full?.extractions?.map((e) => e.name) ?? [])])], of = (r: Row, k: string) => f(r).extractions?.find((e) => e.name === k)?.values ?? []; return [PAGE, ...names.flatMap((k): Col[] => [{ key: "x" + k, name: k, w: 280, get: (r) => of(r, k).join(" | ") }, { key: "n" + k, name: `${k}, how many`, w: 130, num: true, get: (r) => of(r, k).length }])]; },
    filters: [{ name: "Found something", good: true, test: (r) => !!f(r).extractions?.some((e) => e.values.length) }, { name: "Found nothing", test: (r) => !f(r).extractions?.some((e) => e.values.length) }],
  },
  { id: "blocked", name: "Not read", group: "Yours", note: "Pages your robots rules kept Crawlie out of", rows: (s) => (s.result?.robotsBlocked ?? []).map((u) => ({ id: u, p: null, u })), cols: () => [{ key: "url", name: "Address", w: 600, get: (r) => r.u, page: true }], filters: [] },
];

const memo = new WeakMap<Site, Map<string, Row[]>>();
/** Rows for a table, kept for as long as the site is open. */
export function rowsOf(site: Site, id: string): Row[] {
  let m = memo.get(site);
  if (!m) memo.set(site, (m = new Map()));
  const had = m.get(id);
  if (had) return had;
  const l = TABLES.find((x) => x.id === id)!.rows(site);
  m.set(id, l);
  return l;
}
export const forget = (site: Site, id: string) => memo.get(site)?.delete(id);
// A cell that starts like a formula is written as plain text, so a page title can't run anything in a spreadsheet.
const CELL = (v: unknown) => { let x = v == null ? "" : String(v).replace(/\r?\n/g, " "); if (/^[=+\-@\t]/.test(x) && !/^-?[\d.]+$/.test(x)) x = "'" + x; return x; };
export function toSheet(cols: Col[], rows: Row[], sep: "," | "\t"): string {
  const put = (v: unknown) => { const x = CELL(v); return sep === "\t" ? x.replace(/\t/g, " ") : /[",\n]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x; };
  const val = (c: Col, r: Row) => (c.page && r.p && c.key === "page" ? r.u : c.key === "problems" || c.key === "clicks" ? c.show?.(r) ?? c.get(r) : c.get(r));
  return [cols.map((c) => put(c.name)).join(sep), ...rows.map((r) => cols.map((c) => put(val(c, r))).join(sep))].join("\n");
}
