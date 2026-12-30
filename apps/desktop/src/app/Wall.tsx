import { useEffect, useMemo, useRef, useState } from "react";
import { pictureUrl, recentPictures } from "@platform/api";

/** Little made-up pages, drawn here so the first launch has something to look at. */
const INKS = [["#ff9a3c", "#ff5e3a"], ["#36c5f0", "#0a84ff"], ["#34d399", "#0f9d78"], ["#ffd45e", "#ff9f0a"], ["#ff7a9c", "#ff375f"], ["#5ee7df", "#30b0c7"], ["#c9ccd3", "#8e929c"], ["#3a3a3f", "#111113"]];
const bar = (x: number, y: number, w: number, h: number, c: string, r = h / 2) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${c}"/>`;
function mini(n: number): string {
  const [a, b] = INKS[n % INKS.length], dark = n % 5 === 3, bg = dark ? "#131315" : n % 7 === 4 ? "#fbf7f0" : "#fff", ink = dark ? "#f4f4f6" : "#1d1d1f", soft = dark ? "#3b3b40" : "#dcdce1", g = `url(#g)`;
  const nav = bar(18, 14, 26, 7, ink) + [200, 226, 252].map((x) => bar(x, 15, 16, 5, soft)).join("") + bar(280, 11, 24, 12, g);
  const lines = (x: number, y: number, w: number, k: number) => Array.from({ length: k }, (_, i) => bar(x, y + i * 11, i === k - 1 ? w * 0.6 : w, 5, soft)).join("");
  const body = [
    () => `<rect y="34" width="320" height="118" fill="${g}"/>` + bar(70, 68, 180, 15, "#fff") + bar(100, 90, 120, 15, "#fff") + bar(134, 118, 52, 16, "#fff") + [18, 120, 222].map((x) => bar(x, 170, 80, 52, soft, 8)).join(""),
    () => bar(18, 54, 128, 15, ink) + bar(18, 76, 96, 15, ink) + lines(18, 104, 118, 3) + bar(18, 146, 50, 16, g) + `<rect x="166" y="46" width="136" height="126" rx="12" fill="${g}"/>` + lines(18, 196, 284, 3),
    () => bar(18, 46, 150, 14, ink) + Array.from({ length: 6 }, (_, i) => `<rect x="${18 + (i % 3) * 98}" y="${74 + Math.floor(i / 3) * 80}" width="88" height="68" rx="8" fill="${i % 4 === n % 4 ? g : soft}"/>`).join(""),
    () => bar(74, 48, 172, 14, ink) + bar(110, 68, 100, 14, ink) + `<rect x="74" y="96" width="172" height="62" rx="8" fill="${g}"/>` + lines(74, 172, 172, 5),
    () => bar(96, 46, 128, 14, ink) + [18, 118, 218].map((x, i) => `<rect x="${x}" y="78" width="84" height="140" rx="10" fill="${i === 1 ? g : soft}"/>` + bar(x + 12, 92, 40, 9, i === 1 ? "#fff" : ink)).join(""),
    () => `<rect y="34" width="320" height="206" fill="${g}"/>` + `<circle cx="226" cy="146" r="66" fill="#fff" opacity=".22"/>` + bar(22, 100, 150, 20, "#fff") + bar(22, 128, 110, 20, "#fff") + bar(22, 166, 56, 18, "#fff"),
  ][n % 6]();
  return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="320" height="240" viewBox="0 0 320 240"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="320" height="240" fill="${bg}"/>${nav}${body}</svg>`)}`;
}

const COLS = 9, ROWS = 7;
/** A wall of pages drifting past behind the box. Yours, once you've checked a site. */
export function Wall({ beat }: { beat: string }) {
  const ref = useRef<HTMLDivElement>(null), [mine, setMine] = useState<string[]>([]);
  useEffect(() => { void recentPictures(COLS * ROWS).then((l) => setMine(l.map((p) => pictureUrl(p.site, `${p.key}-s`, p.at)))).catch(() => {}); }, []);
  const tiles = useMemo(() => Array.from({ length: COLS * ROWS }, (_, i) => { const k = (i * 23) % (COLS * ROWS); return mine[k] ?? (mine.length > 20 ? mine[k % mine.length] : mini(k)); }), [mine]);
  // Each key you press sends a ripple of light out across the pages.
  useEffect(() => {
    if (!beat || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    ref.current?.querySelectorAll<HTMLElement>("[data-far]").forEach((el) => el.animate([{ filter: "brightness(1)" }, { filter: "brightness(1.9)", offset: 0.25 }, { filter: "brightness(1)" }], { duration: 620, delay: +el.dataset.far! * 95, easing: "ease-out" }));
  }, [beat]);
  return (
    <div aria-hidden className="wall pointer-events-none absolute inset-0 overflow-hidden">
      <div ref={ref} className="absolute left-1/2 top-1/2 flex gap-4">
        {Array.from({ length: COLS }, (_, c) => (
          <div key={c} className="col flex shrink-0 flex-col">
            {[0, 1].flatMap((half) => Array.from({ length: ROWS }, (_, r) => (
              <span key={`${half}-${r}`} data-far={Math.round(Math.hypot(c - COLS / 2, half * ROWS + r - ROWS))} className="mb-4 block h-[165px] w-[220px] overflow-hidden rounded-[10px] bg-[var(--sheet)] shadow-[0_0_0_1px_var(--line)]"><img src={tiles[c * ROWS + r]} alt="" decoding="async" className="size-full object-cover object-top" /></span>
            )))}
          </div>
        ))}
      </div>
    </div>
  );
}
