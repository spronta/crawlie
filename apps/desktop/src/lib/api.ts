// Bridge to the Rust backend. In a Tauri window this calls the native crawler
// and report store; in a plain browser (`pnpm dev`) it serves demo data so the
// UI stays fully previewable.

import type { CrawlConfig, CrawlDiff, CrawlEvent, CrawlResult, ReportMeta } from "./types";
import { DEMO_RESULT } from "./demo";

export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/** Open a URL in the user's default browser. In the desktop app a plain
 *  `<a target="_blank">` is blocked by the webview, so external links must go
 *  through the opener plugin; in browser preview we fall back to `window.open`. */
export async function openExternal(url: string): Promise<void> {
  if (isTauri()) {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl(url);
  } else {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}

/** Reflect the window's fullscreen state onto `<html data-fullscreen>` so CSS can
 *  drop the macOS traffic-light spacing in fullscreen. No-op in a browser. */
export async function watchFullscreen(): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  const win = getCurrentWindow();
  const apply = async () => {
    try {
      const fs = await win.isFullscreen();
      document.documentElement.setAttribute("data-fullscreen", String(fs));
    } catch {
      /* window may be unavailable mid-transition; ignore */
    }
  };
  await apply();
  // Entering/leaving fullscreen fires a resize event.
  return win.onResized(apply);
}

type Unlisten = () => void;

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

/** Start a crawl, streaming progress via `onEvent`. Resolves with the result. */
export async function startCrawl(
  config: CrawlConfig,
  onEvent: (e: CrawlEvent) => void
): Promise<CrawlResult> {
  if (isTauri()) {
    const { listen } = await import("@tauri-apps/api/event");
    const un: Unlisten = await listen<CrawlEvent>("crawl-event", (ev) => onEvent(ev.payload));
    try {
      return await invoke<CrawlResult>("start_crawl", { config });
    } finally {
      un();
    }
  }
  return runDemo(config, onEvent);
}

export async function cancelCrawl(): Promise<void> {
  if (isTauri()) await invoke("cancel_crawl");
}

export async function listReports(): Promise<ReportMeta[]> {
  if (isTauri()) return invoke<ReportMeta[]>("list_reports");
  return DEMO_REPORTS;
}

export async function loadReport(id: string): Promise<CrawlResult | null> {
  if (isTauri()) return invoke<CrawlResult | null>("load_report", { id });
  return id === DEMO_REPORTS[0].id ? DEMO_RESULT : null;
}

export async function deleteReport(id: string): Promise<void> {
  if (isTauri()) await invoke("delete_report", { id });
}

/** Compare two saved crawls (oldId = the earlier one). Returns null if either
 *  report is missing. In browser preview, returns a demo diff. */
export async function diffReports(oldId: string, newId: string): Promise<CrawlDiff | null> {
  if (isTauri()) return invoke<CrawlDiff | null>("diff_reports", { oldId, newId });
  return DEMO_DIFF;
}

/** Render and save a shareable HTML report. Returns the saved file path, or null
 *  in browser preview (export is a desktop-app feature). */
export async function exportHtml(result: CrawlResult): Promise<string | null> {
  if (isTauri()) return invoke<string>("save_html_report", { result });
  return null;
}

// ===== Pictures of pages =====

export type PictureEvent = { url: string; device: "desktop" | "phone"; key: string | null; at: number; left: number };
export type SavedPicture = { url: string; device: "desktop" | "phone"; key: string; at: number };
/** Something on a page picture, in page pixels from the top left. */
export type PageMark = { kind: string; x: number; y: number; w: number; h: number; value: string };
export type WholePage = { key: string; at: number; width: number; height: number; marks: PageMark[] };

/** Whether this computer has a browser to take pictures with. */
export async function picturesAvailable(): Promise<boolean> {
  return isTauri() ? invoke<boolean>("pictures_available") : false;
}
export async function havePictures(site: string, urls: string[]): Promise<SavedPicture[]> {
  return isTauri() ? invoke<SavedPicture[]>("saved_pictures", { site, urls }) : [];
}
/** The newest pictures from every site checked so far. */
export async function recentPictures(most: number): Promise<{ site: string; key: string; at: number }[]> {
  return isTauri() ? invoke("recent_pictures", { most }) : [];
}
export async function takePictures(site: string, urls: string[], device: "desktop" | "phone"): Promise<void> {
  if (isTauri()) await invoke("take_pictures", { site, urls, device });
}
export async function takeWholePage(site: string, url: string, device: "desktop" | "phone", fresh = false): Promise<WholePage> {
  if (!isTauri()) throw new Error("Pictures need the Crawlie app.");
  return invoke<WholePage>("take_whole_page", { site, url, device, fresh });
}
export async function stopPictures(): Promise<void> {
  if (isTauri()) await invoke("stop_pictures");
}
export async function onPicture(fn: (e: PictureEvent) => void): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<PictureEvent>("picture", (e) => fn(e.payload));
}
export async function onPicturesUnavailable(fn: (why: string) => void): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<string>("pictures-unavailable", (e) => fn(e.payload));
}
const PIC = typeof navigator !== "undefined" && /Windows/.test(navigator.userAgent) ? "http://pic.localhost" : "pic://localhost";
/** Address of a saved picture inside the app window. */
export const pictureUrl = (site: string, name: string, at: number): string =>
  window.CRAWLIE_PICTURES?.[name.slice(0, -2)] ?? `${PIC}/${site.toLowerCase().replace(/[^a-z0-9.]/g, "-")}/${name}.webp?${at}`;
