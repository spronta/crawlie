// Everything the app is showing right now, and the things you can do to it.

import { useSyncExternalStore } from "react";
import { cancelCrawl, diffReports, listAgents, setOpen, type Agent, listReports, loadReport, onPicturesUnavailable, picturesAvailable, startCrawl, stopPictures } from "@platform/api";
import type { CrawlConfig, CrawlDiff, ReportMeta } from "./types";
import { buildSite, hostOf, liveSite, type LivePage, type Show, type Site } from "./site";
import { listenForPictures, loadPictures, openPictures, pictureOf, take, type Device } from "./pictures";
import { setCustomRules } from "./rules";

export type View = "map" | "layers" | "list";
export type Theme = "dark" | "light" | "system";

export interface State {
  site: Site | null;
  /** A crawl that's running, and how far it has got. */
  busy: { read: number; found: number; links: string } | null;
  error: string;
  view: View;
  /** The page that's open on top, or nothing. */
  page: string;
  sel: string[];
  todo: string | null;
  lit: { label: string; pages: string[] } | null;
  panel: "scores" | "changes" | null;
  device: Device;
  show: Show;
  side: "todo" | "pages" | "tables";
  /** Which table the list is showing. */
  table: string;
  shots: { done: number; total: number } | null;
  /** Pages with no picture yet, once we've stopped taking them. */
  lacking: number;
  /** The window for connecting an agent is open. */
  agents: boolean;
  /** Agents on this computer, once we've looked. */
  linked: Agent[];
  /** A newer check of this site than the one on screen, made by an agent. */
  newer: string;
  noChrome: boolean;
  reports: ReportMeta[];
  diff: CrawlDiff | null;
  theme: Theme;
  palette: boolean;
  settings: boolean;
  /** Bumped to ask the map to fit itself again. */
  fly: number;
  /** A file somebody was sent: look, but nothing to run. */
  shared: boolean;
}

const saved = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
let S: State = {
  site: null, busy: null, error: "", view: "map", page: "", sel: [], todo: null, lit: null, panel: null, device: "desktop", show: "plain",
  side: "todo", table: "all", shots: null, lacking: 0, agents: false, linked: [], newer: "", noChrome: false, reports: [], diff: null, theme: (saved("theme") as Theme) || "system", palette: false, settings: false, fly: 0, shared: false,
};
const subs = new Set<() => void>();
export const get = () => S;
export const set = (p: Partial<State> | ((s: State) => Partial<State>)) => { S = { ...S, ...(typeof p === "function" ? p(S) : p) }; subs.forEach((f) => f()); };
export const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export const use = <T,>(f: (s: State) => T): T => useSyncExternalStore((c) => { subs.add(c); return () => { subs.delete(c); }; }, () => f(S));

const CLEAR = { sel: [], todo: null, lit: null, panel: null, page: "" } satisfies Partial<State>;

// ----- Crawling -----

let run = 0;
export async function start(config: CrawlConfig) {
  const mine = ++run, live: LivePage[] = [], waiting: string[] = [];
  if (S.busy) await cancelCrawl();
  void stopPictures();
  openPictures(hostOf(config.url));
  shot = { done: 0, total: 0 }; asked.clear();
  set({ ...CLEAR, site: liveSite(config.url, []), busy: { read: 0, found: 0, links: "" }, error: "", view: "map", device: "desktop", show: "plain", side: "todo", shots: null, lacking: 0, diff: null, newer: "", settings: false, fly: S.fly + 1 });
  const shoot = await picturesAvailable();
  set({ noChrome: !shoot });
  // Pages arrive many at a time. Redraw a few times a second, not on every one.
  let due = 0;
  const draw = () => {
    due = 0;
    if (mine !== run || !S.busy) return;
    set({ site: liveSite(config.url, live) });
    const next = waiting.splice(0).filter((u) => S.site!.by.get(u)?.status === 200);
    if (shoot && next.length) shootNow(next, "desktop", ENOUGH);
  };
  try {
    const result = await startCrawl(config, (e) => {
      if (mine !== run) return;
      if (e.type === "page") {
        live.push(e); waiting.push(e.url);
        if (!due) due = window.setTimeout(draw, live.length < 4 ? 60 : 420);
      } else if (e.type === "progress") {
        set({ busy: { read: e.crawled, found: e.discovered, links: /^Verifying/.test(e.current) ? e.current.replace(/^\D+|\D+$/g, "") : "" } });
      }
    });
    if (mine !== run) return;
    clearTimeout(due);
    if (!result.pages.length || (result.pages.length === 1 && result.pages[0].status === 0)) {
      set({ site: null, busy: null, error: `${hostOf(config.url)} didn’t answer. Check the address and try again.` });
      return;
    }
    setCustomRules(result.customRules);
    const site = buildSite(result);
    set({ site, busy: null, fly: S.fly + 1 });
    const known = new Set(live.map((l) => l.url));
    if (shoot) shootNow(site.pages.filter((p) => p.status === 200 && !known.has(p.u)).map((p) => p.u).concat(waiting.splice(0).filter((u) => site.by.get(u)?.status === 200)), "desktop", ENOUGH);
    await refreshReports();
    await compareWithLast();
  } catch (e) {
    if (mine === run) set({ site: null, busy: null, error: String(e).replace(/^Error:\s*/, "") });
  }
}

