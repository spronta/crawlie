// Keeping Crawlie itself up to date: spot a new version, then get it, install it and open again on the site you had open.

import { useSyncExternalStore } from "react";
import { appVersion, checkForUpdate, getSettings, latestGithubRelease, onAskedForUpdate, relaunchApp, type UpdateInfo } from "@platform/api";
import { get, open, refreshReports } from "./store";

export type Up = {
  /** out: there's a new one. ready: it's installed and waiting for a restart. link: it has to be downloaded by hand. */
  step: "none" | "looking" | "out" | "getting" | "reopening" | "ready" | "link";
  version: string;
  /** How much has arrived, from 0 to 1. */
  part: number;
  /** Something to tell the person, for a moment. */
  say: string;
  /** Whether what we're saying is that it just updated. */
  fresh: boolean;
  /** Why it didn't work. */
  bad: string;
  url: string;
};
let up: Up = { step: "none", version: "", part: 0, say: "", fresh: false, bad: "", url: "" }, found: UpdateInfo | null = null, last = 0, hush = 0;
const subs = new Set<() => void>();
const put = (p: Partial<Up>) => { up = { ...up, ...p }; subs.forEach((f) => f()); };
export const useUpdate = () => useSyncExternalStore((c) => { subs.add(c); return () => { subs.delete(c); }; }, () => up);
const say = (t: string, ms = 5000, fresh = false) => { clearTimeout(hush); put({ say: t, fresh }); hush = window.setTimeout(() => put({ say: "", fresh: false }), ms); };
export const quiet = () => { clearTimeout(hush); put({ say: "", fresh: false, bad: "" }); };

const PAGE = "https://github.com/spronta/crawlie/releases";
export const whatsNew = (v: string) => `${PAGE}/tag/v${v}`;
export const byHand = () => up.url || `${PAGE}/latest`;
const newer = (a: string, b: string) => { const x = a.split(".").map(Number), y = b.split(".").map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };

/** Look for a newer Crawlie. Says nothing unless there is one, or you asked. */
export async function look(asked = false) {
  if (up.step !== "none" && up.step !== "link") { if (asked && up.step === "out") say(`Crawlie ${up.version} is ready to install`); return; }
  const s = await getSettings();
  if (!asked && !s.checkOnLaunch) return;
  last = Date.now();
  clearTimeout(hush); put({ step: "looking", bad: "", say: "", fresh: false });
  try {
    found = await checkForUpdate();
    if (!found) { put({ step: "none" }); if (asked) say(`You have the latest version, ${await appVersion()}`); return; }
    put({ step: "out", version: found.version });
    if (!asked && s.autoUpdate) void install(true);
  } catch {
    // The usual way didn't answer, so ask GitHub directly.
    const rel = await latestGithubRelease(), now = await appVersion();
    if (rel && newer(rel.version, now)) return put({ step: "link", version: rel.version, url: rel.url });
    put({ step: "none" });
    if (asked) say(rel ? `You have the latest version, ${now}` : "Crawlie couldn’t look for a new version. Check your internet connection.");
  }
}

/** Get it and put it in place, then open again. On its own it stops before opening again. */
export async function install(alone = false) {
  if (!found) return;
  put({ step: "getting", part: 0, bad: "" });
  try {
    await found.install((part) => { if (part - up.part >= 0.005 || part === 1) put({ part }); });
    if (alone || get().busy) return put({ step: "ready" });
    await reopen();
  } catch (e) {
    const t = String(e);
    put({ step: "out", part: 0, bad: alone ? "" : /read-only|os error (30|1)\b|translocat/i.test(t) ? "Move Crawlie into your Applications folder, open it from there, then update." : "The update didn’t finish. Your Crawlie still works as it did." });
  }
}

export async function reopen() {
  put({ step: "reopening" });
  const { site, reports } = get(), id = site ? reports.find((r) => r.createdAt === site.at)?.id : undefined;
  try { localStorage.setItem("reopen", JSON.stringify({ from: await appVersion(), id })); } catch { /* it opens on the first screen instead */ }
  // Long enough to see the button finish.
  await new Promise((r) => setTimeout(r, 500));
  try { await relaunchApp(); } catch { put({ step: "ready" }); }
}

/** Back where you were, if Crawlie has just updated itself. */
async function back() {
  let was: { from?: string; id?: string } | null = null;
  try { was = JSON.parse(localStorage.getItem("reopen") ?? "null"); localStorage.removeItem("reopen"); } catch { /* start fresh */ }
  if (!was) return;
  if (was.id) { await refreshReports(); if (!get().site && !get().busy) await open(was.id); }
  const v = await appVersion();
  if (v !== was.from) { put({ version: v }); say(`Updated to ${v}`, 12000, true); }
}

const HOUR = 36e5;
/** Start looking: now, every few hours, and when you come back to the window. */
export function keepLooking() {
  void back();
  void look();
  const again = (gap: number) => { if (Date.now() - last > gap) void look(); };
  const t = setInterval(() => again(6 * HOUR), HOUR / 4), focus = () => again(HOUR);
  addEventListener("focus", focus);
  let off = () => {}, gone = false;
  void onAskedForUpdate(() => void look(true)).then((f) => { if (gone) f(); else off = f; });
  return () => { gone = true; clearInterval(t); removeEventListener("focus", focus); off(); };
}
