import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Globe, Plus, RefreshCw, Search, Settings as Gear, X } from "lucide-react";
import { ago, hostOf, num, plural, type Todo } from "../lib/site";
import { src, usePicture } from "../lib/pictures";
import { promptForAll } from "../lib/prompt";
import { TABLES } from "../lib/tables";
import { Invite } from "./Agents";
import { CopyBtn } from "./Details";
import { again, get, home, open, openPage, openTable, openTodo, pick, set, stopShots, takeMissing, use } from "../lib/store";
import { openExternal } from "@platform/api";
import { Btn, cx, Dot, IconBtn, Mark, Menu, Seg } from "./ui";

const RINGS = [["healthScore", "Health", "var(--r1)"], ["geoScore", "AI search", "var(--r2)"], ["a11yScore", "Access", "var(--r3)"], ["agentScore", "Agents", "var(--r4)"]] as const;
export const colourOf = (k: string) => RINGS.find((r) => r[0] === k)?.[2] ?? "var(--r1)";

/** Scores as rings inside each other, filling when they first appear. */
export function Rings({ scores, size = 100, width = 9, gap = 2.5 }: { scores: [number, string][]; size?: number; width?: number; gap?: number }) {
  const [on, setOn] = useState(false);
  useEffect(() => { const t = setTimeout(() => setOn(true), 60); return () => clearTimeout(t); }, []);
  return (
    <svg width={size} height={size} className="shrink-0 -rotate-90" fill="none" strokeWidth={width} strokeLinecap="round" aria-hidden>
      {scores.map(([n, colour], i) => {
        const r = (size - width) / 2 - i * (width + gap), c = 2 * Math.PI * r;
        return (
          <g key={i} stroke={colour}>
            <circle cx={size / 2} cy={size / 2} r={r} opacity={0.2} />
            <circle cx={size / 2} cy={size / 2} r={r} strokeDasharray={c} strokeDashoffset={on ? c * (1 - Math.max(0.01, n / 100)) : c} style={{ transition: `stroke-dashoffset 1.5s cubic-bezier(.2,.8,.2,1) ${i * 0.12}s` }} />
          </g>
        );
      })}
    </svg>
  );
}

function Scores() {
  const r = use((s) => s.site?.result?.summary), on = use((s) => s.panel === "scores");
  if (!r) return null;
  const all = RINGS.filter(([k]) => r[k] != null);
  return (
    <button
      type="button"
      aria-label={`What the scores mean. ${all.map(([k, n]) => `${n} ${r[k]}`).join(", ")}`}
      aria-pressed={on}
      onClick={() => set((s) => ({ panel: s.panel === "scores" ? null : "scores", sel: [], todo: null, lit: null, page: "" }))}
      className={cx("mx-2 flex items-center gap-5 rounded-[20px] px-3.5 py-3 text-left transition-colors", on ? "bg-on" : "hover:bg-hover")}
    >
      <Rings scores={all.map(([k, , c]) => [r[k]!, c])} />
      <span className="grid flex-1 gap-[3px]">
        {all.map(([k, name, c]) => <span key={k} className="flex items-baseline gap-2"><b className="w-8 text-[19px] font-semibold leading-tight tracking-tight tabular-nums" style={{ color: c }}>{r[k]}</b><span>{name}</span></span>)}
      </span>
    </button>
  );
}

const HEADS = { error: "Fix first", warning: "Worth doing", notice: "Small things" } as const;

/** Three of the pages with this problem, like cards held in a hand. */
function Fan({ pages }: { pages: string[] }) {
  return <span aria-hidden className="fan relative h-9 w-[52px] shrink-0">{pages.slice(0, 3).map((u, i, l) => <Card key={u} u={u} i={i - (l.length - 1) / 2} />)}</span>;
}
function Card({ u, i }: { u: string; i: number }) {
  const pic = usePicture(u, "desktop");
  return <span className="absolute left-1/2 top-1/2 block h-[24px] w-8 overflow-hidden rounded-[4px] bg-[var(--sheet)] shadow-[0_0_0_1px_var(--line),0_3px_8px_rgb(0_0_0/.35)]" style={{ ["--i" as string]: i }}>{pic && <img src={src(pic, "s")} alt="" loading="lazy" onError={(e) => { e.currentTarget.style.display = "none"; }} className="size-full object-cover object-top" />}</span>;
}