export const again = () => { const c = S.site?.result?.config; if (c) void start(c); };
export const stop = () => void cancelCrawl();
export function home() {
  if (S.busy) { run++; void cancelCrawl(); }
  void stopPictures();
  set({ ...CLEAR, site: null, busy: null, error: "", shots: null, diff: null, view: "map" });
}

export async function refreshReports() { set({ reports: await listReports() }); }

export async function open(id: string) {
  const mine = ++run;
  if (S.busy) void cancelCrawl();
  void stopPictures();
  const result = await loadReport(id);
  if (!result || mine !== run) return;
  setCustomRules(result.customRules);
  const site = buildSite(result);
  openPictures(site.host);
  shot = { done: 0, total: 0 };
  set({ ...CLEAR, site, busy: null, error: "", view: "map", device: "desktop", shots: null, diff: null, newer: "", fly: S.fly + 1 });
  void picturesAvailable().then((ok) => set({ noChrome: !ok }));
  await loadPictures(site.pages.map((p) => p.u), "desktop");
  if (mine === run) count();
  await compareWithLast();
}

/** What changed since the check before this one. */
async function compareWithLast() {
  const site = S.site;
  if (!site) return;
  const mine = S.reports.filter((r) => hostOf(r.url) === site.host && (r.totalPages > 1) === (site.pages.length > 1)).sort((a, b) => b.createdAt - a.createdAt);
  const i = mine.findIndex((r) => r.createdAt === site.at);
  if (i < 0 || !mine[i + 1]) return;
  const diff = await diffReports(mine[i + 1].id, mine[i].id);
  if (S.site === site) set({ diff });
}

// ----- Agents -----

export async function refreshAgents() { set({ linked: await listAgents().catch(() => []) }); }

/** Look for a check an agent made while you were away. */
export async function anythingNew() {
  if (S.busy || S.shared || !S.site) return;
  const { site } = S;
  await refreshReports();
  const last = S.reports.filter((r) => hostOf(r.url) === site.host && r.totalPages > 1).sort((a, b) => b.createdAt - a.createdAt)[0];
  if (S.site === site) set({ newer: last && last.createdAt > site.at ? last.id : "" });
}

/** Keep connected agents told about what's on screen, so "this page" means something to them. */
let told = "";
export function tellAgents() {
  if (S.shared) return;
  const { site } = S, t = site?.todos.find((x) => x.rule === S.todo), on = S.page ? [S.page] : S.sel;
  const now = site?.result ? {
    website: site.url, checkedAt: new Date(site.at).toISOString(), reportId: S.reports.find((r) => r.createdAt === site.at)?.id ?? "latest",
    pages: on.slice(0, 200).map((u) => { const p = site.by.get(u); return { url: u, title: p?.title ?? null, problems: [...new Set(p?.issues.map((i) => i.rule))] }; }),
    problem: t ? { rule: t.rule, title: t.title, howToFix: t.fix, pageCount: t.pages.length } : null,
  } : null;
  const say = JSON.stringify(now);
  if (say === told) return;
  told = say;
  void setOpen(now).catch(() => {});
}