/** Saved pictures as base64, in the order asked for. */
export async function pictureData(site: string, names: string[]): Promise<(string | null)[]> {
  return isTauri() ? invoke<(string | null)[]>("picture_data", { site, names }) : names.map(() => null);
}

// ===== Saving and copying =====

/** Save a file to Downloads. Returns its path, or null in a browser. */
export async function saveFile(name: string, text: string): Promise<string | null> {
  if (isTauri()) return invoke<string>("save_file", { name, text });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text]));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  return null;
}
/** Show a saved file in Finder or Explorer. */
export async function revealFile(path: string): Promise<void> {
  if (!isTauri()) return;
  const { revealItemInDir } = await import("@tauri-apps/plugin-opener");
  await revealItemInDir(path);
}

const DAY = 86_400_000;
const DEMO_REPORTS: ReportMeta[] = [
  {
    id: DEMO_RESULT.startedAt + "-acme-example",
    url: DEMO_RESULT.config.url,
    createdAt: DEMO_RESULT.startedAt,
    totalPages: DEMO_RESULT.summary.totalPages,
    errors: DEMO_RESULT.summary.errors,
    warnings: DEMO_RESULT.summary.warnings,
    healthScore: DEMO_RESULT.summary.healthScore,
    geoScore: DEMO_RESULT.summary.geoScore,
    a11yScore: DEMO_RESULT.summary.a11yScore,
  },
  // An older crawl of the same site, so the compare flow has two to diff.
  {
    id: DEMO_RESULT.startedAt - DAY + "-acme-example",
    url: DEMO_RESULT.config.url,
    createdAt: DEMO_RESULT.startedAt - DAY,
    totalPages: Math.max(0, DEMO_RESULT.summary.totalPages - 2),
    errors: DEMO_RESULT.summary.errors + 2,
    warnings: DEMO_RESULT.summary.warnings + 3,
    healthScore: Math.max(0, DEMO_RESULT.summary.healthScore - 9),
    geoScore: Math.max(0, DEMO_RESULT.summary.geoScore - 4),
    a11yScore: Math.max(0, DEMO_RESULT.summary.a11yScore - 6),
  },
];

const DEMO_DIFF: CrawlDiff = {
  oldId: DEMO_REPORTS[1].id,
  newId: DEMO_REPORTS[0].id,
  oldCreatedAt: DEMO_REPORTS[1].createdAt,
  newCreatedAt: DEMO_REPORTS[0].createdAt,
  healthBefore: DEMO_REPORTS[1].healthScore,
  healthAfter: DEMO_REPORTS[0].healthScore,
  healthDelta: DEMO_REPORTS[0].healthScore - DEMO_REPORTS[1].healthScore,
  geoBefore: DEMO_REPORTS[1].geoScore,
  geoAfter: DEMO_REPORTS[0].geoScore,
  geoDelta: DEMO_REPORTS[0].geoScore - DEMO_REPORTS[1].geoScore,
  a11yBefore: DEMO_REPORTS[1].a11yScore,
  a11yAfter: DEMO_REPORTS[0].a11yScore,
  a11yDelta: DEMO_REPORTS[0].a11yScore - DEMO_REPORTS[1].a11yScore,
  pagesBefore: DEMO_REPORTS[1].totalPages,
  pagesAfter: DEMO_REPORTS[0].totalPages,
  pagesAdded: ["https://acme.example/pricing", "https://acme.example/blog/whats-new"],
  pagesRemoved: ["https://acme.example/legacy-landing"],
  newIssues: [
    { rule: "broken-link", title: "Broken Link", category: "links", severity: "error", count: 1, sampleUrls: ["https://acme.example/blog/whats-new"] },
  ],
  resolvedIssues: [
    { rule: "title-missing", title: "Missing Title", category: "titles-meta", severity: "error", count: 2, sampleUrls: ["https://acme.example/pricing", "https://acme.example/about"] },
    { rule: "image-missing-alt", title: "Images Missing Alt Text", category: "images", severity: "warning", count: 4, sampleUrls: ["https://acme.example/"] },
    { rule: "description-missing", title: "Missing Meta Description", category: "titles-meta", severity: "warning", count: 1, sampleUrls: ["https://acme.example/features"] },
  ],
};