function Row({ t }: { t: Todo }) {
  const on = use((s) => s.todo === t.rule);
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={() => openTodo(on ? null : t.rule)}
      className={cx("group flex w-full items-center gap-3 rounded-[16px] py-2 pl-3 pr-2 text-left transition-colors", on ? "bg-on" : "hover:bg-hover active:bg-on")}
    >
      <Dot sev={t.sev} className="mt-[6px] self-start" />
      <span className="min-w-0 flex-1">
        <span className="block font-medium leading-snug">{t.title}</span>
        <span className="block truncate leading-snug text-dim">{t.note}</span>
      </span>
      {t.pages.length > 0 && <Fan pages={t.pages} />}
    </button>
  );
}

/** Every table, grouped by what it's about. */
function Tables() {
  const now = use((s) => s.table), groups = [...new Set(TABLES.map((t) => t.group))];
  return (
    <nav aria-label="Tables" className="rise px-2 pb-4">
      {groups.map((g) => (
        <section key={g} className="pt-3 first:pt-1">
          <h2 className="m-0 px-3 pb-1 text-[13px] font-semibold">{g}</h2>
          {TABLES.filter((t) => t.group === g).map((t) => (
            <button key={t.id} type="button" aria-current={now === t.id} onClick={() => openTable(t.id)} className={cx("block w-full rounded-[14px] px-3 py-1.5 text-left transition-colors", now === t.id ? "bg-on" : "hover:bg-hover active:bg-on")}>
              <span className="block font-medium leading-snug">{t.name}</span><span className="block truncate text-[12px] leading-snug text-dim">{t.note}</span>
            </button>
          ))}
        </section>
      ))}
    </nav>
  );
}

function Todos() {
  const site = use((s) => s.site!), todos = site.todos, diff = use((s) => s.diff), changes = use((s) => s.panel === "changes"), newer = use((s) => s.newer), [more, setMore] = useState(false);
  const fixed = diff?.resolvedIssues.length ?? 0, fresh = diff?.newIssues.length ?? 0;
  if (!todos.length) return <p className="m-0 px-5 py-8 text-center">Nothing to fix. Nice work.</p>;
  return (
    <div className="rise px-2 pb-4">
      <CopyBtn kind="soft" className="mx-1 mb-2 w-[calc(100%-8px)]" text={() => promptForAll(site)}>Copy a prompt to fix it all</CopyBtn>
      <Invite />
      {newer && <div role="status" className="rise mb-1 flex h-11 items-center gap-2 rounded-[16px] bg-hover pl-3 pr-1.5"><span className="flex-1 truncate font-medium">There’s a newer check</span><Btn kind="solid" size="sm" onClick={() => void open(newer)}>Show it</Btn></div>}
      {(fixed > 0 || fresh > 0) && (
        <button
          type="button"
          aria-pressed={changes}
          onClick={() => set((s) => ({ panel: s.panel === "changes" ? null : "changes", sel: [], todo: null, lit: null, page: "" }))}
          className={cx("mb-1 flex w-full items-center justify-between rounded-[16px] px-3 py-2 text-left transition-colors", changes ? "bg-on" : "hover:bg-hover")}
        >
          <span className="font-medium">Since last time</span>
          <span className="flex gap-2.5 tabular-nums">
            {fixed > 0 && <span className="text-good">{fixed} fixed</span>}
            {fresh > 0 && <span className="text-warn">{fresh} new</span>}
          </span>
        </button>
      )}
      {(["error", "warning", "notice"] as const).map((sev) => {
        const l = todos.filter((t) => t.sev === sev);
        if (!l.length) return null;
        const short = sev === "notice" && !more && l.length > 5;
        return (
          <section key={sev} className="pt-3 first:pt-1">
            <h2 className="m-0 px-3 pb-1 text-[13px] font-semibold">{HEADS[sev]}</h2>
            {(short ? l.slice(0, 4) : l).map((t) => <Row key={t.rule} t={t} />)}
            {short && <Btn size="sm" className="ml-[26px] mt-1 !bg-hover hover:!bg-on" onClick={() => setMore(true)}>Show {l.length - 4} more</Btn>}
          </section>
        );
      })}
    </div>
  );
}

