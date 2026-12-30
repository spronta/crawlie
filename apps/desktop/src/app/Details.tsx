import { useState, type ReactNode } from "react";
import { ArrowUpRight, Check, ChevronLeft, ChevronRight, Copy, X } from "lucide-react";
import { openExternal } from "@platform/api";
import type { IssueDelta } from "../lib/types";
import { linksTo, num, plain, plural, route, secs, size, type SitePage, type Todo } from "../lib/site";
import { PLAIN } from "../lib/plain";
import { src, usePicture } from "../lib/pictures";
import { promptFor, promptForPage } from "../lib/prompt";
import { clear, closePage, light, openPage, openTodo, pick, set, use } from "../lib/store";
import { Btn, cx, Dot, IconBtn } from "./ui";
import { colourOf, Rings } from "./Sidebar";
import { PointAt } from "./PageView";

const Sect = ({ children, className }: { children: ReactNode; className?: string }) => <div className={cx("border-t border-line px-4 py-3.5", className)}>{children}</div>;
const Fact = ({ k, children }: { k: string; children: ReactNode }) => (
  <div className="flex min-h-7 items-center justify-between gap-3"><span className="shrink-0">{k}</span><span className="min-w-0 truncate text-right font-medium tabular-nums">{children}</span></div>
);
function Head({ title, sub, act, back }: { title: string; sub?: ReactNode; act?: ReactNode; back?: () => void }) {
  return (
    <div className="flex items-start gap-1.5 px-4 pb-3.5 pt-3.5">
      {back && <IconBtn tip="Back to the problem" className="-ml-2 -mt-1 !size-7" onClick={back}><ChevronLeft /></IconBtn>}
      <div className="min-w-0 flex-1"><h2 className="m-0 line-clamp-3 text-[15px] font-semibold leading-snug">{title}</h2>{sub && <div className="mt-0.5 leading-snug">{sub}</div>}</div>
      {act}
      <IconBtn tip="Close" className="-mr-2 -mt-1 !size-7" onClick={() => (back ? back() : clear())}><X /></IconBtn>
    </div>
  );
}

export function CopyBtn({ text, children, className, kind = "solid", size: sz }: { text: () => string; children: string; className?: string; kind?: "solid" | "soft"; size?: "sm" | "md" }) {
  const [done, setDone] = useState(false);
  return (
    <Btn kind={kind} size={sz} className={className} onClick={() => { void navigator.clipboard.writeText(text()).then(() => { setDone(true); setTimeout(() => setDone(false), 1800); }); }}>
      {done ? <Check /> : <Copy />}<span aria-live="polite">{done ? "Copied" : children}</span>
    </Btn>
  );
}

function TodoCard({ t }: { t: Todo }) {
  const site = use((s) => s.site!), [all, setAll] = useState(false);
  const rows = t.pages.map((u) => ({ p: site.by.get(u)!, d: [...new Set(t.items.filter((i) => site.by.get(i.url)?.u === u && i.detail).map((i) => i.detail!))] }));
  const shown = all ? rows : rows.slice(0, 40);
  return (
    <>
      <div className="relative px-4 pb-4 pt-4">
        <IconBtn tip="Close" className="absolute right-2.5 top-2.5" onClick={clear}><X /></IconBtn>
        {!t.whole && <div className="text-[64px] font-semibold leading-[.86] tracking-[-.055em] tabular-nums">{num(Math.max(1, t.pages.length))}</div>}
        <h2 className={cx("m-0 text-[20px] font-semibold leading-tight tracking-tight", t.whole ? "pr-8" : "mt-3")}>{t.title}</h2>
        {t.whole && <div className="mt-1">The whole site</div>}
      </div>
      <Sect className="text flex flex-col gap-3 leading-relaxed">
        {t.why && <p className="m-0">{t.why}</p>}
        {t.fix && <p className="m-0"><b className="font-semibold">How to fix it.</b> {t.fix}</p>}
        <CopyBtn className="w-full" text={() => promptFor(site, [t])}>Copy prompt for Claude</CopyBtn>
      </Sect>
      {t.whole && t.items.some((i) => i.detail) && <Sect className="text space-y-1 leading-snug">{t.items.filter((i) => i.detail).map((i, k) => <div key={k} className="break-words">{plain(i.detail!)}</div>)}</Sect>}
      {rows.length > 0 && (
        <Sect className="!px-2 !py-2">
          {shown.map(({ p, d }) => (
            <button key={p.u} type="button" onClick={() => pick(p.u)} onDoubleClick={() => openPage(p.u)} className="block w-full rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-hover active:bg-on">
              <span className="block truncate font-medium">{p.name}</span>
              {d.slice(0, 3).map((x) => <span key={x} className="block truncate text-[12px] leading-snug text-dim">{plain(x)}</span>)}
              {d.length > 3 && <span className="block text-[12px] text-dim">and {d.length - 3} more</span>}
            </button>
          ))}
          {rows.length > shown.length && <Btn size="sm" className="ml-0.5 mt-1" onClick={() => setAll(true)}>Show {rows.length - shown.length} more</Btn>}
        </Sect>
      )}
    </>
  );
}

