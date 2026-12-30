// Page pictures: which ones we have, and telling each tile when its own
// arrives. Kept out of the main store so one new picture redraws one tile.

import { useSyncExternalStore } from "react";
import { havePictures, onPicture, pictureUrl, takePictures } from "@platform/api";

export type Device = "desktop" | "phone";
export type Pic = { key: string; at: number; fresh: boolean } | null;

const have = new Map<string, Pic>();
const subs = new Map<string, Set<() => void>>();
const id = (u: string, d: Device) => d[0] + u;
const tell = (k: string) => subs.get(k)?.forEach((f) => f());

let site = "";
export const pictureSite = () => site;
export function usePicture(u: string, d: Device): Pic | undefined {
  const k = id(u, d);
  return useSyncExternalStore(
    (f) => { let s = subs.get(k); if (!s) subs.set(k, (s = new Set())); s.add(f); return () => { s!.delete(f); }; },
    () => have.get(k),
  );
}
export const pictureOf = (u: string, d: Device) => have.get(id(u, d));
export const src = (p: { key: string; at: number }, size: "s" | "l" | "w") => pictureUrl(site, `${p.key}-${size}`, p.at);

const every = new Set<(u: string, d: Device, p: Pic) => void>();
/** Hear about every picture, for the map. */
export const watchPictures = (f: (u: string, d: Device, p: Pic) => void) => { every.add(f); return () => { every.delete(f); }; };
export function setPicture(u: string, d: Device, p: Pic) { have.set(id(u, d), p); tell(id(u, d)); every.forEach((f) => f(u, d, p)); }

/** Start again for another site. */
export function openPictures(name: string) {
  if (name === site) return;
  site = name;
  const keys = [...have.keys()];
  have.clear();
  keys.forEach(tell);
}

/** Load whatever is already saved for these pages. Returns the ones missing. */
export async function loadPictures(urls: string[], d: Device): Promise<string[]> {
  const name = site, saved = await havePictures(name, urls);
  if (name !== site) return [];
  for (const s of saved) if (!have.has(id(s.url, s.device))) setPicture(s.url, s.device, { key: s.key, at: s.at, fresh: false });
  return urls.filter((u) => !have.get(id(u, d)));
}

export const take = (urls: string[], d: Device) => (urls.length ? takePictures(site, urls, d) : Promise.resolve());

export const listenForPictures = (after: (left: number) => void) =>
  onPicture((e) => {
    setPicture(e.url, e.device, e.key ? { key: e.key, at: e.at, fresh: true } : null);
    after(e.left);
  });