function PageRow({ u, name }: { u: string; name: string }) {
  const on = use((s) => s.sel.includes(u)), p = use((s) => s.site!.by.get(u)!), pic = usePicture(u, "desktop"), ref = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (on && document.activeElement !== ref.current) ref.current?.scrollIntoView({ block: "nearest" }); }, [on]);
  return (
    <button
      ref={ref}
      type="button"
      aria-pressed={on}
      onClick={() => (get().page ? openPage(u) : pick(u))}
      onDoubleClick={() => openPage(u)}
      className={cx("flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-left transition-colors [content-visibility:auto]", on ? "bg-on" : "hover:bg-hover")}
    >
      <span className="h-[21px] w-7 shrink-0 overflow-hidden rounded-[4px] bg-on shadow-[0_0_0_1px_var(--line)]">
        {pic && <img src={src(pic, "s")} alt="" loading="lazy" className="size-full object-cover object-top" />}
      </span>
      <span className="min-w-0 flex-1 truncate">{name}</span>
      {p.issues[0] && p.issues[0].severity !== "notice" && <Dot sev={p.issues[0].severity} className="!size-1.5" />}
    </button>
  );
}

function PageTree() {
  const groups = use((s) => s.site!.groups), [q, setQ] = useState("");
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return t ? groups.map((g) => ({ ...g, pages: g.pages.filter((p) => `${p.name} ${p.path} ${p.title ?? ""}`.toLowerCase().includes(t)) })).filter((g) => g.pages.length) : groups;
  }, [groups, q]);
  return (
    <div className="px-2 pb-4">
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Find a page"
        aria-label="Find a page"
        className="mb-1 h-8 w-full rounded-lg bg-hover px-2.5 outline-none placeholder:text-dim focus:bg-on"
      />
      {shown.map((g) => (
        <section key={g.name} className="pt-3">
          <h2 className="m-0 flex justify-between px-2.5 pb-1 text-[13px] font-normal"><span>{g.name}</span><span className="tabular-nums text-dim">{g.pages.length}</span></h2>
          {g.pages.map((p) => <PageRow key={p.u} u={p.u} name={p.name} />)}
        </section>
      ))}
      {!shown.length && <p className="m-0 px-3 py-6 text-center">No page called “{q}”</p>}
    </div>
  );
}

/** Websites checked before, newest first, one line each. */
export function useSites() {
  const reports = use((s) => s.reports);
  return useMemo(() => {
    const m = new Map<string, (typeof reports)[number]>();
    for (const r of [...reports].sort((a, b) => b.createdAt - a.createdAt)) if (!m.has(hostOf(r.url))) m.set(hostOf(r.url), r);
    return [...m].map(([host, r]) => ({ host, r }));
  }, [reports]);
}

function Switcher() {
  const host = use((s) => s.site!.host), shared = use((s) => s.shared), sites = useSites();
  if (shared) return <span className="min-w-0 flex-1 truncate pl-2 text-[14px] font-semibold">{host}</span>;
  return (
    <Menu
      align="start"
      width={260}
      onPick={(v) => (v === "new" ? home() : void open(v))}
      items={[
        ...sites.filter((x) => x.host !== host).slice(0, 12).map(({ host: h, r }) => ({ v: r.id, name: h, note: `${plural(r.totalPages, "page")}, ${ago(r.createdAt)}`, icon: <Globe /> })),
        { v: "new", name: "Another website", icon: <Plus />, line: sites.length > 1 },
      ]}
      trigger={
        <button type="button" className="flex h-8 min-w-0 items-center gap-1 rounded-lg pl-2 pr-1.5 text-[14px] font-semibold transition-colors hover:bg-hover data-[state=open]:bg-on">
          <span className="truncate">{host}</span><ChevronDown className="size-3.5 shrink-0" />
        </button>
      }
    />
  );
}