/** How the page looks as a Google result, cut where Google cuts it. */
function Google({ p }: { p: SitePage }) {
  const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n).replace(/\s+\S*$/, "") + " …" : s), site = use((s) => s.site!.host);
  const d = p.full?.metaDescription ?? "";
  return (
    <div className="text rounded-xl bg-white p-3 font-[arial,sans-serif] leading-snug text-[#202124] shadow-[0_0_0_1px_var(--line)]">
      <div className="truncate text-[11px] text-[#4d5156]">{site}{p.path.replace(/\/$/, "").split("/").filter(Boolean).map((x) => ` › ${x}`).join("")}</div>
      <div className="mt-0.5 text-[16px] leading-tight text-[#1a0dab]">{p.title ? cut(p.title, 60) : "No title"}</div>
      <div className="mt-1 text-[12px] text-[#4d5156]">{d ? cut(d, 156) : "No description, so Google will pick its own words from the page."}</div>
    </div>
  );
}

/** The page's own picture, fading into the panel, with its name over it. */
function Hero({ p, back }: { p: SitePage; back?: () => void }) {
  const pic = usePicture(p.u, "desktop"), open = use((s) => !!s.page), shared = use((s) => s.shared);
  const link = <button type="button" className="group flex max-w-full items-center gap-1 rounded underline-offset-2 hover:underline" onClick={() => void openExternal(p.u)}><span className="truncate">{p.path}</span><ArrowUpRight className="size-3.5 shrink-0" /></button>;
  if (open || !pic) return <Head title={p.name} sub={link} back={back} />;
  return (
    <div className="relative">
      <div className="h-[186px] overflow-hidden [mask-image:linear-gradient(#000_42%,transparent)]"><img key={pic.key} src={src(pic, "l")} alt="" className="fade w-full" /></div>
      <div className="absolute inset-x-3 top-3 flex justify-between">{back ? <Round tip="Back to the problem" onClick={back}><ChevronLeft /></Round> : <span />}<Round tip="Close" onClick={() => (back ? back() : clear())}><X /></Round></div>
      <div className="relative -mt-12 flex items-end gap-3 px-4 pb-3.5">
        <div className="min-w-0 flex-1"><h2 className="m-0 line-clamp-2 text-[20px] font-semibold leading-tight tracking-tight">{p.name}</h2><div className="mt-0.5">{link}</div></div>
        {!shared && p.status === 200 && <Btn kind="solid" onClick={() => openPage(p.u)}>Open</Btn>}
      </div>
    </div>
  );
}
const Round = ({ tip, onClick, children }: { tip: string; onClick: () => void; children: ReactNode }) => <button type="button" aria-label={tip} onClick={onClick} className="grid size-7 place-items-center rounded-full bg-black/55 text-white backdrop-blur-md transition-colors hover:bg-black/75 [&>svg]:size-4">{children}</button>;

