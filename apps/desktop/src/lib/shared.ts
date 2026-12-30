// Opening a map that somebody sent: the data is already in the page, so there's
// nothing to crawl and nothing to run.

import type { Shared } from "./share";
import type { State } from "./store";
import { buildSite } from "./site";
import { openPictures, setPicture } from "./pictures";
import { setCustomRules } from "./rules";

declare global {
  interface Window { CRAWLIE_MAP?: Shared; CRAWLIE_PICTURES?: Record<string, string>; CRAWLIE_TEST?: Record<string, unknown> }
}

export function openShared(): Partial<State> | null {
  const m = window.CRAWLIE_MAP;
  if (!m) return null;
  setCustomRules(m.result.customRules);
  const site = buildSite(m.result), files: Record<string, string> = {};
  openPictures(site.host);
  for (const [k, b] of Object.entries(m.pictures ?? {})) files[k] = URL.createObjectURL(new Blob([Uint8Array.from(atob(b), (c) => c.charCodeAt(0))], { type: "image/webp" }));
  // In a link the pictures are files next to the page.
  if (!m.pictures) for (const k of Object.values(m.pics)) files[k] = `${location.pathname.replace(/\/$/, "")}/${k}.webp`;
  window.CRAWLIE_PICTURES = files;
  for (const [u, key] of Object.entries(m.pics)) if (files[key]) setPicture(u, "desktop", { key, at: 0, fresh: false });
  return { site, shared: true };
}
