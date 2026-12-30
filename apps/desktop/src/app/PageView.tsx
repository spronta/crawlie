import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import { takeWholePage, type PageMark, type WholePage } from "@platform/api";
import { marksFor } from "../lib/site";
import { pictureSite, src, usePicture } from "../lib/pictures";
import { openPage, set, use } from "../lib/store";
import { Btn, cx, IconBtn } from "./ui";
import { frame, LEFT, RIGHT } from "./World";

// What's being pointed at on the open page: a kind of thing, or nothing.
type Kind = "heading" | "link" | "image-no-alt" | "contrast";
let kind: Kind | null = null, whole: WholePage | null = null;
const subs = new Set<() => void>();
const tell = () => subs.forEach((f) => f());
function useOpen() { const [, n] = useState(0); useEffect(() => { const f = () => n((x) => x + 1); subs.add(f); return () => { subs.delete(f); }; }, []); return { kind, whole }; }

const KINDS: [Kind, string, string][] = [["heading", "Headings", "heading"], ["link", "Links", "link"], ["image-no-alt", "Pictures with no description", "picture"], ["contrast", "Text that’s hard to see", "bit of text"]];

/** Switches in the details panel that outline things on the page picture. */
export function PointAt() {
  const { kind: on, whole: w } = useOpen();
  if (!w) return null;
  return (
    <div className="border-t border-line px-2 py-2">
      {KINDS.map(([k, name]) => {
        const n = w.marks.filter((m) => m.kind === k).length;
        return n ? (
          <button key={k} type="button" aria-pressed={on === k} onClick={() => { kind = on === k ? null : k; if (kind) set({ todo: null, lit: null }); tell(); }} className={cx("flex h-8 w-full items-center justify-between rounded-lg px-2 text-left transition-colors", on === k ? "bg-on" : "hover:bg-hover")}>
            <span>{name}</span><span className="tabular-nums">{n}</span>
          </button>
        ) : null;
      })}
    </div>
  );
}

const TONE: Record<string, string> = { heading: "#4b8dff", link: "#4b8dff", "image-no-alt": "#ff5d5d", image: "#f7b23b", contrast: "#f7b23b", field: "#ff5d5d" };
function Marks({ list, scale, height }: { list: PageMark[]; scale: number; height: number }) {
  return (
    <div className="fade absolute inset-0" aria-hidden>
      {list.filter((m) => m.y < height).map((m, i) => (
        <span key={i} className="absolute rounded-[5px]" style={{ left: m.x * scale - 3, top: m.y * scale - 3, width: m.w * scale + 6, height: m.h * scale + 6, boxShadow: `0 0 0 2px ${TONE[m.kind]}, 0 0 0 3px rgb(0 0 0/.35)`, background: `${TONE[m.kind]}22` }}>
          {(m.kind === "heading" || m.kind === "contrast") && (
            <span className="absolute -top-[9px] left-1.5 rounded-[5px] px-1 text-[10.5px] font-semibold leading-[16px] text-black" style={{ background: TONE[m.kind] }}>{m.kind === "heading" ? `H${m.value}` : `${m.value} to 1`}</span>
          )}
        </span>
      ))}
    </div>
  );
}