/** The shortest way here from the home page, as steps you can press. */
function Way({ p }: { p: SitePage }) {
  const site = use((s) => s.site!), way = route(site, p.u);
  if (p.clicks === 0) return null;
  if (p.clicks === null) return <Sect><span className="text-bad">{p.from ? "You can’t get here by clicking from the home page." : "No link on the site leads here."}</span></Sect>;
  return (
    <Sect>
      <div className="font-medium">{p.clicks === 1 ? "1 click" : `${p.clicks} clicks`} from the home page</div>
      <div className="mt-1 flex flex-wrap items-center gap-x-1 gap-y-0.5">{way.map((u, i) => <span key={u} className="flex min-w-0 items-center gap-1">{i > 0 && <ChevronRight className="size-3 shrink-0" />}{u === p.u ? <span className="truncate">{p.name}</span> : <button type="button" onClick={() => pick(u)} className="truncate rounded underline-offset-2 hover:underline">{site.by.get(u)!.name}</button>}</span>)}</div>
    </Sect>
  );
}

/** One problem on a page. Opens to say how to fix it, with a prompt to hand over. */
function Problem({ p, r }: { p: SitePage; r: string }) {
  const site = use((s) => s.site!), open = use((s) => !!s.page), now = use((s) => s.todo === r), [on, setOn] = useState(now);
  const l = p.issues.filter((i) => i.rule === r), t = site.todos.find((x) => x.rule === r);
  return (
    <div className={cx("rounded-[14px] transition-colors", on && "bg-hover")}>
      <button type="button" aria-expanded={on} onClick={() => { setOn(!on); if (open && !on) openTodo(r); }} className={cx("flex w-full items-start gap-2.5 rounded-[14px] px-2 py-1.5 text-left transition-colors", !on && "hover:bg-hover")}>
        <Dot sev={l[0].severity} className="mt-[6px] !size-1.5" />
        <span className="min-w-0 flex-1"><span className={cx("block leading-snug", on && "font-semibold")}>{t?.title ?? PLAIN[r] ?? l[0].title}</span>{l[0].detail && <span className={cx("block text-[12px] leading-snug text-dim", !on && "truncate")}>{plain(l[0].detail)}{l.length > 1 && !on ? `, and ${l.length - 1} more` : ""}</span>}{on && l.slice(1, 8).map((i, k) => <span key={k} className="block break-words text-[12px] leading-snug text-dim">{plain(i.detail ?? "")}</span>)}</span>
        <ChevronRight className={cx("mt-[3px] size-3.5 shrink-0 transition-transform duration-200", on && "rotate-90")} />
      </button>
      {on && t && (
        <div className="text rise px-2 pb-2.5 pl-6">
          {t.fix && <p className="m-0 leading-relaxed"><b className="font-semibold">How to fix it.</b> {t.fix}</p>}
          <div className="-ml-1 mt-2.5 flex flex-wrap gap-1.5">
            <CopyBtn kind="solid" size="sm" text={() => promptFor(site, [t], [p.u])}>Copy prompt</CopyBtn>
            {t.pages.length > 1 && <Btn kind="soft" size="sm" onClick={() => { openTodo(r); if (!open) set({ sel: [] }); }}>{`See all ${num(t.pages.length)}`}</Btn>}
          </div>
        </div>
      )}
    </div>
  );
}

