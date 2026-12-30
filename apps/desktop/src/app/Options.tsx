import { useState, type ReactNode } from "react";
import { Dialog } from "radix-ui";
import { Plus, X } from "lucide-react";
import { getCrawlDefaults, saveCrawlDefaults, type CrawlDefaults } from "../lib/crawl-defaults";
import type { CrawlConfig, Extractor, UrlFilter } from "../lib/types";
import { Btn, cx, IconBtn, Seg, Toggle } from "./ui";

export const box = "block w-full rounded-[12px] bg-hover px-3 outline-none placeholder:text-dim focus:bg-on";
export const area = box + " resize-none py-2 leading-relaxed";
export const Num = ({ label, note, v, min = 1, max = 1e6, unit, on }: { label: string; note?: string; v: number; min?: number; max?: number; unit?: string; on: (n: number) => void }) => (
  <label className="flex min-h-10 items-center justify-between gap-4 py-1">
    <span className="flex-1"><span className="block font-medium">{label}</span>{note && <span className="block leading-snug text-dim">{note}</span>}</span>
    <span className="flex items-center gap-2"><input type="number" min={min} max={max} defaultValue={v} onBlur={(e) => { const n = Math.min(max, Math.max(min, Math.round(+e.target.value) || min)); e.target.value = String(n); on(n); }} className="h-8 w-[84px] rounded-[10px] bg-hover px-2.5 text-right tabular-nums outline-none focus:bg-on" />{unit}</span>
  </label>
);

/** Lines of text to rules. A line between slashes is a pattern. */
const rules = (t: string): UrlFilter[] => t.split(/\n+/).map((s) => s.trim()).filter(Boolean).map((v) => (v.startsWith("/") && v.endsWith("/") && v.length > 2 && /[\\^$.*+?()[\]{}|]/.test(v) ? { value: v.slice(1, -1), regex: true } : { value: v, regex: false }));
const list = (t: string) => t.split(/\n+/).map((s) => s.trim()).filter(Boolean);

/** What's only about one site. Kept until Crawlie closes, never saved as a default. */
export interface ForSite { only: string; skip: string; hosts: string; js: string; pull: (Extractor & { by: "css" | "regex"; find: string })[] }
export const forSite: ForSite = { only: "", skip: "", hosts: "", js: "", pull: [] };
export function siteConfig(d: CrawlDefaults): Partial<CrawlConfig> {
  const extract = forSite.pull.filter((x) => x.name.trim() && x.find.trim()).map((x): Extractor => (x.by === "css" ? { name: x.name.trim(), css: x.find.trim(), ...(x.attr?.trim() ? { attr: x.attr.trim() } : {}) } : { name: x.name.trim(), regex: x.find.trim() }));
  return { include: list(forSite.only), excludePaths: rules(forSite.skip), excludeHosts: rules(forSite.hosts), extract, ...(d.render && forSite.js.trim() ? { renderJs: forSite.js.trim() } : {}) };
}

const WHO: [string, string][] = [
  ["Crawlie", "crawlie (+https://crawlie.dev)"],
  ["Googlebot on a phone", "Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)"],
  ["Googlebot on a computer", "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Googlebot/2.1; +http://www.google.com/bot.html) Chrome/141.0.0.0 Safari/537.36"],
  ["Bingbot", "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm) Chrome/141.0.0.0 Safari/537.36"],
  ["ChatGPT", "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot"],
  ["Claude", "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)"],
  ["An iPhone", "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1"],
];

const Part = ({ name, note, children }: { name: string; note?: string; children: ReactNode }) => <section className="border-t border-line px-6 py-4"><h3 className="m-0 text-[14px] font-semibold">{name}</h3>{note && <p className="m-0 leading-snug text-dim">{note}</p>}<div className="pt-1.5">{children}</div></section>;
const Field = ({ label, note, children }: { label: string; note?: string; children: ReactNode }) => <label className="block py-1.5"><span className="block font-medium">{label}</span>{note && <span className="block leading-snug text-dim">{note}</span>}<span className="mt-1.5 block">{children}</span></label>;

function Pull() {
  const [l, setL] = useState(forSite.pull), put = (n: ForSite["pull"]) => { forSite.pull = n; setL(n); }, edit = (i: number, x: Partial<ForSite["pull"][number]>) => put(l.map((o, k) => (k === i ? { ...o, ...x } : o)));
  return (
    <div className="grid gap-2">
      {l.map((x, i) => (
        <div key={i} className="grid gap-1.5 rounded-[16px] bg-hover p-2">
          <div className="flex items-center gap-1.5"><input value={x.name} onChange={(e) => edit(i, { name: e.target.value })} placeholder="Name, like Price" aria-label="Column name" className={box + " h-8"} /><Seg label="Find it by" className="shrink-0" value={x.by} onChange={(by) => edit(i, { by })} items={[["css", "Selector"], ["regex", "Pattern"]]} /><IconBtn tip="Remove" className="!size-8 shrink-0" onClick={() => put(l.filter((_, k) => k !== i))}><X /></IconBtn></div>
          <div className="flex gap-1.5"><input value={x.find} onChange={(e) => edit(i, { find: e.target.value })} spellCheck={false} placeholder={x.by === "css" ? ".price" : "SKU: (\\w+)"} aria-label="What to look for" className={box + " h-8 font-mono text-[12px]"} />{x.by === "css" && <input value={x.attr ?? ""} onChange={(e) => edit(i, { attr: e.target.value })} spellCheck={false} placeholder="Attribute, or leave for text" aria-label="Attribute" className={box + " h-8 !w-[180px] shrink-0 font-mono text-[12px]"} />}</div>
        </div>
      ))}
      <div><Btn kind="soft" onClick={() => put([...l, { name: "", by: "css", find: "" }])}><Plus />Add a column</Btn></div>
    </div>
  );
}

