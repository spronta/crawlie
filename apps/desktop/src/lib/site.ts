// Turns a crawl into the things the app shows: pages in named groups, and a
// to-do list in plain English. Also handles a crawl that's still running, when
// all we know is an address and a title.

import type { CrawlResult, Issue, Page, Severity } from "./types";
import { PLAIN, WHOLE_SITE } from "./plain";
import { ruleInfo } from "./rules";

export interface SitePage {
  /** Final address; also its id everywhere in the app. */
  u: string;
  path: string;
  name: string;
  title: string | null;
  group: string;
  status: number;
  issues: Issue[];
  /** Fewest clicks from the home page, or null when no link leads here. */
  clicks: number | null;
  /** How many other pages link here, following links that redirect to it. */
  from: number;
  /** The page before this one on that shortest way. */
  via?: string;
  /** Absent while the crawl is still running. */
  full?: Page;
}

export interface Todo {
  rule: string;
  title: string;
  note: string;
  sev: Severity;
  /** Pages on the map with this problem. */
  pages: string[];
  items: Issue[];
  whole: boolean;
  why: string;
  fix: string;
  impact: number;
}

export interface Site {
  url: string;
  host: string;
  at: number;
  pages: SitePage[];
  by: Map<string, SitePage>;
  groups: { name: string; pages: SitePage[] }[];
  todos: Todo[];
  result: CrawlResult | null;
}

export interface LivePage { url: string; title: string | null; status: number; html: boolean; depth: number }

const parse = (u: string): URL | null => { try { return new URL(u); } catch { return null; } };
export const hostOf = (u: string) => (parse(u)?.host ?? u).replace(/^www\./, "");
export const plural = (n: number, one: string, many = one + "s") => `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`;
export const num = (n: number) => n.toLocaleString("en-GB");
export const secs = (ms: number) => (ms >= 1000 ? `${(ms / 1000).toFixed(ms >= 10000 ? 0 : 1)} s` : `${Math.round(ms)} ms`);
export const size = (b: number) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : b >= 1024 ? `${Math.round(b / 1024)} KB` : `${b} B`);

/** A check's detail in fuller words. */
export const plain = (d: string) => d.replace(/\bchars\b/g, "characters");

