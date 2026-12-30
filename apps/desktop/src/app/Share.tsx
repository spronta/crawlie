import { useState, type FormEvent, type ReactNode } from "react";
import { ArrowUpRight, Braces, Check, FileText, Link2, Map as MapIcon, Network, Table2 } from "lucide-react";
import { exportHtml, openExternal, revealFile, saveFile } from "@platform/api";
import { toCsv, toSitemap } from "../lib/site";
import { canLink, makeFile, makeLink } from "../lib/share";
import { use } from "../lib/store";
import { Btn, Pop } from "./ui";

const COPY = "https://app.spronta.com/";

function Row({ icon, name, note, onClick, end }: { icon: ReactNode; name: string; note: string; onClick: () => void; end?: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="flex w-full items-start gap-3 rounded-xl p-2.5 text-left transition-colors hover:bg-on [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0">
      {icon}
      <span className="flex-1"><span className="block font-medium">{name}</span><span className="block leading-snug text-dim">{note}</span></span>
      {end}
    </button>
  );
}

function LinkForm({ back }: { back: () => void }) {
  const site = use((s) => s.site!), [email, setEmail] = useState(() => localStorage.getItem("share-email") ?? ""), [news, setNews] = useState(false);
  const [state, setState] = useState<{ wait?: string; url?: string; oops?: string }>({}), [copied, setCopied] = useState(false);
  const go = async (e: FormEvent) => {
    e.preventDefault();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return setState({ oops: "Type your email address first." });
    setState({ wait: "Getting the map ready" });
    try {
      const url = await makeLink(site, { email: email.trim(), news }, (wait) => setState({ wait }));
      localStorage.setItem("share-email", email.trim());
      setState({ url });
    } catch (x) { setState({ oops: x instanceof Error ? x.message : "The link couldn’t be made. Try again." }); }
  };
  if (state.url) return (
    <div className="rise p-3">
      <div className="text-[15px] font-semibold">Your link is ready</div>
      <p className="m-0 mt-1 leading-snug">Anyone who has it can look around the map and the to-do list.</p>
      <div className="text mt-3 truncate rounded-xl bg-hover px-3 py-2.5">{state.url.replace(/^https?:\/\//, "")}</div>
      <div className="mt-3 flex gap-2">
        <Btn kind="solid" className="flex-1" onClick={() => void navigator.clipboard.writeText(state.url!).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1800); })}>{copied ? <><Check />Copied</> : "Copy link"}</Btn>
        <Btn kind="soft" onClick={() => void openExternal(state.url!)}>Open it</Btn>
      </div>
    </div>
  );
  return (
    <form onSubmit={go} className="rise p-3">
      <div className="text-[15px] font-semibold">Send a link</div>
      <p className="m-0 mt-1 leading-snug">The map and to-do list go online at a private address. Your email keeps it yours, so you can take it down later.</p>
      <input autoFocus type="email" value={email} onChange={(e) => { setEmail(e.target.value); setState({}); }} placeholder="you@example.com" aria-label="Your email" className="mt-3 h-10 w-full rounded-xl bg-hover px-3 outline-none placeholder:text-dim focus:bg-on" />
      <label className="mt-3 flex items-center gap-2.5"><input type="checkbox" checked={news} onChange={(e) => setNews(e.target.checked)} className="size-4 accent-[var(--pick)]" />Send me news from Spronta, who make Crawlie</label>
      {state.oops && <p role="alert" className="m-0 mt-3 text-bad">{state.oops}</p>}
      <div className="mt-4 flex gap-2"><Btn type="submit" kind="solid" className="flex-1" disabled={!!state.wait}>{state.wait ? <span className="working">{state.wait}</span> : "Make the link"}</Btn><Btn kind="soft" onClick={back}>Back</Btn></div>
    </form>
  );
}

export function Share() {
  const site = use((s) => s.site!), [open, setOpen] = useState(false), [link, setLink] = useState(false), [saved, setSaved] = useState<{ say: string; path?: string | null } | null>(null);
  const save = async (say: string, f: () => Promise<string | null>) => { setSaved({ say: "Saving" }); try { setSaved({ say, path: await f() }); } catch (e) { setSaved({ say: `That didn’t save. ${String(e)}` }); } };
  const day = new Date(site.at).toISOString().slice(0, 10);
  return (
    <Pop width={330} open={open} onOpenChange={(o) => { setOpen(o); if (!o) { setLink(false); setSaved(null); } }} trigger={<Btn kind="solid" size="lg" className="rise !h-11 shadow-[0_10px_30px_rgb(0_0_0/.35)] data-[state=open]:opacity-80">Share</Btn>}>
      {link ? <LinkForm back={() => setLink(false)} /> : (
        <>
          {canLink && <Row icon={<Link2 />} name="Send a link" note="For a client or your team. Nothing to install." onClick={() => setLink(true)} />}
          <Row icon={<MapIcon />} name="Save the map" note="One file that opens in any browser." onClick={() => void save("Saved to Downloads", async () => saveFile(`${site.host} map ${day}.html`, await makeFile(site)))} />
          <Row icon={<Table2 />} name="Save the to-do list" note="A spreadsheet of every problem and page." onClick={() => void save("Saved to Downloads", () => saveFile(`${site.host} to-do ${day}.csv`, toCsv(site)))} />
          <Row icon={<FileText />} name="Save a report" note="The full write-up, ready to print." onClick={() => void save("Saved to Downloads", () => exportHtml(site.result!))} />
          <Row icon={<Network />} name="Save a sitemap" note="Every page Google may show, ready to put on the site." onClick={() => void save("Saved to Downloads", () => saveFile(`${site.host} sitemap.xml`, toSitemap(site)))} />
          <Row icon={<Braces />} name="Save everything" note="All the data as JSON, for your own tools." onClick={() => void save("Saved to Downloads", () => saveFile(`${site.host} ${day}.json`, JSON.stringify(site.result, null, 1)))} />
          <div className="mx-2 my-1.5 h-px bg-line" />
          <Row icon={<ArrowUpRight />} name="Copy this site to Spronta" note="Get a version you can edit and publish yourself." onClick={() => void openExternal(COPY)} />
          {saved && <div role="status" className="rise mt-1 flex min-h-10 items-center justify-between gap-2 border-t border-line px-2.5 pt-1.5"><span className={saved.say === "Saving" ? "working" : ""}>{saved.say}</span>{saved.path && <Btn size="sm" kind="soft" onClick={() => void revealFile(saved.path!)}>Show it</Btn>}</div>}
        </>
      )}
    </Pop>
  );
}