export function Options({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const [d, setD] = useState<CrawlDefaults>(getCrawlDefaults), [, redraw] = useState(0);
  const put = <K extends keyof CrawlDefaults>(k: K, v: CrawlDefaults[K]) => setD((o) => { const n = { ...o, [k]: v }; saveCrawlDefaults(n); return n; });
  const mine = (k: "only" | "skip" | "hosts" | "js", v: string) => { forSite[k] = v; redraw((n) => n + 1); }, who = WHO.find(([, v]) => v === d.userAgent)?.[0] ?? "Something else";
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fade fixed inset-0 z-[95] bg-black/45" />
        <Dialog.Content aria-describedby={undefined} className="fixed left-1/2 top-1/2 z-[96] w-[600px] -translate-x-1/2 -translate-y-1/2 outline-none">
          <div className="glass rise !relative flex max-h-[86vh] flex-col overflow-hidden rounded-[28px] text-fg">
            <div className="flex shrink-0 items-center justify-between px-6 pb-3 pt-5"><Dialog.Title className="m-0 text-[20px] font-semibold tracking-tight">Options</Dialog.Title><Dialog.Close asChild><IconBtn tip="Close" className="-mr-2"><X /></IconBtn></Dialog.Close></div>
            <div className="min-h-0 overflow-y-auto overscroll-contain">
              <Part name="What to read">
                <Num label="Most pages" v={d.maxPages} on={(v) => put("maxPages", v)} />
                <Num label="Most clicks from the home page" v={d.maxDepth} min={0} on={(v) => put("maxDepth", v)} />
                <Toggle label="Use the sitemap" note="Finds pages nothing links to." on={d.useSitemap} onChange={(v) => put("useSitemap", v)} />
                <Toggle label="Follow the site’s rules for robots" on={d.respectRobots} onChange={(v) => put("respectRobots", v)} />
                <Toggle label="Try links to other websites" on={d.checkExternal} onChange={(v) => put("checkExternal", v)} />
              </Part>
              <Part name="Only some of the site" note="One on each line. Put /slashes/ around a pattern.">
                <div className="grid grid-cols-2 gap-x-3">
                  <Field label="Only read addresses with"><textarea defaultValue={forSite.only} onChange={(e) => mine("only", e.target.value)} rows={2} spellCheck={false} placeholder="/blog" className={area} /></Field>
                  <Field label="Skip addresses with"><textarea defaultValue={forSite.skip} onChange={(e) => mine("skip", e.target.value)} rows={2} spellCheck={false} placeholder={"/tag\n/cart"} className={area} /></Field>
                </div>
                <Field label="Skip these websites"><textarea defaultValue={forSite.hosts} onChange={(e) => mine("hosts", e.target.value)} rows={1} spellCheck={false} placeholder="shop.example.com" className={area} /></Field>
              </Part>
              <Part name="How to read it">
                <Toggle label="Wait for scripts" note="For sites that build pages in the browser. Also measures how fast they show. Slower, and needs Chrome." on={d.render} onChange={(v) => put("render", v)} />
                {d.render && <><Num label="Extra wait on each page" v={d.renderWaitMs} min={0} max={30000} unit="ms" on={(v) => put("renderWaitMs", v)} /><Field label="Run this on every page" note="JavaScript. What it returns becomes a column."><textarea defaultValue={forSite.js} onChange={(e) => mine("js", e.target.value)} rows={2} spellCheck={false} placeholder="document.querySelectorAll('video').length" className={area + " font-mono text-[12px]"} /></Field></>}
                <Num label="Pages at once" note="Lower this if the site is slow." v={d.concurrency} max={64} on={(v) => put("concurrency", v)} />
                <Num label="Gap between pages" v={d.delayMs ?? 0} min={0} max={60000} unit="ms" on={(v) => put("delayMs", v)} />
                <Num label="Give up on a page after" v={d.timeoutSecs} max={300} unit="s" on={(v) => put("timeoutSecs", v)} />
                <Toggle label="Slow down when the site asks" on={d.autoThrottle ?? true} onChange={(v) => put("autoThrottle", v)} />
                <Field label="Visit as" note="See the site the way someone else does.">
                  <span className="flex flex-wrap gap-1.5">{WHO.map(([n, v]) => <button key={n} type="button" aria-pressed={who === n} onClick={() => put("userAgent", v)} className={cx("h-8 rounded-full px-3 text-[12.5px] font-medium transition-colors", who === n ? "bg-solid text-solid-fg" : "bg-hover hover:bg-on")}>{n}</button>)}</span>
                  <input value={d.userAgent} onChange={(e) => put("userAgent", e.target.value)} aria-label="User agent" spellCheck={false} className={box + " mt-2 h-8 font-mono text-[12px]"} />
                </Field>
              </Part>
              <Part name="Pull out your own columns" note="Crawlie looks for these on every page. They show up in a table."><Pull /></Part>
              <Part name="AI assistants">
                <Toggle label="Knock as each AI assistant" note="Asks for the home page the way ChatGPT, Claude and others do, to see if any get turned away." on={d.probeBots ?? false} onChange={(v) => put("probeBots", v)} />
              </Part>
            </div>
            <div className="flex shrink-0 justify-end border-t border-line px-6 py-3.5"><Dialog.Close asChild><Btn kind="solid" size="lg">Done</Btn></Dialog.Close></div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
