import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Maximize, Minus, Plus } from "lucide-react";
import { chipFor, linksTo, num, route, type Show, type Site, type SitePage } from "../lib/site";
import { pictureOf, src, watchPictures, type Device } from "../lib/pictures";
import { calmly, Stage, type Cam, type Line, type Rgb, type Sheet, type Skin } from "../lib/stage";
import { get, isLight, lookAt, openPage, set, use, type State } from "../lib/store";
import { cx, IconBtn } from "./ui";

/** Room the floating panels take up at each side. */
export const LEFT = 316, RIGHT = 336;
export const hasPanel = (s: State) => s.sel.length > 0 || !!s.todo || !!s.panel;
export const insets = (s: State) => ({ left: s.busy ? 0 : LEFT, right: !s.busy && hasPanel(s) ? RIGHT : 0 });

type Spot = { x: number; y: number; z: number; p: SitePage };
type Block = { name: string; x: number; y: number; w: number; n: number; has: Set<string> };
type Plane = { name: string; n: number; w: number; h: number; z: number };
type Layout = { W: number; H: number; spots: Spot[]; blocks: Block[]; planes: Plane[] };

/** Flat: groups packed onto shelves so the whole site fills the space it has. Every layout is centred on zero, so changing between them never jumps. */
function shelves(groups: Site["groups"], tw: number, th: number, aspect: number, px: number, head = tw * 0.24, tries = 3): Layout {
  const gap = tw * 0.075, gutter = tw * 0.34, n = groups.reduce((a, g) => a + g.pages.length, 0);
  if (!n) return { W: tw, H: th, spots: [], blocks: [], planes: [] };
  const side = Math.sqrt((n * aspect * (th + gap)) / (tw + gap)), tall = Math.max(5, Math.ceil((n / side) * 0.9));
  const rows = [...new Set([1, 2, 3, 4, 5, Math.ceil(tall / 3), Math.ceil(tall / 2)])], docs = [...new Set([2, 3, 4, 5, 6, 7, Math.ceil(tall / 2), Math.ceil(tall * 0.75), tall])];
  let best: { W: number; H: number; at: { x: number; y: number; c: number }[] } | null = null, score = -1;
  for (const r1 of rows) for (const r2 of docs) for (let k = 0; k < 26; k++) {
    const cols = Math.max(1, Math.round(side * (0.55 + k * 0.09))), W = cols * (tw + gap) + tw * 0.7;
    let x = 0, y = 0, row = 0, used = 0;
    const at = groups.map(({ pages: { length: l } }) => {
      const c = Math.min(cols, Math.ceil(l / Math.min(l, l > 24 ? r2 : r1))), w = c * (tw + gap) - gap, h = Math.ceil(l / c) * (th + gap) - gap + head;
      if (x && x + w > W) { x = 0; y += row + gutter * 0.8; row = 0; }
      const me = { x, y, c };
      x += w + gutter; row = Math.max(row, h); used = Math.max(used, x - gutter);
      return me;
    });
    const H = y + row, z = Math.min(aspect / used, 1 / H);
    if (z > score) { score = z; best = { W: used, H, at }; }
  }
  // On a big site everything ends up tiny but the names don't, so leave them more room.
  const need = 30 / Math.max(1e-4, score * px);
  if (tries && need > head * 1.04) return shelves(groups, tw, th, aspect, px, need, tries - 1);
  const { W, H, at } = best!;
  return {
    W, H, planes: [],
    blocks: groups.map((g, i) => ({ name: g.name, x: at[i].x - W / 2, y: at[i].y + head - H / 2, w: Math.min(g.pages.length, at[i].c) * (tw + gap) + gutter * 0.8, n: g.pages.length, has: new Set(g.pages.map((p) => p.u)) })),
    spots: groups.flatMap((g, i) => g.pages.map((p, k) => ({ p, z: 0, x: at[i].x - W / 2 + (k % at[i].c) * (tw + gap), y: at[i].y + head - H / 2 + Math.floor(k / at[i].c) * (th + gap) }))),
  };
}

const TILT = 60, SPIN = -26, rad = (d: number) => (d * Math.PI) / 180;
/** How big a w by h sheet looks once the camera leans over it. */
const lean = (w: number, h: number) => ({ w: w * Math.cos(rad(-SPIN)) + h * Math.sin(rad(-SPIN)), h: (w * Math.sin(rad(-SPIN)) + h * Math.cos(rad(-SPIN))) * Math.cos(rad(TILT)) });

