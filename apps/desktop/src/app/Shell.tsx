import { Agents } from "./Agents";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, ChevronLeft, EyeOff, Gauge, Layers, Link2, List as ListIcon, Map as MapIcon, Monitor, Smartphone, Sparkles, TriangleAlert, X } from "lucide-react";
import { watchFullscreen } from "@platform/api";
import { num, plural, type Show } from "../lib/site";
import { src, usePicture } from "../lib/pictures";
import { TABLES } from "../lib/tables";
import { again, anythingNew, begin, clear, closePage, get, home, isLight, refreshAgents, set, setDevice, show, stop, subscribe, tellAgents, use, type View } from "../lib/store";
import { Btn, cx, IconBtn, Menu, Seg, Tips } from "./ui";
import { Sidebar } from "./Sidebar";
import { LEFT, World } from "./World";
import { PageView } from "./PageView";
import { List } from "./List";
import { Details } from "./Details";
import { Start } from "./Start";
import { Share } from "./Share";
import { Palette } from "./Palette";
import { Settings } from "./Settings";
import { keepLooking, useUpdate } from "../lib/update";
import { Update, UpdateNotes } from "./Update";

const SHOWS: { v: Show; name: string; note: string; icon: JSX.Element }[] = [
  { v: "plain", name: "Just the pages", note: "Nothing on top", icon: <Sparkles /> },
  { v: "problems", name: "Problems", note: "How many on each page", icon: <TriangleAlert /> },
  { v: "links", name: "Links", note: "Pick a page to see what links to it", icon: <Link2 /> },
  { v: "speed", name: "Speed", note: "How long each page took to answer", icon: <Gauge /> },
  { v: "google", name: "Hidden pages", note: "Pages that can’t show in Google", icon: <EyeOff /> },
];
const VIEWS: [View, ReactNode, string][] = [["map", <><MapIcon />Map</>, "Every page, by section"], ["layers", <><Layers />Layers</>, "How many clicks from the home page"], ["list", <><ListIcon />List</>, "Every page in a table"]];

const Pill = ({ className, children }: { className?: string; children: ReactNode }) => <div className={cx("glass rise !relative flex h-11 items-center rounded-full", className)}>{children}</div>;

function Top() {
  const tight = !["none", "looking"].includes(useUpdate().step), s = use((x) => x), site = s.site!, p = s.page ? site.by.get(s.page) : null, seen = SHOWS.find((x) => x.v === s.show)!, table = TABLES.find((t) => t.id === s.table) ?? TABLES[0];
  return (
    <div data-tauri-drag-region className="pointer-events-none absolute right-3 top-3 z-30 flex h-11 items-center gap-2 [&>*>*]:pointer-events-auto" style={{ left: LEFT + 6 }}>
      <div className="flex min-w-0 flex-1 items-center">
        {p ? (
          <Pill key="back" className="min-w-0 max-w-full pl-1 pr-4"><IconBtn tip="Back" onClick={closePage}><ChevronLeft className="!size-[18px]" /></IconBtn><span className="ml-1 truncate text-[14px] font-semibold tracking-tight">{p.name}</span></Pill>
        ) : s.lit ? (
          <Pill key="lit" className="min-w-0 max-w-full pl-4 pr-1.5"><span className="truncate text-[14px] font-semibold tracking-tight">{s.lit.label}</span><span className="ml-2 mr-1 shrink-0 tabular-nums">{num(s.lit.pages.length)}</span><IconBtn tip="Show every page" onClick={clear}><X /></IconBtn></Pill>
        ) : s.view === "list" ? (
          <Pill key="table" className="min-w-0 max-w-full gap-2 px-4"><span className="truncate text-[14px] font-semibold tracking-tight">{table.name}</span></Pill>
        ) : <Pill key="count" className={cx("whitespace-nowrap px-4", tight && "max-[1220px]:hidden")}><span className="text-[14px] font-semibold tracking-tight tabular-nums">{plural(site.pages.length, "page")}{site.result && site.result.pages.length >= site.result.config.maxPages && site.result.config.maxPages > 1 ? ", the most you asked for" : ""}</span></Pill>}
      </div>
      {!p && <div><Seg label="View" className="glass rise !relative !h-11 !rounded-full !bg-[var(--glass)] !p-1.5 [&_button]:!h-8 [&_button]:!px-3.5" value={s.view} onChange={show} items={VIEWS} /></div>}
      <div className="flex flex-1 items-center justify-end gap-2">
        {s.view !== "list" || p ? (
          <Pill className="gap-0.5 px-1.5">
            {!p && s.view === "map" && <Menu value={s.show} onPick={(v) => set({ show: v as Show })} items={SHOWS} trigger={<button type="button" aria-label="Show on the map" className="flex h-8 items-center gap-1.5 rounded-full px-3 font-medium transition-colors hover:bg-hover data-[state=open]:bg-on [&>svg]:size-4">{seen.icon}{seen.v === "plain" ? "Show" : seen.name}<ChevronDown className="!size-3.5" /></button>} />}
            {!s.shared && <Seg label="Screen" value={s.device} onChange={(d) => void setDevice(d)} items={[["desktop", <Monitor key="d" />, "Desktop"], ["phone", <Smartphone key="p" />, "Phone"]]} className="!bg-transparent [&_button]:!px-2" />}
          </Pill>
        ) : null}
        {!s.shared && <Update />}
        {!s.shared && <Share />}
      </div>
    </div>
  );
}

