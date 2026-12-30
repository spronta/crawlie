import { memo, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Columns3, Download, Search, X } from "lucide-react";
import { saveFile } from "@platform/api";
import { addSearch, dropSearch, searchFor } from "../lib/google";
import { num, plural, type SitePage } from "../lib/site";
import { src, usePicture } from "../lib/pictures";
import { promptFor } from "../lib/prompt";
import { openPage, pick, set, use } from "../lib/store";
import { forget, rowsOf, TABLES, toSheet, type Col, type Row } from "../lib/tables";
import { Btn, cx, IconBtn, Menu, Pop, Toggle } from "./ui";
import { CopyBtn } from "./Details";
import { hasPanel, LEFT, RIGHT } from "./World";

const HIGH = 40, AZ = new Intl.Collator("en", { numeric: true });
const seenCols = (id: string): string[] => { try { return JSON.parse(localStorage.getItem(`columns:${id}`) ?? "[]") as string[]; } catch { return []; } };

function Thumb({ p }: { p: SitePage }) {
  const pic = usePicture(p.u, "desktop");
  return <span className="h-[27px] w-9 shrink-0 overflow-hidden rounded-[5px] bg-[var(--sheet)] shadow-[0_0_0_1px_var(--line)]">{pic && <img src={src(pic, "s")} alt="" loading="lazy" className="size-full object-cover object-top" />}</span>;
}

const Line = memo(function Line({ r, i, cols, grid, on }: { r: Row; i: number; cols: Col[]; grid: string; on: boolean }) {
  return (
    <div role="row" aria-rowindex={i + 2} aria-selected={on} data-i={i} className={cx("absolute left-0 grid w-full items-center rounded-[10px]", on ? "bg-[var(--pick)] text-white [&_*]:!text-white" : i % 2 ? "bg-[color-mix(in_srgb,var(--fg)_3%,transparent)] hover:bg-hover" : "hover:bg-hover")} style={{ gridTemplateColumns: grid, height: HIGH, transform: `translateY(${i * HIGH}px)` }}>
      {cols.map((c) => {
        const v = c.show ? c.show(r) : (c.get(r) ?? ""), bad = v !== "" && v !== 0 && c.bad?.(r);
        return (
          <div key={c.key} role="gridcell" title={typeof v === "string" && v.length > 24 ? v : undefined} className={cx("min-w-0 px-2.5", c.num && "text-right tabular-nums", bad && "text-bad")}>
            {c.page && c.key === "page" && r.p ? <span className="flex items-center gap-2.5"><Thumb p={r.p} /><span className="truncate font-medium">{v}</span></span> : <span className={cx("block truncate", c.page && "font-medium")}>{v}</span>}
          </div>
        );
      })}
    </div>
  );
});

/** Search Console, your own columns and script changes need something first. */
function Empty({ what }: { what?: string }) {
  const site = use((s) => s.site!), [say, setSay] = useState(""), file = useRef<HTMLInputElement>(null);
  if (what === "gsc") return (
    <div className="grid max-w-[420px] gap-4 text-center">
      <div className="text-[22px] font-semibold tracking-tight">See your Google clicks here</div>
      <p className="m-0 text-[14px] leading-relaxed">In Search Console, open Performance, choose Export, then Download CSV. Unzip it and add the file called Pages.csv. It stays on this computer.</p>
      <div><Btn kind="solid" size="lg" onClick={() => file.current?.click()}>Add Pages.csv</Btn></div>
      <input ref={file} type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => { const x = e.target.files?.[0]; e.target.value = ""; if (!x) return; void x.text().then((t) => { if (!addSearch(site.host, t)) return setSay("That file has no pages in it. Look for the one called Pages.csv."); forget(site, "search"); set((s) => ({ fly: s.fly + 1 })); }); }} />
      {say && <p role="alert" className="m-0 text-bad">{say}</p>}
    </div>
  );
  const [head, text] = what === "extract" ? ["Pull anything out of every page", "Prices, dates, authors, tags. Add what to look for under Options when you start a check, and it shows up here as columns."] : what === "render" ? ["Turn on “Wait for scripts” to see this", "Crawlie then compares each page before and after its scripts run. It’s under Options when you start a check."] : ["Nothing here", "This site has none of these."];
  return <div className="grid max-w-[400px] gap-2 text-center"><div className="text-[20px] font-semibold tracking-tight">{head}</div><p className="m-0 text-[14px] leading-relaxed">{text}</p></div>;
}

