import { useState, type FormEvent } from "react";
import { ArrowRight, SlidersHorizontal } from "lucide-react";
import { DEFAULT_CONFIG, type CrawlConfig, type CrawlMode } from "../lib/types";
import { getCrawlDefaults } from "../lib/crawl-defaults";
import { start, use } from "../lib/store";
import { cx, IconBtn, Seg } from "./ui";
import { Options, siteConfig } from "./Options";
import { Wall } from "./Wall";

const fix = (u: string) => { const t = u.trim(); return !t ? "" : /^https?:\/\//i.test(t) ? t : "https://" + t; };
const ok = (u: string) => { try { const h = new URL(u).hostname; return h.includes(".") || h === "localhost"; } catch { return false; } };
export function Start({ leaving }: { leaving?: boolean }) {
  const error = use((s) => s.error), side = use((s) => s.reports.length > 0);
  const [mode, setMode] = useState<CrawlMode>("site"), [url, setUrl] = useState(""), [list, setList] = useState(""), [more, setMore] = useState(false), [bad, setBad] = useState("");
  const go = (e: FormEvent) => {
    e.preventDefault();
    const cfg = getCrawlDefaults(), base: CrawlConfig = { ...DEFAULT_CONFIG, ...cfg, ...siteConfig(cfg), mode };
    if (mode === "list") {
      const urls = list.split(/\n+/).map(fix).filter(ok);
      if (!urls.length) return setBad("Add at least one address, one on each line.");
      return void start({ ...base, urls, url: urls[0], maxDepth: 0 });
    }
    const u = fix(url);
    if (!ok(u)) return setBad(url.trim() ? "That doesn’t look like a website address." : "Type a website address first.");
    void start({ ...base, url: u, maxDepth: mode === "page" ? 0 : cfg.maxDepth });
  };
  const say = bad || error;
  return (
    <div className={cx("absolute inset-0", leaving && "leaving")}>
      <Wall beat={mode === "list" ? list : url} />
      <div aria-hidden className="front fog absolute inset-0" style={{ ["--mid" as string]: side ? "calc(50% + 155px)" : "50%" }} />
      <div data-tauri-drag-region className="absolute inset-x-0 top-0 h-14" />
      <form onSubmit={go} className="front absolute inset-0 grid place-content-center justify-items-center px-8" style={{ paddingLeft: side ? 342 : undefined }}>
      <h1 className="rise m-0 text-center text-[clamp(52px,6.4vw,92px)] font-semibold leading-[.98] tracking-[-.045em]">See your<br />whole website</h1>
      <p className="rise m-0 mt-5 text-center text-[20px] leading-snug tracking-[-.01em] [animation-delay:60ms]">Every page on one map, and what to fix on each.</p>
      <div className={cx("glass rise !relative mt-10 flex w-[580px] max-w-[calc(100vw-400px)] items-center gap-1 pl-7 pr-2.5 [animation-delay:120ms]", mode === "list" ? "rounded-[30px] py-2.5" : "h-[68px] rounded-full")}>
        {mode === "list" ? (
          <textarea autoFocus value={list} onChange={(e) => { setList(e.target.value); setBad(""); }} rows={5} aria-label="Page addresses, one on each line" placeholder={"example.com/pricing\nexample.com/about"} className="min-w-0 flex-1 resize-none bg-transparent py-2 text-[16px] leading-relaxed outline-none placeholder:text-dim" />
        ) : (
          <input autoFocus value={url} onChange={(e) => { setUrl(e.target.value); setBad(""); }} spellCheck={false} autoCapitalize="off" autoCorrect="off" aria-label="Website address" aria-invalid={!!bad} placeholder={mode === "page" ? "example.com/pricing" : "example.com"} className="relative h-full min-w-0 flex-1 bg-transparent text-[21px] tracking-[-.015em] outline-none placeholder:text-dim" />
        )}
        <IconBtn tip="Options" className={cx("!size-10", mode === "list" && "self-end")} onClick={() => setMore(true)}><SlidersHorizontal className="!size-[18px]" /></IconBtn>
        <button type="submit" aria-label="Check this website" className={cx("relative grid size-12 shrink-0 place-items-center rounded-full bg-solid text-solid-fg transition-[opacity,transform] hover:opacity-85 active:scale-95", mode === "list" && "self-end")}><ArrowRight className="size-5" /></button>
      </div>
      <div className="rise mt-4 [animation-delay:170ms]"><Seg label="What to check" className="!h-9 !bg-transparent [&_button]:!h-8 [&_button]:!px-4 [&_button]:!text-[13px]" value={mode} onChange={(m) => { setMode(m); setBad(""); }} items={[["site", "Whole site"], ["page", "One page"], ["list", "A list"]]} /></div>
      <p role="alert" className={cx("relative m-0 mt-2 h-5 text-center text-[14px]", say && "rise")}>{say}</p>
      </form>
      <Options open={more} onOpenChange={setMore} />
    </div>
  );
}
