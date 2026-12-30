// Turning a site into something you can send: one self-contained page with the
// map, the to-do list and every picture inside it.

import { pictureData } from "@platform/api";
import type { CrawlResult } from "./types";
import type { Site } from "./site";
import { pictureOf, pictureSite } from "./pictures";

export interface Shared {
  result: CrawlResult;
  /** Page address to picture name. */
  pics: Record<string, string>;
  /** Picture name to base64 WebP. Left out of links, where they're files. */
  pictures?: Record<string, string>;
}

/** Only what the shared page shows. Drops server details and anything unused. */
function slim(site: Site): CrawlResult {
  const r = site.result!, inside = new Set([...site.by.keys()]);
  const has = (u: string) => inside.has(u) || inside.has(u.replace(/\/$/, "")) || inside.has(u.replace(/\/?$/, "/"));
  return {
    config: { ...r.config, userAgent: "", include: [], exclude: [], excludeHosts: [], excludePaths: [], urls: [] },
    summary: r.summary, startedAt: r.startedAt, robotsFound: r.robotsFound, sitemapUrls: r.sitemapUrls, sitemapFound: r.sitemapFound, robotsBlocked: [], llmsTxtFound: r.llmsTxtFound,
    issues: r.issues.filter((i) => i.severity !== "good"), customRules: r.customRules,
    pages: site.pages.filter((p) => p.full).map(({ full: f }) => ({
      ...f!, redirectChain: f!.redirectChain, server: null, contentEncoding: null, cacheControl: null, xRobotsTag: null, headingOutline: undefined, imageUrls: undefined, inlinkAnchors: undefined,
      externalLinks: [], hreflang: [], secHeaders: undefined, markup: undefined, simhash: undefined, contentHash: null, webVitals: undefined, renderDiff: undefined, ogDescription: undefined, ogTitle: null, ogImage: null,
      internalLinks: [...new Set(f!.internalLinks)].filter(has),
    })),
  };
}

/** Pictures for the pages, small ones on very large sites so the file stays sendable. */
async function pictures(site: Site) {
  const size = site.pages.length > 260 ? "s" : "l", pics: Record<string, string> = {}, names: string[] = [];
  for (const p of site.pages) { const x = pictureOf(p.u, "desktop"); if (x) { pics[p.u] = x.key; names.push(`${x.key}-${size}`); } }
  const data = await pictureData(pictureSite(), names), out: Record<string, string> = {};
  names.forEach((n, i) => { if (data[i]) out[n.slice(0, -2)] = data[i]!; });
  return { pics, pictures: out };
}

/** The whole map as one HTML file. */
export async function makeFile(site: Site): Promise<string> {
  const page = await (await fetch("/share.html")).text(), spot = "<!--crawlie-map-->";
  if (!page.includes(spot)) throw new Error("This build of Crawlie is missing the shared page.");
  const data: Shared = { result: slim(site), ...(await pictures(site)) };
  // "<" is escaped so nothing on the crawled site can end the script early.
  const json = JSON.stringify(data).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
  const title = `${site.host}, ${site.pages.length} pages`.replace(/[<>&"]/g, "");
  return page.replace(/<title>.*?<\/title>/, () => `<title>${title}</title>`).replace(spot, () => `<script>window.CRAWLIE_MAP=${json}</script>`);
}

// ----- Links -----

/** Where shared maps are kept. Set when the app is built; without it the app only saves files. */
const HOME = (import.meta.env.VITE_SHARE_URL as string | undefined)?.replace(/\/$/, "") ?? "";
export const canLink = !!HOME;

export async function makeLink(site: Site, who: { email: string; news: boolean }, say: (s: string) => void): Promise<string> {
  const { pics, pictures: files } = await pictures(site);
  const post = async (path: string, body: BodyInit, headers: Record<string, string> = {}) => {
    const r = await fetch(HOME + path, { method: "POST", body, headers });
    const j = (await r.json().catch(() => ({}))) as Record<string, string>;
    if (!r.ok) throw new Error(j.error || "The link couldn’t be made. Try again.");
    return j;
  };
  const { id, key, url } = await post("/maps", JSON.stringify({ ...who, map: { result: slim(site), pics } }), { "content-type": "application/json" });
  const names = Object.keys(files);
  let done = 0;
  const next = async (): Promise<void> => {
    const n = names.shift();
    if (!n) return;
    const bytes = Uint8Array.from(atob(files[n]), (c) => c.charCodeAt(0));
    await post(`/maps/${id}/pictures/${n}`, bytes, { "content-type": "image/webp", authorization: `Bearer ${key}` });
    say(`Sending pictures, ${++done}`);
    return next();
  };
  await Promise.all([next(), next(), next(), next(), next(), next()]);
  try { const all = JSON.parse(localStorage.getItem("links") ?? "[]"); localStorage.setItem("links", JSON.stringify([{ id, key, url, host: site.host, at: Date.now() }, ...all].slice(0, 200))); } catch { /* the link still works */ }
  return url;
}