/** A part of the page's details that stays shut until you want it. */
function More({ name, n, children }: { name: string; n?: number; children: () => ReactNode }) {
  const [on, setOn] = useState(false);
  if (n === 0) return null;
  return (
    <section className="border-t border-line">
      <button type="button" aria-expanded={on} onClick={() => setOn(!on)} className="flex h-10 w-full items-center gap-2 px-4 text-left font-medium transition-colors hover:bg-hover"><span className="flex-1">{name}</span>{n !== undefined && <span className="tabular-nums">{num(n)}</span>}<ChevronRight className={cx("size-3.5 transition-transform duration-200", on && "rotate-90")} /></button>
      {on && <div className="text rise px-4 pb-3">{children()}</div>}
    </section>
  );
}
const short = (u: string, host: string) => { try { const x = new URL(u); return x.host.replace(/^www\./, "") === host ? x.pathname + x.search : x.host.replace(/^www\./, "") + x.pathname.replace(/\/$/, ""); } catch { return u; } };
const Two = ({ a, b, onClick }: { a: string; b?: string; onClick?: () => void }) => <button type="button" disabled={!onClick} onClick={onClick} className="-mx-2 block w-[calc(100%+16px)] rounded-lg px-2 py-1 text-left enabled:hover:bg-hover"><span className="block truncate leading-snug">{a}</span>{b && <span className="block truncate text-[12px] leading-snug text-dim">{b}</span>}</button>;
const Rest = ({ n }: { n: number }) => (n > 0 ? <div className="pt-1 text-[12px] text-dim">and {num(n)} more. The full list is in the tables.</div> : null);

/** Everything else Crawlie read about the page. */
function Deep({ p }: { p: SitePage }) {
  const site = use((s) => s.site!), f = p.full!, says = (to: SitePage) => { const same = new Set([to.u, to.full?.url ?? "", to.u.replace(/\/$/, ""), to.u.replace(/\/?$/, "/")]); return (q: SitePage) => q.full?.linkMeta?.find((m) => same.has(m.url.split("#")[0]))?.anchor; };
  const out = f.linkMeta?.length ? f.linkMeta : [...f.internalLinks, ...f.externalLinks].map((url) => ({ url, anchor: "", region: "" }));
  const facts = f.schemaValidations ?? [], own = f.extractions?.filter((e) => e.values.length) ?? [], v = f.webVitals, h = f.secHeaders;
  return (
    <>
      <More name="Pages that link here" n={p.from}>{() => { const l = linksTo(site, p.u), say = says(p); return <>{l.slice(0, 40).map((u) => { const q = site.by.get(u)!; return <Two key={u} a={q.name} b={say(q) ? `“${say(q)}”` : q.path} onClick={() => pick(u)} />; })}<Rest n={l.length - 40} /></>; }}</More>
      <More name="Links on this page" n={out.length}>{() => <>{out.slice(0, 60).map((m, i) => { const to = site.by.get(m.url) ?? site.by.get(m.url.replace(/\/?$/, "/")); return <Two key={i} a={m.anchor || "No text"} b={short(m.url, site.host)} onClick={to ? () => pick(to.u) : () => void openExternal(m.url)} />; })}<Rest n={out.length - 60} /></>}</More>
      <More name="Headings" n={f.headingOutline?.length ?? 0}>{() => f.headingOutline!.slice(0, 80).map(([l, x], i) => <div key={i} className="flex gap-2 py-0.5 leading-snug" style={{ paddingLeft: (l - 1) * 10 }}><span className="shrink-0 text-dim">H{l}</span><span className="line-clamp-2">{x}</span></div>)}</More>
      <More name="Pictures" n={f.imageUrls?.length ?? 0}>{() => <>{f.imageUrls!.slice(0, 40).map((u) => <Two key={u} a={short(u, site.host).split("/").pop() || u} b={short(u, site.host)} onClick={() => void openExternal(u)} />)}<Rest n={f.imageUrls!.length - 40} /></>}</More>
      <More name="Structured data" n={facts.length}>{() => facts.map((x, i) => <div key={i} className="py-1 leading-snug"><div className="font-medium">{x.typeName}</div>{x.missingRequired.length > 0 && <div className="text-bad">Missing {x.missingRequired.join(", ")}</div>}{x.missingRecommended.length > 0 && <div className="text-dim">Could add {x.missingRecommended.join(", ")}</div>}{!x.missingRequired.length && !x.missingRecommended.length && <div className="text-dim">Complete</div>}</div>)}</More>
      <More name="Your own columns" n={own.length}>{() => own.map((e) => <div key={e.name} className="py-1 leading-snug"><div className="font-medium">{e.name}</div>{e.values.slice(0, 8).map((x, i) => <div key={i} className="break-words text-dim">{x}</div>)}</div>)}</More>
      <More name="Technical">{() => (
        <>
          <Fact k="Answer">{f.status}</Fact><Fact k="Type">{f.contentType ?? "None"}</Fact><Fact k="Canonical">{f.canonical ? short(f.canonical, site.host) : "None"}</Fact><Fact k="Robots tag">{f.metaRobots ?? "None"}</Fact>{f.xRobotsTag && <Fact k="X-Robots-Tag">{f.xRobotsTag}</Fact>}<Fact k="Language">{f.lang ?? "None"}</Fact>
          {f.hreflang.length > 0 && <Fact k="hreflang">{f.hreflang.map((x) => x.lang).join(", ")}</Fact>}<Fact k="Server">{f.server ?? "Doesn’t say"}</Fact><Fact k="Shrunk with">{f.contentEncoding ?? "Nothing"}</Fact><Fact k="Cache">{f.cacheControl ?? "Not set"}</Fact>
          {v && <><Fact k="Main content (LCP)">{secs(v.lcpMs)}</Fact><Fact k="Jumps (CLS)">{v.cls.toFixed(2)}</Fact><Fact k="First paint (FCP)">{secs(v.fcpMs)}</Fact></>}
          {f.readability != null && <Fact k="Reading ease">{Math.round(f.readability)}</Fact>}{h && <Fact k="Safety headers">{[f.hsts && "HSTS", h.csp && "CSP", h.xFrameOptions && "Framing", h.xContentTypeOptions && "Sniffing", h.referrerPolicy && "Referrer"].filter(Boolean).join(", ") || "None"}</Fact>}
          {f.redirectChain.map((r, i) => <Fact key={i} k={String(r.status)}>{short(r.from, site.host)} to {short(r.to, site.host)}</Fact>)}
        </>
      )}</More>
    </>
  );
}