export function PageView() {
  const s = use((x) => x), site = s.site!, p = site.by.get(s.page), box = useRef<HTMLDivElement>(null);
  const quick = usePicture(s.page, s.device), { kind: on } = useOpen();
  const [w, setW] = useState<WholePage | null>(null), [why, setWhy] = useState(""), [tries, setTries] = useState(0), [wide, setWide] = useState(0), [ready, setReady] = useState(false);

  useEffect(() => {
    let live = true;
    setW(null); setWhy(""); setReady(false); whole = null; tell();
    box.current?.scrollTo(0, 0);
    if (!p || p.status !== 200) return;
    takeWholePage(pictureSite(), p.u, s.device, tries > 0).then(
      (x) => { if (live) { setW(x); whole = x; tell(); } },
      (e) => { if (live) setWhy(String(e) === "no-chrome" ? "Crawlie needs Chrome to take pictures of pages." : "This page wouldn’t open for a picture."); },
    );
    return () => { live = false; };
  }, [s.page, s.device, tries]);
  useEffect(() => { const b = box.current!; const o = new ResizeObserver(() => setWide(b.clientWidth)); o.observe(b); return () => o.disconnect(); }, []);
  useEffect(() => () => { kind = null; whole = null; tell(); }, []);

  const order = useMemo(() => (s.lit ? s.lit.pages : site.groups.flatMap((g) => g.pages.map((q) => q.u))), [s.lit, site.groups]);
  const i = order.indexOf(s.page), go = (n: number) => { const u = order[i + n]; if (u) openPage(u); };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest?.("input,textarea,[role=dialog]") || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "ArrowRight") go(1); else if (e.key === "ArrowLeft") go(-1);
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  });

  const phone = s.device === "phone", { x, y, w: width } = frame(wide || innerWidth, phone), scale = width / (phone ? 390 : 1280);
  const about = s.todo && p ? marksFor(s.todo, p.issues.filter((x) => x.rule === s.todo).map((x) => x.detail ?? "")) : null;
  const marks = w ? (about ? w.marks.filter(about) : on ? w.marks.filter((m) => m.kind === on) : []) : [];
  // Go to the first thing being pointed at.
  useEffect(() => { if (ready && marks[0]) box.current?.scrollTo({ top: Math.max(0, marks[0].y * scale - 160), behavior: "smooth" }); }, [ready, s.todo, on]);

  return (
    <div className="opened absolute inset-0 z-10">
      <div ref={box} className="absolute inset-0 overflow-y-auto overscroll-contain pb-28" style={{ paddingTop: y }}>
        <div className={cx("relative overflow-hidden bg-[var(--sheet)] shadow-[0_0_0_1px_var(--line),0_40px_120px_rgb(0_0_0/.5)]", phone ? "rounded-[30px]" : "rounded-[14px]")} style={{ marginLeft: x, width, height: w ? w.height * scale : phone ? width * 2.16 : width * 0.75 }}>
          {quick && !ready && <img src={src(quick, "l")} alt="" className="absolute inset-x-0 top-0 w-full" />}
          {w && <img src={src(w, "w")} alt={`Picture of ${p?.name}`} onLoad={() => setReady(true)} className={cx("absolute inset-0 size-full", !ready && "opacity-0")} />}
          {!quick && !w && !why && p?.status === 200 && <div className="blank absolute inset-0" />}
          {ready && marks.length > 0 && <Marks list={marks} scale={scale} height={w!.height} />}
          {(why || (p && p.status !== 200)) && (
            <div className="absolute inset-0 grid place-content-center justify-items-center gap-3 bg-panel/90 text-center">
              <p className="m-0 text-[15px] font-medium">{p && p.status !== 200 ? (p.status ? `This page answers with a ${p.status} error.` : "This page didn’t answer.") : why}</p>
              {why && <Btn kind="soft" onClick={() => setTries(tries + 1)}>Try again</Btn>}
            </div>
          )}
        </div>
      </div>
      <div className="glass bottom-3 z-10 flex h-11 -translate-x-1/2 items-center rounded-full px-1.5" style={{ left: LEFT + (wide - LEFT - RIGHT) / 2 }}>
        <IconBtn tip="Page before" side="top" className="!size-8" disabled={i <= 0} onClick={() => go(-1)}><ChevronLeft /></IconBtn>
        <span className="min-w-20 px-1 text-center tabular-nums">{!w && !why && p?.status === 200 ? <span className="working">Loading</span> : `${i + 1} of ${order.length}`}</span>
        <IconBtn tip="Next page" side="top" className="!size-8" disabled={i < 0 || i >= order.length - 1} onClick={() => go(1)}><ChevronRight /></IconBtn>
        <IconBtn tip="Take this picture again" side="top" className="!size-8" disabled={!w} onClick={() => setTries(tries + 1)}><RefreshCw className="!size-3.5" /></IconBtn>
      </div>
    </div>
  );
}
