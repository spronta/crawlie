import { useEffect, useState } from "react";
import { Dialog } from "radix-ui";
import { Check, Copy, Plus, X } from "lucide-react";
import { agentSetup, connectAgent, type Agent } from "@platform/api";
import { MARKS } from "../lib/marks";

import { refreshAgents, set, use } from "../lib/store";
import { Btn, cx, IconBtn, Mark } from "./ui";

export const Logo = ({ id, className }: { id: string; className?: string }) => { const m = MARKS[id]; return m ? <svg viewBox="0 0 24 24" fill={m.hue ?? "currentColor"} aria-hidden className={className}><path d={m.d} /></svg> : null; };

/** Crawlie on one side, the agents on the other, and a line that lights up while it's joining them. */
function Wire({ list, busy, on }: { list: Agent[]; busy: boolean; on: boolean }) {
  const show = list.slice(0, 4);
  return (
    <div aria-hidden className="flex items-center justify-center pb-5 pt-1">
      <span className="grid size-[52px] place-items-center rounded-[16px] bg-solid text-solid-fg shadow-[0_10px_30px_-10px_rgba(0,0,0,.5)]"><Mark className="h-6 w-auto" /></span>
      <span className={cx("wire", busy && "busy", on && "on")} />
      <span className="flex">
        {show.map((a, i) => <span key={a.id} className="relative grid size-[52px] place-items-center rounded-[16px] bg-[var(--raised)] shadow-[0_0_0_1px_var(--line),0_10px_30px_-12px_rgba(0,0,0,.45)]" style={{ marginLeft: i ? -9 : 0, zIndex: i }}><Logo id={a.id} className="size-6" /></span>)}
        {!show.length && <span className="grid size-[60px] place-items-center rounded-[18px] bg-hover"><Plus className="size-6" /></span>}
      </span>
    </div>
  );
}

function CopyLine({ children }: { children: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" onClick={() => { void navigator.clipboard.writeText(children).then(() => { setDone(true); setTimeout(() => setDone(false), 1600); }); }} className="flex w-full items-center gap-3 rounded-[14px] bg-hover px-3.5 py-2.5 text-left leading-snug transition-colors hover:bg-on [&>svg]:size-4 [&>svg]:shrink-0">
      <span className="min-w-0 flex-1">{children}</span>{done ? <Check /> : <Copy />}<span role="status" className="sr-only">{done ? "Copied" : ""}</span>
    </button>
  );
}