function PageCard({ p }: { p: SitePage }) {
  const site = use((s) => s.site!), open = use((s) => !!s.page), todo = use((s) => s.todo), f = p.full;
  const rules = [...new Set(p.issues.map((i) => i.rule))];
  return (
    <>
      <Hero p={p} back={todo ? () => (open ? closePage() : set({ sel: [] })) : undefined} />
      {f && <Sect><Google p={p} /></Sect>}
      {open && <PointAt />}
      {f && (
        <Sect className="!px-2 !py-2">
          {rules.length ? rules.map((r) => <Problem key={p.u + r} p={p} r={r} /> ) : <p className="m-0 px-2 py-1.5">Nothing to fix here.</p>}
          {rules.length > 1 && <div className="px-2 pb-1 pt-2"><CopyBtn className="w-full" text={() => promptForPage(site, p)}>{`Copy prompt to fix all ${rules.length}`}</CopyBtn></div>}
        </Sect>
      )}
      {f && (
        <Sect>
          <Fact k="Pages that link here">
            {p.from ? <button type="button" className="rounded underline underline-offset-2 hover:opacity-70" onClick={() => light(`Links to ${p.name}`, [...linksTo(site, p.u), p.u], { show: "links", sel: [p.u] })}>{num(p.from)}</button> : <span className="text-bad">None</span>}
          </Fact>
          <Fact k="Links to other pages">{num(f.internalLinks.length)}</Fact>
          <Fact k="Words">{num(f.wordCount)}</Fact>
          <Fact k="Server answered in">{secs(f.responseTimeMs)}</Fact>
          <Fact k="Page code">{size(f.sizeBytes)}</Fact>
          <Fact k="Can show in Google">{f.indexable ? "Yes" : <span className="text-warn">No{f.indexability ? `, ${f.indexability}` : ""}</span>}</Fact>
          <Fact k="AI search score">{f.geo.score}</Fact>
          {f.schemaTypes.length > 0 && <Fact k="Facts it gives">{[...new Set(f.schemaTypes)].slice(0, 4).join(", ")}</Fact>}
          {f.redirectChain.length > 0 && <Fact k="Hops to get here">{f.redirectChain.length}</Fact>}
        </Sect>
      )}
      {f && <Way p={p} />}
      {f && <Deep p={p} />}
      {!f && <Sect>{p.title ?? "Still being checked."}</Sect>}
    </>
  );
}