function Foot() {
  const s = use((x) => x);
  if (s.shared) return (
    <button type="button" onClick={() => void openExternal("https://github.com/spronta/crawlie")} className="m-2 flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-hover">
      <Mark className="h-4 w-auto shrink-0" /><span className="font-medium">Made with Crawlie, free for any website</span>
    </button>
  );
  return (
    <div className="flex flex-col gap-1 p-2 pt-1">
      {s.shots && !s.busy && (
        <div className="fade flex h-9 items-center gap-2.5 pl-3 pr-1 tabular-nums">
          <i className="working size-2 rounded-full bg-fg" aria-hidden /><span className="flex-1">Taking pictures, {num(s.shots.done)} of {num(s.shots.total)}</span>
          <IconBtn tip="Stop taking pictures" side="top" className="!size-7" onClick={stopShots}><X /></IconBtn>
        </div>
      )}
      {s.noChrome && s.site && (
        <button type="button" onClick={() => void openExternal("https://www.google.com/chrome/")} className="rounded-xl px-3 py-2 text-left leading-snug transition-colors hover:bg-hover">
          <span className="block font-medium">No pictures yet</span><span className="text-dim">Crawlie takes them with Chrome. Get Chrome, then check again.</span>
        </button>
      )}
      {!s.shots && !s.busy && !s.noChrome && s.lacking > 0 && <Btn className="!justify-start !px-3" onClick={takeMissing}>Take {plural(s.lacking, "missing picture")}</Btn>}
      <div className="flex items-center gap-1">
        {s.site && !s.busy && (
          <button type="button" onClick={again} className="flex h-9 min-w-0 flex-1 items-center gap-2.5 rounded-xl px-3 text-left transition-colors hover:bg-hover active:bg-on">
            <RefreshCw className="size-[15px] shrink-0" /><span className="font-medium">Check again</span><span className="ml-auto truncate text-dim">{ago(s.site.at)}</span>
          </button>
        )}
        {(!s.site || s.busy) && <span className="flex-1" />}
        <IconBtn tip="Settings" side="top" onClick={() => set({ settings: true })}><Gear /></IconBtn>
      </div>
    </div>
  );
}

function Recents() {
  const sites = useSites();
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-2 pt-1">
      {sites.length > 0 && <h2 className="m-0 px-2.5 pb-1 text-[13px] font-normal">Your websites</h2>}
      {sites.map(({ host, r }) => (
        <button key={r.id} type="button" onClick={() => void open(r.id)} className="flex w-full items-center gap-3 rounded-[16px] px-2.5 py-2 text-left transition-colors hover:bg-hover active:bg-on">
          <Rings scores={[[r.healthScore, "var(--r1)"], [r.geoScore, "var(--r2)"], [r.a11yScore, "var(--r3)"]]} size={36} width={4} gap={1} />
          <span className="min-w-0 flex-1"><span className="block truncate font-medium leading-snug">{host}</span><span className="block truncate leading-snug text-dim">{plural(r.totalPages, "page")}, {ago(r.createdAt)}</span></span>
        </button>
      ))}
    </div>
  );
}

export function Sidebar() {
  const has = use((s) => !!s.site), side = use((s) => s.side), shared = use((s) => s.shared), sites = use((s) => s.reports.length), view = use((s) => s.view);
  // Nothing to put in it the first time, so leave the whole window to the start screen.
  if (!has && !sites) return (
    <>
      <span data-tauri-drag-region className="absolute top-0 z-20 flex h-14 items-center gap-2 text-[14px] font-semibold" style={{ left: "calc(var(--lights) + 10px)" }}><Mark className="pointer-events-none h-[15px] w-auto" />Crawlie</span>
      <div className="absolute bottom-3 left-3 z-20"><IconBtn tip="Settings" side="right" onClick={() => set({ settings: true })}><Gear /></IconBtn></div>
      <div className="absolute bottom-3 right-3 z-20 w-[230px]"><Invite /></div>
    </>
  );
  return (
    <aside className="glass dock bottom-2.5 left-2.5 top-2.5 z-20 flex w-[300px] flex-col overflow-hidden rounded-[26px]">
      <div data-tauri-drag-region className="flex h-[54px] shrink-0 items-center gap-1 pr-2.5" style={{ paddingLeft: "var(--lights)" }}>
        {has ? <Switcher /> : <span data-tauri-drag-region className="flex items-center gap-2 pl-2 text-[14px] font-semibold"><Mark className="pointer-events-none h-[15px] w-auto" />Crawlie</span>}
        <span data-tauri-drag-region className="h-full min-w-2 flex-1" />
        {has && <IconBtn tip="Find anything" onClick={() => set({ palette: true })}><Search /></IconBtn>}
      </div>
      {!has ? <Recents /> : (
        <>
          <Scores />
          <Seg label="Sidebar" className="mx-3 mb-2 mt-2 shrink-0" value={side} onChange={(v) => set({ side: v })} items={view === "list" ? [["tables", "Tables"], ["todo", "To do"]] : [["todo", "To do"], ["pages", "Pages"]]} />
          <div className="min-h-0 flex-1 overflow-y-auto [mask-image:linear-gradient(transparent,#000_10px,#000_calc(100%-26px),transparent)]"><div className="pt-1.5">{side === "todo" ? <Todos /> : side === "tables" ? <Tables /> : <PageTree />}</div></div>
        </>
      )}
      {(!shared || has) && <Foot />}
    </aside>
  );
}