// ===== Settings =====

export type Settings = { checkOnLaunch: boolean; autoUpdate: boolean };
const DEFAULT_SETTINGS: Settings = { checkOnLaunch: true, autoUpdate: false };
const SETTINGS_KEY = "crawlie:settings";

export async function getSettings(): Promise<Settings> {
  if (isTauri()) return invoke<Settings>("get_settings");
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}") };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export async function saveSettings(s: Settings): Promise<void> {
  if (isTauri()) {
    await invoke("set_settings", { settings: s });
    return;
  }
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
}

// ===== Updates =====

/** The current app version (Tauri build version, or "dev" in the browser). */
export async function appVersion(): Promise<string> {
  if (!isTauri()) return "dev";
  try {
    const { getVersion } = await import("@tauri-apps/api/app");
    return await getVersion();
  } catch {
    return "dev";
  }
}

export type UpdateInfo = {
  version: string;
  /** Download + install the update, reporting how much has arrived from 0 to 1. */
  install: (onProgress?: (part: number) => void) => Promise<void>;
};

/** Check for an update via the Tauri updater plugin. Returns null when this is
 *  the latest version, and throws when it couldn't find out. */
export async function checkForUpdate(): Promise<UpdateInfo | null> {
  if (!isTauri()) return null;
  const { check } = await import("@tauri-apps/plugin-updater");
  const update = await check({ timeout: 20_000 });
  if (!update) return null;
  return {
    version: update.version,
    install: async (onProgress) => {
      let total = 0, got = 0;
      await update.downloadAndInstall((ev) => {
        if (ev.event === "Started") total = ev.data.contentLength ?? 0;
        else if (ev.event === "Progress") { got += ev.data.chunkLength; if (total) onProgress?.(Math.min(1, got / total)); }
        else onProgress?.(1);
      });
    },
  };
}

/** When somebody picks "Check for Updates…" in the menu bar. */
export async function onAskedForUpdate(f: () => void): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen("look-for-update", f);
}

/** Relaunch the app to finish applying an installed update. */
export async function relaunchApp(): Promise<void> {
  if (!isTauri()) return;
  const { relaunch } = await import("@tauri-apps/plugin-process");
  await relaunch();
}

/** Fallback used when the updater plugin isn't configured: a plain GitHub
 *  release lookup so users still get a download link. */
export async function latestGithubRelease(): Promise<{ version: string; url: string } | null> {
  try {
    const res = await fetch("https://api.github.com/repos/spronta/crawlie/releases/latest", {
      headers: { Accept: "application/vnd.github+json" },
    });
    if (!res.ok) return null;
    const data = await res.json();
    const version = String(data.tag_name || "").replace(/^v/, "");
    return version ? { version, url: data.html_url } : null;
  } catch {
    return null;
  }
}

// ----- Browser demo (no backend) -----
async function runDemo(config: CrawlConfig, onEvent: (e: CrawlEvent) => void): Promise<CrawlResult> {
  const result: CrawlResult = {
    ...DEMO_RESULT,
    config: { ...DEMO_RESULT.config, ...config, url: config.url || DEMO_RESULT.config.url },
  };
  const total = result.pages.length;
  onEvent({ type: "started", url: result.config.url });
  for (let i = 0; i < total; i++) {
    await new Promise((r) => setTimeout(r, 80));
    const p = result.pages[i];
    onEvent({ type: "page", url: p.finalUrl, title: p.title, status: p.status, depth: p.depth, html: true });
    onEvent({ type: "progress", crawled: i + 1, discovered: total, queued: total - i - 1, current: result.pages[i].url });
  }
  await new Promise((r) => setTimeout(r, 180));
  onEvent({ type: "done", summary: result.summary });
  return result;
}

// ===== Coding agents =====

export interface Agent { id: string; name: string; /** What to do once it's connected. */ next: string; state: "off" | "on" | "other" }
export async function listAgents(): Promise<Agent[]> { return isTauri() ? invoke<Agent[]>("list_agents") : []; }
export async function connectAgent(id: string, on: boolean): Promise<void> { if (isTauri()) await invoke("connect_agent", { id, on }); }
export async function agentSetup(): Promise<string> { return isTauri() ? invoke<string>("agent_setup") : ""; }
/** Tell connected agents what's on screen. */
export async function setOpen(now: unknown | null): Promise<void> { if (isTauri()) await invoke("set_open", { now }); }