const ABOUT: { key: "healthScore" | "geoScore" | "a11yScore" | "agentScore"; name: string; say: string; cats: string[] | null }[] = [
  { key: "healthScore", name: "Health", say: "How well search engines and people can get around.", cats: null },
  { key: "geoScore", name: "AI search", say: "How easy your pages are for AI to understand and quote.", cats: ["geo", "structured-data"] },
  { key: "a11yScore", name: "Access", say: "How well the site works for everyone, including with a screen reader.", cats: ["accessibility"] },
  { key: "agentScore", name: "Agents", say: "Whether AI assistants are let in, and know what you offer.", cats: ["agent"] },
];
function ScoresCard() {
  const site = use((s) => s.site!), r = site.result!, sum = r.summary;
  return (
    <>
      <Head title="Scores" sub="Out of 100" />
      {ABOUT.filter((a) => sum[a.key] != null).map((a) => {
        const l = site.todos.filter((t) => (a.cats ? a.cats.includes(t.items[0].category) : !["geo", "agent", "accessibility"].includes(t.items[0].category))).sort((x, y) => y.impact - x.impact).slice(0, 3);
        return (
          <Sect key={a.key}>
            <div className="flex items-center gap-3"><span className="relative grid place-items-center"><Rings scores={[[sum[a.key]!, colourOf(a.key)]]} size={54} width={6} /><b className="absolute text-[17px] font-semibold tracking-tight tabular-nums">{sum[a.key]}</b></span><div className="flex-1"><div className="font-semibold">{a.name}</div><div className="leading-snug">{a.say}</div></div></div>
            {l.length > 0 && <div className="-mx-2 mt-2">{l.map((t) => <button key={t.rule} type="button" onClick={() => openTodo(t.rule)} className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-hover"><Dot sev={t.sev} className="!size-1.5" /><span className="truncate">{t.title}</span></button>)}</div>}
          </Sect>
        );
      })}
      <Sect>
        <Fact k="Pages">{num(site.pages.length)}</Fact>
        <Fact k="Can show in Google">{num(sum.indexablePages)}</Fact>
        <Fact k="Server usually answers in">{secs(sum.avgResponseMs)}</Fact>
        <Fact k="Sitemap">{(r.sitemapFound ?? r.sitemapUrls > 0) ? `${plural(r.sitemapUrls, "page")}` : "None"}</Fact>
        {site.pages.some((p) => p.status !== 200) && <Fact k="Broken pages"><button type="button" className="rounded text-bad underline underline-offset-2" onClick={() => light("Broken pages", site.pages.filter((p) => p.status !== 200).map((p) => p.u))}>{site.pages.filter((p) => p.status !== 200).length}</button></Fact>}
      </Sect>
    </>
  );
}

function ChangesCard() {
  const d = use((s) => s.diff)!, site = use((s) => s.site!), day = new Date(d.oldCreatedAt).toLocaleDateString("en-GB", { day: "numeric", month: "long" });
  const Delta = ({ k, a, b }: { k: string; a: number; b: number }) => <Fact k={k}>{a === b ? b : <>{a} to {b} <span className={b > a ? "text-good" : "text-bad"}>{b > a ? "+" : "−"}{Math.abs(b - a)}</span></>}</Fact>;
  const list = (l: IssueDelta[], sev?: "good") => l.map((i) => {
    const t = site.todos.find((x) => x.rule === i.rule);
    return <button key={i.rule} type="button" disabled={!t} onClick={() => openTodo(i.rule)} className="flex w-full items-start gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors enabled:hover:bg-hover"><Dot sev={sev ?? i.severity} className="mt-[6px] !size-1.5" /><span className="min-w-0 flex-1 leading-snug">{PLAIN[i.rule] ?? i.title}</span><span className="tabular-nums">{i.count}</span></button>;
  });
  return (
    <>
      <Head title="Since last time" sub={`Compared with ${day}`} />
      <Sect><Delta k="Health" a={d.healthBefore} b={d.healthAfter} /><Delta k="AI search" a={d.geoBefore} b={d.geoAfter} /><Delta k="Access" a={d.a11yBefore} b={d.a11yAfter} /><Delta k="Pages" a={d.pagesBefore} b={d.pagesAfter} /></Sect>
      {d.resolvedIssues.length > 0 && <Sect className="!px-2 !pb-2"><div className="px-2 pb-1 font-semibold">Fixed</div>{list(d.resolvedIssues, "good")}</Sect>}
      {d.newIssues.length > 0 && <Sect className="!px-2 !pb-2"><div className="px-2 pb-1 font-semibold">New</div>{list(d.newIssues)}</Sect>}
      {d.pagesAdded.length > 0 && <Sect><button type="button" className="w-full rounded text-left font-medium hover:underline" onClick={() => light("New pages", d.pagesAdded.map((u) => site.by.get(u)?.u).filter((u): u is string => !!u))}>{plural(d.pagesAdded.length, "new page")}</button></Sect>}
      {d.pagesRemoved.length > 0 && <Sect className="text"><div className="pb-1 font-medium">{plural(d.pagesRemoved.length, "page")} gone</div>{d.pagesRemoved.slice(0, 12).map((u) => <div key={u} className="truncate text-[12px]">{u.replace(/^https?:\/\/[^/]+/, "") || "/"}</div>)}</Sect>}
    </>
  );
}

function ManyCard({ sel }: { sel: string[] }) {
  const site = use((s) => s.site!), n = new Map<string, number>();
  for (const u of sel) for (const r of new Set(site.by.get(u)?.issues.map((i) => i.rule))) n.set(r, (n.get(r) ?? 0) + 1);
  const l = site.todos.filter((t) => n.has(t.rule)).sort((a, b) => n.get(b.rule)! - n.get(a.rule)!).slice(0, 12);
  return (
    <>
      <Head title={plural(sel.length, "page")} sub="Problems they share" />
      <Sect className="!px-2 !py-2">{l.length ? l.map((t) => <button key={t.rule} type="button" onClick={() => openTodo(t.rule)} className="flex w-full items-start gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-hover"><Dot sev={t.sev} className="mt-[6px] !size-1.5" /><span className="flex-1 leading-snug">{t.title}</span><span className="tabular-nums">{n.get(t.rule)}</span></button>) : <p className="m-0 px-2 py-1.5">Nothing to fix on these.</p>}</Sect>
      {l.length > 0 && <Sect><CopyBtn className="w-full" text={() => promptFor(site, l, sel)}>Copy prompt for Claude</CopyBtn></Sect>}
    </>
  );
}

export function Details() {
  const s = use((x) => x), site = s.site;
  if (!site) return null;
  const t = site.todos.find((x) => x.rule === s.todo), p = s.sel.length === 1 ? site.by.get(s.sel[0]) : null;
  const inside = p ? <PageCard p={p} /> : s.sel.length > 1 ? <ManyCard sel={s.sel} /> : t ? <TodoCard key={t.rule} t={t} /> : s.panel === "scores" && site.result ? <ScoresCard /> : s.panel === "changes" && s.diff ? <ChangesCard /> : null;
  if (!inside) return null;
  return <section aria-label="Details" key={p ? "page" : t?.rule ?? s.panel ?? "many"} className="glass slide right-2.5 top-[66px] z-20 flex max-h-[calc(100%-76px)] w-[316px] flex-col overflow-hidden rounded-[26px]"><div className="min-h-0 overflow-y-auto overscroll-contain">{inside}</div></section>;
}