/** Counts up smoothly instead of jumping. */
function Count({ to }: { to: number }) {
  const [n, setN] = useState(to), now = useRef(to);
  useEffect(() => {
    let raf = 0;
    const f = () => { const d = to - now.current; if (Math.abs(d) < 0.5) { now.current = to; return setN(to); } now.current += d * 0.14; setN(Math.round(now.current)); raf = requestAnimationFrame(f); };
    raf = requestAnimationFrame(f);
    return () => cancelAnimationFrame(raf);
  }, [to]);
  return <>{num(n)}</>;
}

/** While a site is being read: how many pages so far, as big as it can be. */
function Reading() {
  const busy = use((s) => s.busy)!, host = use((s) => s.site!.host), n = use((s) => s.site!.pages.length), shots = use((s) => s.shots), checking = !!busy.links;
  const part = checking ? 1 : busy.found ? Math.min(1, busy.read / busy.found) : 0;
  return (
    <>
      <div data-tauri-drag-region className="absolute inset-x-0 top-0 z-30 grid h-14 place-items-center text-[14px] font-semibold tracking-tight">{host}</div>
      <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-[46vh] bg-gradient-to-t from-[var(--win)] via-[color-mix(in_srgb,var(--win)_70%,transparent)] to-transparent" />
      <div className="pointer-events-none absolute inset-x-10 bottom-9 z-20 flex items-end justify-between gap-8">
        <div className="rise" role="status">
          <div className="text-[clamp(110px,17vw,230px)] font-semibold leading-[.8] tracking-[-.06em] tabular-nums"><Count to={n} /></div>
          <div className="mt-6 text-[19px] font-medium tracking-tight">{n === 1 ? "page" : "pages"}</div>
        </div>
        <div className="rise pointer-events-auto flex w-[270px] flex-col items-stretch gap-4 pb-1">
          <div className="h-[3px] overflow-hidden rounded-full bg-on"><div className="h-full rounded-full bg-fg transition-[width] duration-700 ease-out" style={{ width: `${Math.max(2, part * 100)}%` }} /></div>
          <div className="flex items-end justify-between gap-4">
            <div className="tabular-nums leading-relaxed text-[14px]"><div className="working">{checking ? `Trying every link, ${busy.links}` : n ? "Reading every page" : `Opening ${host}`}</div>{shots && <div>{num(shots.done)} pictures taken</div>}</div>
            <Btn kind="soft" onClick={stop}>Stop</Btn>
          </div>
        </div>
      </div>
    </>
  );
}