/** Layers: one sheet for each click away from the home page, home on top. */
function layers(pages: SitePage[], tw: number, th: number, aspect: number): Layout {
  const by = new Map<number, SitePage[]>(), deepest = Math.max(0, ...pages.map((p) => p.clicks ?? 0)), most = Math.min(4, deepest);
  for (const p of pages) { const k = p.clicks === null ? 99 : Math.min(p.clicks, most); const l = by.get(k); if (l) l.push(p); else by.set(k, [p]); }
  const keys = [...by.keys()].sort((a, b) => a - b), gap = tw * 0.1, pad = tw * 0.2;
  const sheets = keys.map((k) => { const l = by.get(k)!, c = Math.max(1, Math.ceil(Math.sqrt(l.length * 3 * ((th + gap) / (tw + gap))))), r = Math.ceil(l.length / c); return { k, l, c, w: c * (tw + gap) - gap, h: r * (th + gap) - gap }; });
  const seen = sheets.map((s) => lean(s.w + pad * 2, s.h + pad * 2)), W = Math.max(...seen.map((s) => s.w)), H = Math.max(...seen.map((s) => s.h)), n = sheets.length, mid = (n - 1) / 2;
  // Far enough apart to fill the height there is, close enough to read as one stack.
  const rise = Math.min(tw * 4.5, Math.max(tw * 1.9, H * 0.5, (W / aspect - H) / Math.max(1, n - 1) / Math.sin(rad(TILT))));
  const spots: Spot[] = [], planes: Plane[] = [];
  sheets.forEach(({ k, l, c, w, h }, i) => {
    const z = (mid - i) * rise;
    planes.push({ name: k === 0 ? "Home" : k === 99 ? "Cut off from home" : (k === 1 ? "1 click" : `${k} clicks`) + (k === most && deepest > most ? " or more" : ""), n: l.length, w: w + pad * 2, h: h + pad * 2, z });
    l.forEach((p, j) => { const row = Math.floor(j / c), inRow = Math.min(c, l.length - row * c); spots.push({ p, z: z + 14, x: -(inRow * (tw + gap) - gap) / 2 + (j % c) * (tw + gap), y: -h / 2 + row * (th + gap) }); });
  });
  return { W, H, spots, blocks: [], planes };
}

/** While a site is being read: pages settle around the first one, and never move once they've landed. */
function bloom(pages: SitePage[], tw: number, th: number, aspect: number): Layout {
  const gap = tw * 0.09, cw = tw + gap, ch = th + gap, r = Math.ceil(Math.sqrt(pages.length)) + 2, cells: [number, number, number][] = [];
  for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) { const px = (x + (y & 1) / 2) * cw, py = y * ch; cells.push([px, py, Math.hypot(px / aspect, py) + Math.atan2(py, px) * 0.01]); }
  cells.sort((a, b) => a[2] - b[2]);
  let X = tw / 2, Y = th / 2;
  const spots = pages.map((p, i) => { const [x, y] = cells[i]; X = Math.max(X, Math.abs(x) + tw / 2); Y = Math.max(Y, Math.abs(y) + th / 2); return { p, z: 0, x: x - tw / 2, y: y - th / 2 }; });
  return { W: X * 2, H: Y * 2, spots, blocks: [], planes: [] };
}

// ----- Colours -----

const hex = (h: string): Rgb => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as Rgb;
const GLOW: Record<string, Rgb> = { error: hex("#ff5d5d"), warning: hex("#ffb932"), notice: [1, 1, 1], good: hex("#30d158") };
const skin = (light: boolean): Skin => light
  ? { sheet: [1, 1, 1], ink: [0, 0, 0, 0.09], line: [0, 0, 0, 0.12], pick: hex("#0071e3"), bad: hex("#cf3030"), plane: [1, 1, 1, 0.55], edge: [0, 0, 0, 0.16] }
  : { sheet: hex("#232327"), ink: [1, 1, 1, 0.13], line: [1, 1, 1, 0.16], pick: hex("#2f8bff"), bad: hex("#ff6b6b"), plane: [0.5, 0.5, 0.56, 0.17], edge: [1, 1, 1, 0.24] };