export function List() {
  const s = use((x) => x), site = s.site!, table = TABLES.find((t) => t.id === s.table) ?? TABLES[0];
  const [filter, setFilter] = useState<number | null>(null), [by, setBy] = useState<{ k: string; up: boolean } | null>(null), [text, setText] = useState(""), [hidden, setHidden] = useState<string[]>([]), [saved, setSaved] = useState(""), q = useDeferredValue(text.trim());
  const box = useRef<HTMLDivElement>(null), [top, setTop] = useState(0), [tall, setTall] = useState(800), last = useRef({ i: -1, t: 0 });
  useLayoutEffect(() => { setFilter(null); setText(""); setHidden(seenCols(table.id)); setBy(null); box.current?.scrollTo(0, 0); setTop(0); setSaved(""); }, [table.id]);
  useLayoutEffect(() => { const b = box.current; if (!b) return; const o = new ResizeObserver(() => setTall(b.clientHeight)); o.observe(b); return () => o.disconnect(); }, []);

  const all = useMemo(() => rowsOf(site, table.id), [site, table.id, s.fly]);
  const every = useMemo(() => table.cols(site), [site, table]), cols = useMemo(() => every.filter((c, i) => !i || !hidden.includes(c.key)), [every, hidden]);
  const only = useMemo(() => (s.lit && s.todo ? new Set(s.lit.pages) : null), [s.lit, s.todo]);
  const base = useMemo(() => (only ? all.filter((r) => r.p && only.has(r.p.u)) : all), [all, only]);
  const counts = useMemo(() => table.filters.map((x) => { let n = 0; for (const r of base) if (x.test(r)) n++; return n; }), [base, table]);
  // Sorting is the slow part on a big site, so it's done once and typing only narrows it down.
  const sorted = useMemo(() => {
    const c = every.find((x) => x.key === (by?.k ?? table.most));
    if (!c) return base;
    const dir = (by ? by.up : !!table.up) ? 1 : -1, big = base.length > 12000;
    const l = base.map((r) => { const v = c.get(r) ?? (c.num ? -Infinity : ""); return { v: big && typeof v === "string" ? v.toLowerCase() : v, r }; });
    l.sort(({ v: a }, { v: b }) => (a === b ? 0 : a === "" ? 1 : b === "" ? -1 : !big && typeof a === "string" && typeof b === "string" ? AZ.compare(a, b) * dir : a < b ? -dir : dir));
    return l.map((x) => x.r);
  }, [base, by, table, every]);
  const rows = useMemo(() => {
    let l = filter === null ? sorted : sorted.filter(table.filters[filter].test);
    if (q) {
      let hit: (x: string) => boolean; const re = /^\/(.+)\/$/.exec(q), low = q.toLowerCase();
      if (re) { try { const x = new RegExp(re[1], "i"); hit = (v) => x.test(v); } catch { hit = () => false; } } else hit = (v) => v.toLowerCase().includes(low);
      const words = every.filter((c) => !c.num);
      l = l.filter((r) => hit(r.u) || words.some((c) => { const v = c.get(r); return typeof v === "string" && hit(v); }));
    }
    return l;
  }, [sorted, filter, q, table, every]);

  const need = cols.reduce((a, c) => a + c.w, 0), grid = cols.map((c) => `minmax(${c.w}px, ${c.w}fr)`).join(" "), from = Math.max(0, Math.floor(top / HIGH) - 8), to = Math.min(rows.length, Math.ceil((top + tall) / HIGH) + 8);
  const right = hasPanel(s) ? RIGHT : 14, one = s.sel.length === 1 ? s.sel[0] : null, [mark, setMark] = useState<string | null>(null);
  useEffect(() => { if (!one) setMark(null); }, [one]);
  const choose = (i: number) => { const r = rows[i]; if (!r) return; setMark(r.id); if (r.p) pick(r.p.u); };
  const step = (d: number) => { const i = Math.min(rows.length - 1, Math.max(0, rows.findIndex((r) => r.id === mark) + d)); choose(i); const b = box.current!; if (i * HIGH < b.scrollTop) b.scrollTop = i * HIGH; else if ((i + 1) * HIGH > b.scrollTop + b.clientHeight - 44) b.scrollTop = (i + 1) * HIGH - b.clientHeight + 44; };
  // What there is to fix in the rows on show, so it can be handed to an agent.
  const fixes = useMemo(() => { if (!table.fixes) return []; const on = new Set(rows.map((r) => r.p?.u)); return site.todos.filter((t) => table.fixes!.test(t.rule) && (t.whole || t.pages.some((u) => on.has(u)))); }, [rows, table, site]);
  const save = async (kind: string) => {
    const day = new Date(site.at).toISOString().slice(0, 10), name = `${site.host} ${table.name.toLowerCase()} ${day}`;
    if (kind === "copy") { await navigator.clipboard.writeText(toSheet(cols, rows, "\t")); setSaved("Copied. Paste it into a sheet."); }
    else if (kind === "csv") { await saveFile(`${name}.csv`, "\ufeff" + toSheet(cols, rows, ",")); setSaved("Saved to Downloads"); }
    setTimeout(() => setSaved(""), 2600);
  };
  return (
    <div className="fade absolute inset-0 flex flex-col" style={{ paddingLeft: LEFT + 6, paddingRight: right, paddingTop: 66 }}>
      <div className="flex min-h-11 shrink-0 items-start gap-2 pb-2">
        <div className="flex min-w-0 flex-1 flex-wrap gap-1.5" role="group" aria-label="Filters">
          {all.length > 0 && <Chip on={filter === null} n={base.length} onClick={() => setFilter(null)}>All</Chip>}
          {table.filters.map((x, i) => (counts[i] ? <Chip key={x.name} on={filter === i} n={counts[i]} onClick={() => { setFilter(filter === i ? null : i); box.current?.scrollTo(0, 0); }}>{x.name}</Chip> : null))}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <label className="flex h-8 w-[168px] items-center gap-2 rounded-full bg-hover px-3 focus-within:bg-on [&>svg]:size-3.5 [&>svg]:shrink-0"><Search /><input value={text} onChange={(e) => { setText(e.target.value); box.current?.scrollTo(0, 0); }} placeholder="Find in here" aria-label="Find in this table" spellCheck={false} className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-dim" />{text && <button type="button" aria-label="Clear" onClick={() => setText("")}><X className="size-3.5" /></button>}</label>
          {fixes.length > 0 && <CopyBtn kind="soft" text={() => promptFor(site, fixes, filter === null && !q ? undefined : rows.flatMap((r) => (r.p ? [r.p.u] : [])))}>Copy prompt</CopyBtn>}
          <Pop width={250} trigger={<IconBtn tip="Columns"><Columns3 /></IconBtn>}><div className="max-h-[50vh] overflow-y-auto px-2">{every.slice(1).map((c) => <Toggle key={c.key} label={c.name} on={!hidden.includes(c.key)} onChange={(v) => { const h = v ? hidden.filter((k) => k !== c.key) : [...hidden, c.key]; setHidden(h); localStorage.setItem(`columns:${table.id}`, JSON.stringify(h)); }} />)}</div></Pop>
          {!s.shared && <Menu onPick={(k) => void save(k)} items={[{ v: "csv", name: "Save as a spreadsheet", note: `${plural(rows.length, "row")}, as CSV` }, { v: "copy", name: "Copy for Sheets or Excel" }]} trigger={<IconBtn tip="Save this table"><Download /></IconBtn>} />}
          {table.id === "search" && searchFor(site.host) && <Btn size="sm" onClick={() => { dropSearch(site.host); forget(site, "search"); set((x) => ({ fly: x.fly + 1 })); }}>Remove</Btn>}
        </div>
      </div>
      {saved && <div role="status" className="glass rise bottom-4 left-1/2 z-20 rounded-full px-4 py-2.5 font-medium">{saved}</div>}
      <div
        ref={box}
        role="grid"
        tabIndex={0}
        aria-label={table.name}
        aria-rowcount={rows.length + 1}
        className="relative min-h-0 flex-1 overflow-auto overscroll-contain pb-3 outline-none"
        onScroll={(e) => setTop(e.currentTarget.scrollTop)}
        onKeyDown={(e) => { if (e.key === "ArrowDown") { e.preventDefault(); step(1); } else if (e.key === "ArrowUp") { e.preventDefault(); step(-1); } else if (e.key === "Enter" && one && !s.shared) openPage(one); }}
        onClick={(e) => { const i = +((e.target as HTMLElement).closest<HTMLElement>("[data-i]")?.dataset.i ?? -1); if (i < 0) return; const again = last.current.i === i && e.timeStamp - last.current.t < 380; last.current = { i, t: e.timeStamp }; if (again && rows[i].p && !s.shared) openPage(rows[i].p!.u); else choose(i); }}
      >
        {all.length ? (
          <div style={{ minWidth: need }}>
            <div role="row" aria-rowindex={1} className="sticky top-0 z-10 grid h-9 items-center border-b border-line bg-win" style={{ gridTemplateColumns: grid }}>
              {cols.map((c) => { const on = (by?.k ?? table.most) === c.key, up = by?.up ?? !!table.up; return (
                <button key={c.key} type="button" role="columnheader" aria-sort={on ? (up ? "ascending" : "descending") : "none"} onClick={() => setBy(on ? { k: c.key, up: !up } : { k: c.key, up: !c.num })} className={cx("flex h-full min-w-0 items-center gap-1 px-2.5 font-medium hover:opacity-70", c.num && "justify-end")}><span className="truncate">{c.name}</span>{on && (up ? <ArrowUp className="size-3 shrink-0" /> : <ArrowDown className="size-3 shrink-0" />)}</button>); })}
            </div>
            <div className="relative" style={{ height: rows.length * HIGH }}>{rows.slice(from, to).map((r, k) => <Line key={r.id} r={r} i={from + k} cols={cols} grid={grid} on={mark ? r.id === mark : !!one && r.p?.u === one && cols[0].key === "page" && !r.to} />)}</div>
            {!rows.length && <p className="m-0 py-16 text-center text-[14px]">Nothing matches that.</p>}
          </div>
        ) : <div className="grid h-full place-content-center"><Empty what={table.empty} /></div>}
      </div>
    </div>
  );
}

const Chip = ({ on, n, onClick, children }: { on: boolean; n: number; onClick: () => void; children: string }) => (
  <button type="button" aria-pressed={on} onClick={onClick} className={cx("flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-[12.5px] font-medium transition-colors", on ? "bg-solid text-solid-fg" : "bg-hover hover:bg-on")}>{children}<span className="tabular-nums opacity-75">{num(n)}</span></button>
);