function Inside() {
  const list = use((s) => s.linked), site = use((s) => s.site), [busy, setBusy] = useState(""), [bad, setBad] = useState<{ id: string; say: string } | null>(null), [just, setJust] = useState(""), [setup, setSetup] = useState(false);
  const on = list.some((a) => a.state === "on"), host = site ? site.host : "";
  useEffect(() => { void refreshAgents(); }, []);
  const join = async (a: Agent, yes: boolean) => {
    setBusy(a.id); setBad(null); setJust("");
    try {
      // Long enough to see it happen, since most of these finish in an instant.
      await Promise.all([connectAgent(a.id, yes), new Promise((r) => setTimeout(r, yes ? 900 : 0))]);
      if (yes) setJust(a.id);
    } catch (e) { setBad({ id: a.id, say: String(e).replace(/^Error:\s*/, "") }); }
    await refreshAgents();
    setBusy("");
  };
  const copySetup = async () => { try { await navigator.clipboard.writeText(await agentSetup()); setSetup(true); setTimeout(() => setSetup(false), 2600); } catch (e) { setBad({ id: "any", say: String(e) }); } };
  return (
    <>
      <div className="px-8 text-center">
        <Wire list={list} busy={!!busy} on={on} />
        <Dialog.Title className="m-0 text-[24px] font-semibold tracking-[-.025em]">Connect your agent</Dialog.Title>
        <Dialog.Description className="m-0 mx-auto mt-2 max-w-[340px] text-[14px] leading-relaxed">It sees what Crawlie found, fixes it in your code, then checks its own work.</Dialog.Description>
      </div>
      <ul className="m-0 mt-5 list-none px-4 pb-2">
        {list.map((a) => (
          <li key={a.id} className="rounded-[18px] px-3 py-2">
            <div className="flex min-h-10 items-center gap-3">
              <Logo id={a.id} className="size-6 shrink-0" />
              <span className="min-w-0 flex-1"><span className="block text-[14px] font-medium leading-tight">{a.name}</span>{(just === a.id || a.state === "other") && <span className="rise mt-0.5 block text-[12.5px] leading-snug text-dim">{a.state === "other" ? "Set up for another copy of Crawlie." : a.next}</span>}</span>
              {a.state === "on" ? <Linked busy={busy === a.id} onOff={() => void join(a, false)} name={a.name} /> : <Btn kind="solid" className="w-[104px]" disabled={!!busy} onClick={() => void join(a, true)}>{busy === a.id ? "Connecting" : a.state === "other" ? "Use this one" : "Connect"}</Btn>}
            </div>
            {bad?.id === a.id && <p role="alert" className="m-0 pb-1 pl-9 pt-1 leading-snug text-bad">{bad.say}</p>}
          </li>
        ))}
        {!list.length && <li className="px-3 py-2 text-center leading-relaxed">Crawlie didn’t find one on this computer. It works with Claude Code, Codex, Cursor, VS Code and more.</li>}
        <li className="flex min-h-14 items-center gap-3 rounded-[18px] px-3 py-2">
          <Logo id="mcp" className="size-6 shrink-0" />
          <span className="min-w-0 flex-1"><span className="block text-[14px] font-medium leading-tight">Any other agent</span><span className="mt-0.5 block text-[12.5px] leading-snug text-dim">{setup ? "Now paste it into its MCP settings." : "Paste this into its MCP settings."}</span></span>
          <Btn kind="soft" className="w-[104px]" onClick={() => void copySetup()}>{setup ? "Copied" : "Copy setup"}</Btn>
        </li>
        {bad?.id === "any" && <li role="alert" className="px-3 pb-2 text-bad">{bad.say}</li>}
      </ul>
      {on && (
        <div className="rise border-t border-line px-6 pb-6 pt-4">
          <h3 className="m-0 pb-2.5 text-[14px] font-semibold">Now ask it</h3>
          <div className="grid gap-1.5">
            <CopyLine>{`What should I fix first on ${host || "my website"}? Use Crawlie.`}</CopyLine>
            {host ? <CopyLine>Fix the page I have open in Crawlie.</CopyLine> : null}
            <CopyLine>{`Check ${host || "my website"} again with Crawlie and tell me what changed.`}</CopyLine>
          </div>
        </div>
      )}
      {!on && <div className="h-3" />}
    </>
  );
}

function Linked({ onOff, busy, name }: { onOff: () => void; busy: boolean; name: string }) {
  return (
    <button type="button" aria-label={`Disconnect ${name}`} disabled={busy} onClick={onOff} className="group flex h-8 w-[112px] items-center justify-center gap-1.5 rounded-full font-medium transition-colors hover:bg-hover focus-visible:bg-hover">
      <span className="flex items-center gap-1.5 text-good group-hover:hidden group-focus-visible:hidden"><Check className="size-4" />Connected</span>
      <span className="hidden group-hover:block group-focus-visible:block">Disconnect</span>
    </button>
  );
}

export function Agents() {
  const open = use((s) => s.agents);
  return (
    <Dialog.Root open={open} onOpenChange={(agents) => set({ agents })}>
      <Dialog.Portal>
        <Dialog.Overlay className="fade fixed inset-0 z-[97] bg-black/45" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-[98] w-[460px] -translate-x-1/2 -translate-y-1/2 outline-none">
          <div className="glass rise !relative max-h-[88vh] overflow-y-auto rounded-[30px] pt-9 text-fg">
            <Dialog.Close asChild><IconBtn tip="Close" className="!absolute right-4 top-4"><X /></IconBtn></Dialog.Close>
            <Inside />
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** In the to-do list until an agent is connected. */
export function Invite() {
  const list = use((s) => s.linked), shared = use((s) => s.shared);
  if (shared || list.some((a) => a.state === "on")) return null;
  const marks = list.length ? list.slice(0, 3).map((a) => a.id) : ["claude-code", "codex", "cursor"];
  return (
    <button type="button" onClick={() => set({ agents: true })} className="mb-2 flex h-11 w-full items-center gap-2.5 rounded-[16px] px-3 text-left font-medium transition-colors hover:bg-hover">
      <span className="flex-1">Connect your agent</span>
      <span aria-hidden className="flex">{marks.map((id, i) => <span key={id} className="grid size-7 place-items-center rounded-[9px] bg-[var(--raised)] shadow-[0_0_0_1px_var(--line)]" style={{ marginLeft: i ? -5 : 0 }}><Logo id={id} className="size-3.5" /></span>)}</span>
    </button>
  );
}
