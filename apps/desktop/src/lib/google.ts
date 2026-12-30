// Clicks and positions from a Search Console file the person adds themselves.
// Kept on this computer, next to the site it belongs to.

export interface Clicks { clicks: number; shown: number; place: number }
const held = new Map<string, Map<string, Clicks> | null>();
const key = (host: string) => `search:${host}`;

export function searchFor(host: string): Map<string, Clicks> | null {
  if (!held.has(host)) { try { const raw = localStorage.getItem(key(host)); held.set(host, raw ? new Map(JSON.parse(raw) as [string, Clicks][]) : null); } catch { held.set(host, null); } }
  return held.get(host)!;
}
function split(line: string): string[] {
  const out: string[] = []; let x = "", inside = false;
  for (let i = 0; i < line.length; i++) { const c = line[i]; if (c === '"') { if (inside && line[i + 1] === '"') { x += '"'; i++; } else inside = !inside; } else if (c === "," && !inside) { out.push(x); x = ""; } else x += c; }
  return [...out, x];
}
/** Read the Pages file from Search Console. The columns are always address, clicks, times shown, rate, position. */
export function addSearch(host: string, text: string): number {
  const m = new Map<string, Clicks>(), n = (s = "") => parseFloat(s.replace(/[^\d.-]/g, "")) || 0;
  for (const line of text.replace(/^\ufeff/, "").split(/\r?\n/)) { const c = split(line); if (/^https?:\/\//.test(c[0] ?? "") && c.length >= 3) m.set(c[0].trim().replace(/\/$/, ""), { clicks: n(c[1]), shown: n(c[2]), place: n(c[4]) }); }
  if (!m.size) return 0;
  held.set(host, m);
  try { localStorage.setItem(key(host), JSON.stringify([...m].slice(0, 20000))); } catch { /* still there until Crawlie closes */ }
  return m.size;
}
export function dropSearch(host: string) { held.set(host, null); localStorage.removeItem(key(host)); }