/** The site's own colours, thrown softly across the room behind it. */
function Ambient() {
  const url = use((s) => { const p = s.site?.pages; return p?.find((x) => x.path === "/")?.u ?? p?.[0]?.u ?? ""; }), pic = usePicture(url, "desktop"), theme = use((s) => s.theme), ref = useRef<HTMLCanvasElement>(null), [on, setOn] = useState(false);
  const from = pic ? src(pic, "s") : "";
  useEffect(() => {
    if (!from) return setOn(false);
    const i = new Image();
    i.crossOrigin = "anonymous";
    i.onload = () => {
      const c = ref.current?.getContext("2d"), tiny = document.createElement("canvas"), t = tiny.getContext("2d", { willReadFrequently: true });
      if (!c || !t) return;
      // Shrunk to a few pixels then drawn big again, which blurs it for free.
      const w = (tiny.width = 9), h = (tiny.height = 6), pale = isLight(theme);
      t.imageSmoothingQuality = "high"; t.drawImage(i, 0, 0, w, h);
      try {
        // Keep each colour but set how light it is, so the room suits the theme whatever the site looks like.
        const d = t.getImageData(0, 0, w, h);
        for (let k = 0; k < d.data.length; k += 4) {
          const [r, g, b] = [d.data[k], d.data[k + 1], d.data[k + 2]], mean = (r + g + b) / 3, far = Math.max(1, Math.abs(r - mean), Math.abs(g - mean), Math.abs(b - mean)), rich = Math.min(1, far / 70), base = pale ? 236 + (mean / 255) * 12 : 13 + (mean / 255) * 12, warm = r > g && r > b ? 0.55 : 1, push = (pale ? 30 : 44) * rich * warm;
          [r, g, b].forEach((v, n) => { d.data[k + n] = base + ((v - mean) / far) * push; });
        }
        t.putImageData(d, 0, 0);
      } catch { return; }
      c.imageSmoothingQuality = "high"; c.clearRect(0, 0, 240, 160); c.drawImage(tiny, 0, 0, 240, 160);
      setOn(true);
    };
    i.src = from;
  }, [from, theme]);
  return <canvas ref={ref} width={240} height={160} aria-hidden className={cx("pointer-events-none absolute -inset-[12%] size-[124%] transition-opacity duration-[2500ms]", on ? "opacity-100" : "opacity-0")} />;
}

export function Shell() {
  const s = use((x) => x), site = s.site, [gone, setGone] = useState(!!site);
  // The start screen falls past the camera while the map comes in behind it.
  useEffect(() => { if (!site) return setGone(false); const t = setTimeout(() => setGone(true), 900); return () => clearTimeout(t); }, [!site]);
  useEffect(() => {
    const m = matchMedia("(prefers-color-scheme: light)"), put = () => { document.documentElement.dataset.app = isLight(get().theme) ? "light" : "dark"; };
    put();
    m.addEventListener("change", put);
    return () => m.removeEventListener("change", put);
  }, [s.theme]);
  useEffect(() => {
    if (get().shared) { document.documentElement.dataset.plain = ""; return; }
    begin();
    const enough = keepLooking();
    void refreshAgents();
    let due = 0;
    const off = subscribe(() => { clearTimeout(due); due = window.setTimeout(tellAgents, 400); }), back = () => { void anythingNew(); void refreshAgents(); };
    addEventListener("focus", back);
    let un = () => {};
    void watchFullscreen().then((f) => { un = f; });
    return () => { un(); off(); enough(); clearTimeout(due); removeEventListener("focus", back); };
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const cmd = e.metaKey || e.ctrlKey, q = get();
      if (cmd && e.key.toLowerCase() === "k") { e.preventDefault(); if (q.site && !q.busy) set({ palette: !q.palette }); return; }
      if (!q.shared && cmd) {
        if (e.key === ",") { e.preventDefault(); return set({ settings: true }); }
        if (e.key.toLowerCase() === "n") { e.preventDefault(); return home(); }
        if (e.key.toLowerCase() === "r") { e.preventDefault(); if (q.site && !q.busy) again(); return; }
      }
      if (e.key !== "Escape" || (e.target as HTMLElement).closest?.("input,textarea,[role=dialog],[role=menu]") || q.palette || q.settings || q.agents) return;
      if (q.page) closePage();
      else if (q.sel.length && q.todo) set({ sel: [] });
      else if (q.sel.length || q.todo || q.lit || q.panel) clear();
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, []);
  return (
    <Tips>
      <main className="absolute inset-0 overflow-hidden bg-win">
        {site && (
          <>
            <Ambient key={site.host} />
            {s.view === "list" && !s.busy ? <div className={cx(s.page && "invisible")}><List /></div> : <World key={site.host} />}
            {s.page && !s.busy && <PageView />}
            {s.busy ? <Reading /> : <><Top /><Details /></>}
          </>
        )}
        {(!site || !gone) && <Start leaving={!!site} />}
        {(!site || !s.busy) && <Sidebar key={site ? "site" : "start"} />}
        {!site && gone === false && <div className="absolute right-3 top-3 z-30"><Update /></div>}
        {!s.shared && !s.busy && !s.settings && <UpdateNotes />}
      </main>
      <Palette />
      <Settings />
      <Agents />
    </Tips>
  );
}