// ----- Pictures -----

let shot = { done: 0, total: 0 };
/** How many pictures to take without being asked. The rest are taken as you look at them. */
const ENOUGH = 500;
const asked = new Set<string>();
/** Take these now if there aren't any yet, for pages somebody is looking at. */
export function lookAt(urls: string[]) {
  if (S.noChrome || S.shared || S.busy || !S.site) return;
  const l = urls.filter((u) => !asked.has(S.device + u) && S.site!.by.get(u)?.status === 200 && pictureOf(u, S.device) === undefined).slice(0, 40);
  if (!l.length) return;
  l.forEach((u) => asked.add(S.device + u));
  if (!S.shots) shot = { done: 0, total: 0 };
  shootNow(l, S.device);
}
function shootNow(all: string[], d: Device, most = Infinity) {
  const urls = all.slice(0, Math.max(0, most - shot.total));
  if (!urls.length) return;
  urls.forEach((u) => asked.add(d + u));
  shot.total += urls.length;
  set({ shots: { ...shot } });
  void take(urls, d);
}
export async function setDevice(device: Device) {
  set((s) => ({ device, fly: s.fly + 1 }));
  if (S.busy || !S.site || S.shared) return;
  await loadPictures(S.site.pages.map((p) => p.u), device);
  if (device === "phone") takeMissing();
  count();
}
const count = () => set({ lacking: S.shots ? 0 : missing(S).length });
export const missing = (s: State) => (s.site?.pages ?? []).filter((p) => p.status === 200 && pictureOf(p.u, s.device) === undefined).map((p) => p.u);
export function takeMissing() {
  if (S.noChrome || !S.site) return;
  if (!S.shots) shot = { done: 0, total: 0 };
  shootNow(missing(S), S.device);
}
export function stopShots() { asked.clear(); void stopPictures(); shot = { done: 0, total: 0 }; set({ shots: null }); count(); }

export function begin() {
  void refreshReports();
  void picturesAvailable().then((ok) => set({ noChrome: !ok }));
  void listenForPictures(() => {
    if (!S.shots) return;
    shot.done++;
    if (shot.done >= shot.total) { shot = { done: 0, total: 0 }; set({ shots: null }); count(); } else set({ shots: { ...shot } });
  });
  void onPicturesUnavailable(() => set({ noChrome: true, shots: null }));
}

// ----- Looking around -----

export const openPage = (u: string) => { lookAt([u]); set({ page: u, sel: [u], palette: false, panel: null }); };
/** Change between the map, the layers and the list. */
export const show = (view: View) => set((s) => ({ view, fly: s.fly + 1, sel: [], page: "", show: view === "layers" ? "plain" : s.show, side: view === "list" ? "tables" : s.side === "tables" ? "todo" : s.side }));
export const openTable = (table: string) => set((s) => ({ table, view: "list", side: "tables", todo: null, lit: null, panel: null, palette: false, page: "", sel: [], fly: s.fly + 1 }));
export const closePage = () => set((s) => ({ page: "", sel: s.todo ? [] : s.sel }));
export const pick = (u: string) => { lookAt([u]); set({ sel: [u], panel: null }); };
export function openTodo(rule: string | null) {
  const t = S.site?.todos.find((x) => x.rule === rule);
  if (!t) return clear();
  // Stay on the page you're looking at if it has this problem too.
  const stay = !!S.page && t.pages.includes(S.page);
  set((s) => ({ todo: t.rule, lit: t.pages.length ? { label: t.title, pages: t.pages } : null, sel: stay ? [s.page] : [], page: stay ? s.page : "", panel: null, show: "plain", side: "todo" }));
}
export const light = (label: string, pages: string[], more: Partial<State> = {}) => set({ ...CLEAR, lit: { label, pages }, ...more });
export const clear = () => set({ ...CLEAR });

export function setTheme(theme: Theme) { try { localStorage.setItem("theme", theme); } catch { /* not saved, still applied */ } set({ theme }); }
export const isLight = (t: Theme) => t === "light" || (t === "system" && matchMedia("(prefers-color-scheme: light)").matches);