const TONE = { bad: "bg-[#ff5d5d] text-black", warn: "bg-[#ffb932] text-black", good: "bg-[#30d158] text-black", "": "bg-black/75 text-white" };
const TINT: Record<string, Rgb | null> = { bad: GLOW.error, warn: GLOW.warning, good: GLOW.good, "": null };

const flat = (l: SitePage[], d: Device) => l.flatMap((p) => { const pic = pictureOf(p.u, d); return pic ? [{ p, pic }] : []; });

export function World() {
  const [life, setLife] = useState(0);
  return <Scene key={life} again={() => setLife((n) => n + 1)} />;
}

function Scene({ again }: { again: () => void }) {
  const s = use((x) => x), site = s.site!, live = !!s.busy, deep = s.view === "layers" && !live, open = !!s.page && site.by.has(s.page);
  const box = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), over = useRef<HTMLDivElement>(null), stage = useRef<Stage | null>(null), [bad, setBad] = useState(false);
  const [size, setSize] = useState([0, 0]), [hover, setHover] = useState<{ p: SitePage; x: number; y: number } | null>(null), [pct, setPct] = useState(0), [near, setNear] = useState<{ list: SitePage[]; names: boolean }>({ list: [], names: false });
  const phone = s.device === "phone", tw = phone ? 120 : 200, th = phone ? 260 : 150, { left, right } = insets(s), light = isLight(s.theme);
  // Laid out with some room for the details panel, so opening it never moves a page.
  const shape = size[0] ? Math.round(((size[0] - left - (live ? 0 : RIGHT / 2) - 56) / (size[1] - 150)) * 8) / 8 : 1.4, room = size[1] ? Math.round((size[1] - 150) / 40) * 40 : 700;
  const L = useMemo(() => (live ? bloom : deep ? layers : null)?.(site.pages, tw, th, Math.max(0.4, shape)) ?? shelves(site.groups, tw, th, Math.max(0.4, shape), room), [deep, live, site, tw, th, shape, room]);
  const spot = useMemo(() => new Map(L.spots.map((q) => [q.p.u, q])), [L]);
  const one = s.sel.length === 1 ? s.sel[0] : null;
  const from = useMemo(() => (s.show === "links" && one && !deep ? linksTo(site, one) : null), [s.show, one, site, deep]);
  const path = useMemo(() => (deep && one ? route(site, one) : null), [deep, one, site]);
  const lit = useMemo(() => (from ? new Set([...from, one!]) : path && path.length > 1 ? new Set(path) : s.lit ? new Set(s.lit.pages) : null), [from, path, one, s.lit]);
  const sev = useMemo(() => site.todos.find((t) => t.rule === s.todo)?.sev ?? "notice", [site, s.todo]);

  const now = useRef({ L, spot, size, s, live, deep, tw, th, phone, left });
  now.current = { L, spot, size, s, live, deep, tw, th, phone, left };

  // ----- The stage -----

  const follow = useCallback(() => {
    const st = stage.current, o = over.current;
    if (!st || !o) return;
    for (const el of o.children as unknown as HTMLElement[]) { const d = el.dataset, [x, y] = st.cam.at(+d.x!, +d.y!, +(d.z ?? 0)); el.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`; }
  }, []);
  const settle = useCallback(() => {
    const st = stage.current, { L, size, s, live, deep, tw, th, phone } = now.current;
    if (!st || !size[0]) return;
    const z = Math.exp(st.cam.now.lz), wide = tw * z;
    setPct(Math.round(z * 100));
    if (live || deep) { setNear((n) => (n.list.length ? { list: [], names: false } : n)); if (live) return; }
    const names = z > 0.62, chips = s.show !== "plain" && wide > 40, sharp = wide * devicePixelRatio > (phone ? 230 : 400);
    if (deep || !(names || chips || sharp || wide > 60)) return void setNear((n) => (n.list.length ? { list: [], names: false } : n));
    const [x0, y0] = st.cam.under(-40, -40), [x1, y1] = st.cam.under(size[0] + 40, size[1] + 40), mx = (x0 + x1) / 2 - tw / 2, my = (y0 + y1) / 2 - th / 2;
    const seen = L.spots.filter((q) => q.x + tw > x0 && q.x < x1 && q.y + th > y0 && q.y < y1).sort((a, b) => Math.hypot(a.x - mx, a.y - my) - Math.hypot(b.x - mx, b.y - my)).map((q) => q.p);
    if (seen.length <= 120) lookAt(seen.map((p) => p.u));
    if (sharp) st.sharp(flat(seen.slice(0, 32), s.device).map(({ p, pic }) => ({ u: p.u, url: src(pic, "l") })));
    setNear({ list: names || chips ? seen.slice(0, 420) : [], names });
  }, []);
  useLayoutEffect(() => {
    let st: Stage;
    try { st = new Stage(canvas.current!); } catch { return setBad(true); }
    stage.current = st; st.frame = follow; st.rest = settle; st.wear(skin(isLight(get().theme)));
    const lost = (e: Event) => { e.preventDefault(); if (stage.current === st) setTimeout(again, 150); };
    canvas.current!.addEventListener("webglcontextlost", lost);
    const b = box.current!, o = new ResizeObserver(() => { st.size(b.clientWidth, b.clientHeight); setSize([b.clientWidth, b.clientHeight]); });
    o.observe(b); st.size(b.clientWidth, b.clientHeight); setSize([b.clientWidth, b.clientHeight]);
    if (window.CRAWLIE_TEST) Object.assign(window.CRAWLIE_TEST, { stage: st, where: (u: string) => { const q = now.current.spot.get(u); return q && st.cam.at(q.x + now.current.tw / 2, q.y + now.current.th / 2, q.z); } });
    return () => { stage.current = null; o.disconnect(); st.end(); };
  }, []);
  useEffect(() => { stage.current?.wear(skin(light)); }, [light]);

  // Pages, then their pictures.
  useLayoutEffect(() => {
    const st = stage.current;
    if (!st || !size[0]) return;
    st.room(site.pages.length + (live ? 60 : 0), phone);
    const sheets: Sheet[] = L.planes.map((p) => ({ x: -p.w / 2, y: -p.h / 2, w: p.w, h: p.h, z: p.z }));
    // The whole move takes about half a second to set off, however many pages there are.
    const n = L.spots.length, order = live ? null : n;
    st.tiles(L.spots.map((q) => ({ u: q.p.u, x: q.x, y: q.y, z: q.z, gone: q.p.status === 0 || q.p.status >= 400 })), tw, th, sheets, (i) => (order ? (deep ? (L.spots[i].p.clicks ?? 5) * 0.06 : (i / order) * 0.32) : 0));
  }, [L, size[0] > 0, phone]);
  useEffect(() => {
    const st = stage.current;
    if (!st || !size[0]) return;
    for (const { p, pic } of flat(site.pages, s.device)) if (!st.has(p.u)) st.picture(p.u, src(pic, "s"), false);
  }, [site, s.device, size[0] > 0]);
  useEffect(() => watchPictures((u, d, pic) => { if (pic && d === get().device) stage.current?.picture(u, src(pic, "s"), pic.fresh); }), []);

  useLayoutEffect(() => {
    const st = stage.current;
    if (!st) return;
    const sel = new Set(s.sel), glow = from || path ? null : GLOW[sev];
    st.look((u) => {
      const p = site.by.get(u)!, on = !lit || lit.has(u);
      const chip = s.show === "plain" || deep ? null : chipFor(s.show, p);
      return { dim: open ? (u === s.page ? 1 : 0) : !on ? 0.12 : s.show === "google" && p.full?.indexable !== false ? 0.12 : 1, glow: !open && lit?.has(u) ? glow : null, tint: chip ? TINT[chip[1]] : null, sel: !open && sel.has(u) };
    });
  }, [L, s.sel, lit, sev, s.show, open, s.page, deep, from, path, size[0] > 0]);
  useEffect(() => { if (!live) settle(); }, [s.show, live, L]);

  // Lines from every page that links to the chosen one, or the way to it through the layers.
  useEffect(() => {
    const st = stage.current;
    if (!st || !size[0]) return;
    const out: Line[] = [], end = one && spot.get(one);
    if (from && end) {
      const [x2, y2] = [end.x + tw / 2, end.y + th / 2], some = from.slice(0, 1500), steps = some.length > 300 ? 8 : 18;
      some.forEach((u, i) => {
        const q = spot.get(u);
        if (!q) return;
        const x1 = q.x + tw / 2, y1 = q.y + th / 2, mx = (x1 + x2) / 2, my = (y1 + y2) / 2 - Math.min(tw * 2, Math.hypot(x2 - x1, y2 - y1) * 0.25), late = Math.min(0.5, i * 0.009);
        const pt = (k: number): [number, number, number] => { const a = k / steps, b = 1 - a; return [b * b * x1 + 2 * a * b * mx + a * a * x2, b * b * y1 + 2 * a * b * my + a * a * y2, 0]; };
        for (let k = 0; k < steps; k++) out.push({ a: pt(k), b: pt(k + 1), wait: late + (k / steps) * 0.5, for: 0.5 / steps, width: 1.5, glow: 0, alpha: some.length > 40 ? 0.45 : 0.85 });
      });
    } else if (path && path.length > 1) path.slice(1).forEach((u, i) => { const a = spot.get(path[i]), b = spot.get(u); if (a && b) out.push({ a: [a.x + tw / 2, a.y + th / 2, a.z + 2], b: [b.x + tw / 2, b.y + th / 2, b.z + 2], wait: 0.1 + i * 0.26, for: 0.3, width: 3.5, glow: 9, alpha: 1 }); });
    st.draws(open ? [] : out);
  }, [from, path, spot, open, size[0] > 0]);

  // ----- Moving the camera -----

  const fitted = useRef(true), first = useRef(true);
  const all = useCallback((speed?: number) => {
    const b = box.current, cam = stage.current?.cam;
    if (!b || !b.clientWidth || !cam) return;
    fitted.current = true;
    const top = live ? 60 : 74, foot = live ? 130 : 78, W = b.clientWidth - left - right - 56, H = b.clientHeight - top - foot;
    if (!deep) {
      const z = Math.min(live ? 1.6 : 1.15, W / L.W, H / L.H) * (live ? 0.96 : 1);
      return cam.go({ ox: left + 28 + W / 2, oy: top + H / 2, cx: 0, cy: 0, lz: Math.log(z), ...(live ? {} : { tilt: 0, spin: 0 }) }, speed ?? (live ? 14 : 62));
    }
    const t = rad(TILT), a = rad(SPIN);
    let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const p of L.planes) for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
      const x = (sx * p.w) / 2, y = (sy * p.h) / 2, X = x * Math.cos(a) - y * Math.sin(a), Y = (x * Math.sin(a) + y * Math.cos(a)) * Math.cos(t) - p.z * Math.sin(t);
      x0 = Math.min(x0, X); x1 = Math.max(x1, X); y0 = Math.min(y0, Y); y1 = Math.max(y1, Y);
    }
    const z = Math.min(1, (W - 110) / (x1 - x0), H / (y1 - y0)) * 0.96;
    cam.go({ ox: left + 28 + 55 + W / 2 - ((x0 + x1) / 2) * z, oy: top + H / 2 - ((y0 + y1) / 2) * z, cx: 0, cy: 0, lz: Math.log(z), tilt: TILT, spin: SPIN }, speed ?? 38);
  }, [L, deep, live, left, right]);

  // The camera keeps the whole site in view until you move it yourself.
  useLayoutEffect(() => {
    const cam = stage.current?.cam;
    if (!size[0] || !cam || get().page) return;
    if (first.current) { first.current = false; cam.jump({ ox: size[0] / 2, oy: size[1] / 2, cx: 0, cy: 0, lz: Math.log(live ? 0.5 : 0.2), tilt: live ? 58 : 38, spin: live ? -30 : -14 }); }
    if (fitted.current) all();
  }, [size, L, all, live]);
  useEffect(() => { if (size[0] && s.fly && !s.page) all(); }, [s.fly]);
  // While pages are coming in, the camera leans and sways. It levels out when the work is done.
  useEffect(() => {
    const cam = stage.current?.cam;
    if (!cam || !live || calmly()) return;
    const t0 = performance.now();
    cam.drift = (t) => { cam.to.tilt = 30 + 4 * Math.sin((t - t0) / 3100); cam.to.spin = -9 + 7 * Math.sin((t - t0) / 4300); };
    stage.current!.wake();
    return () => { cam.drift = null; if (!get().busy) all(26); };
  }, [live]);

  // Opening a page flies into its tile until it fills the frame. Closing flies back out.
  const back = useRef<Cam | null>(null), [away, setAway] = useState(false);
  useEffect(() => {
    const st = stage.current;
    if (!size[0] || !st) return;
    const q = spot.get(s.page);
    if (s.page && q) {
      if (!back.current) back.current = { ...st.cam.to };
      const f = frame(size[0], phone), z = f.w / tw, pic = pictureOf(s.page, s.device);
      if (pic) st.sharp([{ u: s.page, url: src(pic, "l") }]);
      if (away) st.hold(false);
      st.cam.go({ ox: f.x + f.w / 2, oy: f.y + (th * z) / 2, cx: q.x + tw / 2, cy: q.y + th / 2, lz: Math.log(z), tilt: 0, spin: 0 }, away ? 400 : 110);
      const t = setTimeout(() => { setAway(true); st.hold(true); }, 720);
      return () => clearTimeout(t);
    }
    setAway(false); st.hold(false);
    if (back.current) { const c = back.current; back.current = null; if (fitted.current) all(80); else st.cam.go(c, 80); }
  }, [s.page, size, spot]);

  // Bring a chosen page out from under the details, otherwise leave the map alone.
  useEffect(() => {
    const cam = stage.current?.cam, q = one ? spot.get(one) : null;
    if (!q || !cam || !size[0] || fitted.current || deep || s.page) return;
    const c = cam.to, z = Math.exp(c.lz), x0 = c.ox + (q.x - c.cx) * z, x1 = x0 + tw * z, y0 = c.oy + (q.y - c.cy) * z, y1 = y0 + th * z, w = size[0] - RIGHT - 14;
    const dx = x1 > w ? w - x1 : x0 < LEFT + 16 ? LEFT + 16 - x0 : 0, dy = y1 > size[1] - 80 ? size[1] - 80 - y1 : y0 < 90 ? 90 - y0 : 0;
    if (dx || dy) cam.go({ ox: c.ox + dx, oy: c.oy + dy });
  }, [one]);

  const zoomAt = useCallback((k: number, px: number, py: number, smooth?: boolean) => {
    const cam = stage.current!.cam, c = cam.to, z = Math.exp(c.lz), z2 = Math.min(3.2, Math.max(0.01, z * k)), to = deep ? { lz: Math.log(z2) } : { lz: Math.log(z2), cx: c.cx + (px - c.ox) * (1 / z - 1 / z2), cy: c.cy + (py - c.oy) * (1 / z - 1 / z2) };
    fitted.current = false;
    if (smooth) cam.go(to, 120); else cam.jump(to);
  }, [deep]);
  const move = useCallback((dx: number, dy: number) => {
    const cam = stage.current!.cam, c = cam.to;
    fitted.current = false;
    cam.jump(deep ? { spin: c.spin + dx * 0.22, tilt: Math.min(86, Math.max(12, c.tilt - dy * 0.18)) } : { ox: c.ox + dx, oy: c.oy + dy });
  }, [deep]);
  useEffect(() => {
    const b = box.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      if (get().busy || !stage.current) return;
      const r = b.getBoundingClientRect();
      setHover(null);
      if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top); else move(-e.deltaX, -e.deltaY);
    };
    // Safari's engine sends trackpad pinches as gestures instead of ctrl+wheel.
    let was = 1;
    const pinch = (e: Event) => {
      e.preventDefault();
      const g = e as Event & { scale: number; clientX: number; clientY: number }, r = b.getBoundingClientRect();
      if (e.type === "gesturestart") { was = 1; return; }
      if (get().busy || !stage.current) return;
      setHover(null); zoomAt(g.scale / was, g.clientX - r.left, g.clientY - r.top); was = g.scale;
    };
    b.addEventListener("wheel", wheel, { passive: false }); b.addEventListener("gesturestart", pinch); b.addEventListener("gesturechange", pinch);
    return () => { b.removeEventListener("wheel", wheel); b.removeEventListener("gesturestart", pinch); b.removeEventListener("gesturechange", pinch); };
  }, [move, zoomAt]);
  const step = (k: number) => zoomAt(k, left + (size[0] - left - right) / 2, size[1] / 2, true);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || get().page || get().busy) return;
      if (e.key === "=" || e.key === "+") { e.preventDefault(); step(1.5); } else if (e.key === "-") { e.preventDefault(); step(1 / 1.5); } else if (e.key === "0") { e.preventDefault(); all(); }
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  });

  const drag = useRef<{ x: number; y: number; moved: boolean; u: string | null } | null>(null), last = useRef({ u: "", t: 0 });
  const at = (e: { clientX: number; clientY: number }) => { const r = box.current!.getBoundingClientRect(); return open ? null : stage.current?.pick(e.clientX - r.left, e.clientY - r.top) ?? null; };
  const point = (u: string | null) => { stage.current?.over(u); if (box.current) box.current.style.cursor = u ? "pointer" : ""; };
  const onKey = (e: React.KeyboardEvent) => {
    if (live || open || e.target !== box.current) return;
    const here = (one && spot.get(one)) || null;
    if (e.key === "Enter" && one && !s.shared) { e.preventDefault(); return openPage(one); }
    const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!dir || !L.spots.length) return;
    e.preventDefault();
    if (!here) return set({ sel: [L.spots[0].p.u], panel: null });
    let next: Spot | null = null, best = Infinity;
    for (const q of L.spots) { const dx = q.x - here.x, dy = q.y - here.y, along = dx * dir[0] + dy * dir[1], off = Math.abs(dx * dir[1]) + Math.abs(dy * dir[0]) + Math.abs(q.z - here.z) * 3; if (along > 1 && along + off * 2.5 < best) { best = along + off * 2.5; next = q; } }
    if (next) set({ sel: [next.p.u], panel: null });
  };

  return (
    <div
      ref={box}
      tabIndex={0}
      className={cx("map absolute inset-0 touch-none select-none overflow-hidden outline-none", away && open && "invisible")}
      role="application"
      aria-label={`Map of ${num(site.pages.length)} pages. Use the arrow keys to move between pages and Enter to open one.`}
      onPointerDown={(e) => { if (!e.button && !live && !(e.target as HTMLElement).closest("[data-keep]")) drag.current = { x: e.clientX, y: e.clientY, moved: false, u: at(e) }; }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (d) {
          const dx = e.clientX - d.x, dy = e.clientY - d.y;
          if (!d.moved && Math.hypot(dx, dy) > 4) { d.moved = true; setHover(null); point(null); box.current!.setPointerCapture(e.pointerId); }
          if (d.moved) { move(dx, dy); d.x = e.clientX; d.y = e.clientY; }
          return;
        }
        const u = (e.target as HTMLElement).closest("[data-keep]") ? null : at(e), p = u && site.by.get(u);
        point(p ? u : null);
        if (!p) return void (hover && setHover(null));
        setHover({ p, x: e.clientX, y: e.clientY });
      }}
      onPointerUp={(e) => {
        const d = drag.current;
        drag.current = null;
        if (!d || d.moved) return;
        const was = last.current;
        last.current = { u: d.u ?? "", t: e.timeStamp };
        if (d.u && was.u === d.u && e.timeStamp - was.t < 380 && !s.shared) return openPage(d.u);
        if (!d.u) return set(s.sel.length ? { sel: [] } : { sel: [], todo: null, lit: null, panel: null });
        const u = d.u;
        set((q) => ({ panel: null, sel: e.shiftKey ? (q.sel.includes(u) ? q.sel.filter((x) => x !== u) : [...q.sel, u]) : [u] }));
      }}
      onPointerCancel={() => { drag.current = null; }}
      onPointerLeave={() => { setHover(null); point(null); }}
      onKeyDown={onKey}
    >
      <canvas ref={canvas} aria-hidden className="absolute inset-0 size-full" />
      {bad && <p className="absolute inset-0 m-0 grid place-content-center text-center text-[15px]">This computer can’t draw the map. Everything is still in the list.</p>}
      <Labels box={over} L={L} near={near} tw={tw} th={th} show={s.show} lit={lit} hide={open || live} deep={deep} zoom={pct / 100} ready={follow} />
      {hover && !drag.current && !open && hover.p.u !== one && <Hover {...hover} room={size[0] - right} tall={size[1]} show={s.show} />}
      {!live && !open && (
        <div data-keep className="glass rise absolute bottom-3 z-10 flex h-10 items-center rounded-full px-1" style={{ left: LEFT + 6 }}>
          <IconBtn tip="Zoom out" side="top" onClick={() => step(1 / 1.5)}><Minus /></IconBtn>
          <span className="w-11 text-center text-[12px] tabular-nums">{pct}%</span>
          <IconBtn tip="Zoom in" side="top" onClick={() => step(1.5)}><Plus /></IconBtn>
          <IconBtn tip="Fit the whole site" side="top" onClick={() => all()}><Maximize className="!size-3.5" /></IconBtn>
        </div>
      )}
    </div>
  );
}

/** Words over the map. They keep their size and follow the camera. */
function Labels({ box, L, near, tw, th, show, lit, hide, deep, zoom, ready }: { box: React.RefObject<HTMLDivElement>; L: Layout; near: { list: SitePage[]; names: boolean }; tw: number; th: number; show: Show; lit: Set<string> | null; hide: boolean; deep: boolean; zoom: number; ready: () => void }) {
  const at = useMemo(() => new Map(L.spots.map((q) => [q.p.u, q])), [L]);
  useLayoutEffect(ready);
  return (
    <div ref={box} aria-hidden className={cx("pointer-events-none absolute inset-0 transition-opacity duration-300", hide && "opacity-0")}>
      {deep && L.planes.map((p) => <div key={"p" + p.name} data-x={-p.w / 2} data-y={-p.h / 2} data-z={p.z} className="absolute left-0 top-0"><span className="tag fade absolute right-3.5 top-0 flex -translate-y-1/2 items-baseline gap-2 whitespace-nowrap"><span className="text-[15px] font-semibold tracking-tight">{p.name}</span>{p.n > 1 && <span className="text-[13px] tabular-nums text-dim">{num(p.n)}</span>}</span></div>)}
      {!deep && !hide && L.blocks.map((b) => <div key={"b" + b.name} data-x={b.x} data-y={b.y} className="absolute left-0 top-0"><span className="absolute bottom-1.5 left-0 block truncate text-[12.5px] font-medium transition-opacity duration-300" style={{ maxWidth: Math.max(0, b.w * zoom), visibility: zoom && b.w * zoom < 60 ? "hidden" : undefined, opacity: lit && ![...lit].some((u) => b.has.has(u)) ? 0.3 : 1 }}>{b.name}{b.n > 4 && <span className="ml-1.5 font-normal tabular-nums text-dim">{num(b.n)}</span>}</span></div>)}
      {!deep && near.list.map((p) => {
        const q = at.get(p.u), chip = show === "plain" ? null : chipFor(show, p), off = lit && !lit.has(p.u);
        if (!q || (off && !near.names) || (!chip && !near.names)) return null;
        return (
          <div key={p.u} data-x={q.x} data-y={q.y + th} className="fade absolute left-0 top-0">
            {chip && !off && <span className={cx("absolute bottom-[3px] left-[3px] whitespace-nowrap rounded-md px-1.5 py-[3px] text-[11px] font-semibold leading-none tabular-nums", TONE[chip[1]])}>{chip[0]}</span>}
            {near.names && <span className="absolute left-0 top-0 block truncate pt-1 text-[11.5px]" style={{ maxWidth: tw * zoom, opacity: off ? 0.25 : 1 }}>{p.name}</span>}
          </div>
        );
      })}
    </div>
  );
}

/** Where an open page sits in the window. Shared with the page view so the two line up. */
export function frame(width: number, phone: boolean) {
  const room = width - LEFT - RIGHT - 48, w = Math.max(260, Math.min(phone ? 390 : 1280, room));
  return { x: LEFT + 24 + (room - w) / 2, y: 76, w };
}

function Hover({ p, x, y, room, tall, show }: { p: SitePage; x: number; y: number; room: number; tall: number; show: Show }) {
  const worst = use((s) => { const i = p.issues[0]; return i ? (s.site?.todos.find((t) => t.rule === i.rule)?.title ?? i.title) : ""; });
  const n = p.issues.length;
  const line = show === "links" && p.full ? (p.from === 1 ? "1 page links here" : `${p.from} pages link here`) : p.status !== 200 ? (p.status ? `Answers with a ${p.status} error` : "Didn’t answer") : n ? (n === 1 ? worst : `${worst}, and ${n - 1} more`) : p.full ? "Nothing to fix" : "";
  return (
    <div className="glass fade pointer-events-none absolute z-20 max-w-72 rounded-2xl px-3.5 py-2.5" style={{ left: Math.min(x + 16, room - 300), top: Math.min(y + 18, tall - 90) }}>
      <div className="truncate font-semibold">{p.name}</div>
      <div className="truncate text-[12px]">{p.path}</div>
      {line && <div className="mt-1 text-[12px]">{line}</div>}
    </div>
  );
}