export function ago(t: number): string {
  const s = (Date.now() - t) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${plural(Math.floor(s / 3600), "hour")} ago`;
  if (s < 86400 * 7) return `${plural(Math.floor(s / 86400), "day")} ago`;
  return new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: Date.now() - t > 3e10 ? "numeric" : undefined });
}

const CAPS: Record<string, string> = { ai: "AI", seo: "SEO", geo: "GEO", api: "API", faq: "FAQ", faqs: "FAQs", ui: "UI", ux: "UX", css: "CSS", html: "HTML", sdk: "SDK", cli: "CLI", mcp: "MCP", llm: "LLM", llms: "LLMs", crm: "CRM", cms: "CMS", b2b: "B2B", saas: "SaaS", pdf: "PDF", vs: "vs", ios: "iOS", github: "GitHub", chatgpt: "ChatGPT", openai: "OpenAI", wordpress: "WordPress", hubspot: "HubSpot", linkedin: "LinkedIn", youtube: "YouTube" };
function tidy(seg: string): string {
  let s = seg;
  try { s = decodeURIComponent(seg); } catch { /* keep it as it is */ }
  s = s.replace(/\.(html?|php|aspx?)$/i, "").replace(/[-_+]+/g, " ").trim();
  const words = s.split(" ").map((w) => CAPS[w.toLowerCase()] ?? w);
  const out = words.join(" ");
  return out ? out[0].toUpperCase() + out.slice(1) : seg;
}

function nameOf(u: URL): string {
  const segs = u.pathname.split("/").filter(Boolean);
  if (!segs.length) return u.search ? `Home ${u.search}` : "Home";
  return tidy(segs[segs.length - 1]) + (u.search ? ` ${u.search}` : "");
}

const MAIN = "Main pages", REST = "Other pages";
const SMALL = 3;

/** Sort pages into named groups from their addresses. */
function group(pages: SitePage[], final: boolean): Map<string, string> {
  const out = new Map<string, string>();
  const rows = pages.map((p) => {
    const segs = (parse(p.u)?.pathname ?? "/").split("/").filter(Boolean);
    // A leading language folder ("/de/…") groups by language, but only when the
    // page itself says that's the language it's in.
    const l = segs[0]?.toLowerCase();
    const lang = final && l && /^[a-z]{2}(-[a-z]{2,4})?$/.test(l) && p.full?.lang?.toLowerCase().startsWith(l.slice(0, 2)) ? l : null;
    return { p, segs, lang };
  });
  const langs = new Map<string, number>();
  for (const r of rows) if (r.lang) langs.set(r.lang, (langs.get(r.lang) ?? 0) + 1);
  // Everything in one language folder: it's just a prefix, so ignore it.
  const only = langs.size === 1 && [...langs.values()][0] > pages.length * 0.8;

  const heads = new Map<string, SitePage[]>();
  const put = (k: string, p: SitePage) => { const l = heads.get(k); if (l) l.push(p); else heads.set(k, [p]); };
  const root: SitePage[] = [];
  const deep = new Map<SitePage, string[]>();
  for (const { p, segs, lang } of rows) {
    const s = lang && only ? segs.slice(1) : segs;
    if (lang && !only) { put("lang:" + lang, p); continue; }
    deep.set(p, s);
    if (s.length === 0) root.push(p);
    else put(s[0].toLowerCase(), p);
  }
  for (const [k, l] of [...heads]) {
    if (k.startsWith("lang:")) {
      const code = k.slice(5);
      let name = code.toUpperCase();
      try { name = new Intl.DisplayNames(["en"], { type: "language" }).of(code) ?? name; } catch { /* keep the code */ }
      l.forEach((p) => out.set(p.u, name));
      heads.delete(k);
    } else if (l.length < SMALL) {
      for (const p of l) (deep.get(p)!.length <= 1 ? root.push(p) : out.set(p.u, REST));
      heads.delete(k);
    }
  }
  for (const [k, l] of heads) {
    const name = /^(19|20)\d\d$/.test(k) ? "Posts" : tidy(k);
    // One folder holding most of a big site says nothing. Use the folders inside.
    if (final && l.length > 60 && l.length > pages.length * 0.5) {
      const inner = new Map<string, SitePage[]>();
      for (const p of l) { const s = deep.get(p)!; const k2 = s.length > 2 ? s[1].toLowerCase() : ""; inner.set(k2, [...(inner.get(k2) ?? []), p]); }
      if ([...inner].filter(([k2, x]) => k2 && x.length >= 8).length > 1) {
        for (const [k2, x] of inner) x.forEach((p) => out.set(p.u, k2 && x.length >= 8 ? `${name}, ${tidy(k2)}` : name));
        continue;
      }
    }
    l.forEach((p) => out.set(p.u, name));
  }
  // Sites that keep every post at the top level: the pages linked from
  // everywhere are the main ones, the rest are named by what they are.
  if (final && root.length > 24) {
    for (const p of root) {
      const f = p.full, main = p.path === "/" || (f && p.from >= pages.length * 0.35);
      const type = f?.schemaTypes.join(" ") ?? "";
      out.set(p.u, main ? MAIN : /Article|BlogPosting|NewsArticle/.test(type) ? "Articles" : /Product/.test(type) ? "Products" : "More pages");
    }
  } else root.forEach((p) => out.set(p.u, MAIN));
  return out;
}

function groups(pages: SitePage[], final: boolean): Site["groups"] {
  const names = group(pages, final), m = new Map<string, SitePage[]>();
  for (const p of pages) { p.group = names.get(p.u) ?? REST; const l = m.get(p.group); if (l) l.push(p); else m.set(p.group, [p]); }
  const list = [...m].map(([name, l]) => ({ name, pages: l.sort((a, b) => a.path.split("/").length - b.path.split("/").length) }));
  const rank = (n: string) => (n === MAIN ? -1 : n === REST ? 1 : 0);
  // While a crawl runs, keep groups where they first appeared so the map grows
  // instead of reshuffling. Afterwards, small groups first and big ones last.
  return list.sort((a, b) => rank(a.name) - rank(b.name) || (final ? a.pages.length - b.pages.length : 0));
}

export function liveSite(url: string, live: LivePage[]): Site {
  const pages: SitePage[] = [], by = new Map<string, SitePage>();
  for (const l of live) {
    if (by.has(l.url) || (!l.html && l.status >= 200 && l.status < 400) || (l.status >= 300 && l.status < 400)) continue;
    const u = parse(l.url);
    if (!u) continue;
    const p: SitePage = { u: l.url, path: u.pathname + u.search, name: nameOf(u), title: l.title, group: MAIN, status: l.status, issues: [], clicks: l.depth, from: 0 };
    pages.push(p); by.set(l.url, p);
  }
  return { url, host: hostOf(url), at: Date.now(), pages, by, groups: groups(pages, false), todos: [], result: null };
}

const WEIGHT: Record<Severity, number> = { error: 5, warning: 2, notice: 0.6, good: 0 };

export function buildSite(result: CrawlResult): Site {
  const pages: SitePage[] = [], by = new Map<string, SitePage>();
  // A link that ends up on another website isn't one of this site's pages.
  const own = new Set(result.pages.map((f) => hostOf(f.url))), gone = new Set<string>();
  if (own.size) for (const f of result.pages) if (f.finalUrl && !own.has(hostOf(f.finalUrl))) gone.add(f.finalUrl);
  if (gone.size === result.pages.length) gone.clear();
  for (const f of result.pages) {
    if (gone.has(f.finalUrl) || (f.status >= 300 && f.status < 400)) continue;
    if (f.status >= 200 && f.status < 300 && f.contentType && !f.contentType.includes("html")) continue;
    const id = f.finalUrl || f.url, u = parse(id);
    if (!u || by.has(id)) continue;
    // The same page again with a campaign code on the end isn't another page.
    if (u.search && f.canonicalized) { gone.add(id); continue; }
    const p: SitePage = { u: id, path: u.pathname + u.search, name: nameOf(u), title: f.title, group: MAIN, status: f.status, issues: [], clicks: null, from: 0, full: f };
    pages.push(p); by.set(id, p);
    if (f.url !== id && !by.has(f.url)) by.set(f.url, p);
  }
  walk(pages, by, result.config.url);
  const rules = new Map<string, Issue[]>();
  for (const i of result.issues) {
    if (i.severity === "good" || gone.has(i.url)) continue;
    // The crawler misses links that only reach a page through a redirect.
    if (i.rule === "orphan" && by.get(i.url)?.from) continue;
    const l = rules.get(i.rule); if (l) l.push(i); else rules.set(i.rule, [i]);
    if (!WHOLE_SITE.has(i.rule)) by.get(i.url)?.issues.push(i);
  }
  const rank: Record<Severity, number> = { error: 0, warning: 1, notice: 2, good: 3 };
  for (const p of pages) p.issues.sort((a, b) => rank[a.severity] - rank[b.severity]);
  const g = groups(pages, true);
  const todos = [...rules].map(([rule, items]): Todo => {
    const info = ruleInfo(rule), whole = WHOLE_SITE.has(rule), first = items[0];
    const on = whole ? [] : [...new Set(items.map((i) => by.get(i.url)?.u).filter((u): u is string => !!u))];
    return {
      rule, whole, items, sev: first.severity, pages: on, title: PLAIN[rule] ?? first.title,
      note: whole ? "Whole site" : where(on, items, pages, by), why: info?.why ?? "", fix: info?.howToFix ?? "",
      impact: WEIGHT[first.severity] * Math.sqrt(Math.max(1, on.length || items.length)),
    };
  }).sort((a, b) => rank[a.sev] - rank[b.sev] || b.impact - a.impact);
  const host = hostOf(result.config.url);
  return { url: result.config.url, host: own.size && !own.has(host) ? [...own][0] : host, at: result.startedAt, pages, by, groups: g, todos, result };
}

const loose = (u: string) => u.split("#")[0].replace(/\/$/, "");
/** Count the links to every page, then follow them out from the home page to see how far away each one is. */
function walk(pages: SitePage[], by: Map<string, SitePage>, start: string) {
  const find = new Map<string, SitePage>();
  for (const [u, p] of by) find.set(loose(u), p);
  for (const p of pages) for (const q of new Set((p.full?.internalLinks ?? []).map((l) => find.get(loose(l))))) if (q && q !== p) q.from++;
  const home = pages.find((p) => p.path === "/") ?? find.get(loose(start)) ?? pages[0];
  if (!home) return;
  home.clicks = 0;
  for (let ring = [home]; ring.length; ) {
    const next: SitePage[] = [];
    for (const p of ring) for (const l of p.full?.internalLinks ?? []) {
      const q = find.get(loose(l));
      if (q && q.clicks === null) { q.clicks = p.clicks! + 1; q.via = p.u; next.push(q); }
    }
    ring = next;
  }
}
/** The shortest way from the home page to this one. */
export function route(site: Site, u: string): string[] {
  const out: string[] = [];
  for (let p = site.by.get(u); p && out.length < 40; p = p.via ? site.by.get(p.via) : undefined) out.unshift(p.u);
  return out;
}

/** "41 pages", and where they are if they're mostly in one place. */
function where(on: string[], items: Issue[], all: SitePage[], by: Map<string, SitePage>): string {
  if (!on.length) return plural(new Set(items.map((i) => i.url)).size, "page");
  if (on.length === 1) return by.get(on[0])!.name;
  if (on.length >= all.length * 0.95 && all.length > 4) return "Nearly every page";
  const n = new Map<string, number>();
  for (const u of on) { const k = by.get(u)!.group; n.set(k, (n.get(k) ?? 0) + 1); }
  const [name, c] = [...n].sort((a, b) => b[1] - a[1])[0];
  if (on.length >= 4 && name !== MAIN && name !== REST && c >= on.length * 0.7) return `${plural(on.length, "page")}, ${c === on.length ? "all" : "mostly"} ${name}`;
  return plural(on.length, "page");
}

/** Pages with a link to this one. */
export function linksTo(site: Site, u: string): string[] {
  const p = site.by.get(u);
  if (!p?.full) return [];
  const names = new Set([...site.by].filter(([, q]) => q === p).map(([k]) => loose(k)));
  return site.pages.filter((q) => q !== p && q.full?.internalLinks.some((l) => names.has(loose(l)))).map((q) => q.u);
}

/** What a page's number means under each "Show" setting. */
export type Show = "plain" | "problems" | "links" | "speed" | "google";
export function chipFor(show: Show, p: SitePage): [string, "bad" | "warn" | "good" | ""] | null {
  if (show === "plain" || !p.full) return null;
  if (show === "problems") { const n = p.issues.filter((i) => i.severity !== "notice").length; return n ? [String(n), p.issues.some((i) => i.severity === "error") ? "bad" : "warn"] : null; }
  if (show === "links") return [String(p.from), p.from === 0 && p.path !== "/" ? "bad" : ""];
  if (show === "speed") { const t = p.full.responseTimeMs; return [secs(t), t > 1500 ? "bad" : t > 600 ? "warn" : ""]; }
  return p.full.indexable ? null : ["Hidden", "warn"];
}

/** Which things on a page picture a check is about. */
export function marksFor(rule: string, details: string[]): ((m: { kind: string; value: string }) => boolean) | null {
  const text = details.join(" ");
  switch (rule) {
    case "image-missing-alt": return (m) => m.kind === "image-no-alt";
    case "image-no-dimensions": return (m) => m.kind.startsWith("image");
    case "a11y-low-contrast": return (m) => m.kind === "contrast";
    case "a11y-input-no-label": return (m) => m.kind === "field";
    case "h1-multiple": case "h1-too-long": case "h1-duplicate": return (m) => m.kind === "heading" && m.value === "1";
    case "a11y-skipped-heading": case "h2-missing": case "h1-missing": return (m) => m.kind === "heading";
    case "broken-link": case "https-to-http-link": case "url-tracking-params": {
      const urls = text.match(/https?:\/\/[^\s,)]+/g) ?? [];
      return (m) => m.kind === "link" && (rule === "https-to-http-link" ? m.value.startsWith("http://") : rule === "url-tracking-params" ? /[?&](utm_|gclid|fbclid)/.test(m.value) : urls.some((u) => same(u, m.value)));
    }
    case "image-too-heavy": { const urls = text.match(/https?:\/\/[^\s,)]+/g) ?? []; return (m) => m.kind.startsWith("image") && (!urls.length || urls.some((u) => same(u, m.value))); }
    default: return null;
  }
}
const same = (a: string, b: string) => a.replace(/[/#]+$/, "") === b.replace(/[/#]+$/, "");

const CSV = (v: string | number | null | undefined) => { const s = String(v ?? ""); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export function toCsv(site: Site): string {
  const rows = [["Problem", "How serious", "Page", "Detail", "How to fix it", "Check"].join(",")];
  const how: Record<Severity, string> = { error: "Fix first", warning: "Worth doing", notice: "Small", good: "" };
  for (const t of site.todos) for (const i of t.items) rows.push([t.title, how[t.sev], i.url, i.detail, t.fix, t.rule].map(CSV).join(","));
  return rows.join("\n");
}

/** A sitemap of the pages Google may show. */
export function toSitemap(site: Site): string {
  const x = (u: string) => u.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
  const l = site.pages.filter((p) => p.status === 200 && p.full?.indexable && !p.full.canonicalized).map((p) => `  <url><loc>${x(p.u)}</loc></url>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${l.join("\n")}\n</urlset>\n`;
}
