import { useEffect, useState } from "react";
import { Dialog } from "radix-ui";
import { X } from "lucide-react";
import { appVersion, getSettings, saveSettings, type Settings as Saved } from "@platform/api";
import { set, setTheme, use, type Theme } from "../lib/store";
import { look, useUpdate } from "../lib/update";
import { Btn, IconBtn, Seg, Toggle } from "./ui";
import { Options } from "./Options";
import { Update } from "./Update";

const Sect = ({ name, children }: { name: string; children: React.ReactNode }) => <section className="border-t border-line px-6 py-4"><h3 className="m-0 pb-1 text-[14px] font-semibold">{name}</h3>{children}</section>;

function Inside() {
  const theme = use((s) => s.theme), linked = use((s) => s.linked), on = linked.filter((a) => a.state === "on").map((a) => a.name), u = useUpdate(), [app, setApp] = useState<Saved | null>(null), [v, setV] = useState(""), [more, setMore] = useState(false);
  useEffect(() => { void getSettings().then(setApp); void appVersion().then(setV); }, []);
  const save = (p: Partial<Saved>) => { if (app) { const n = { ...app, ...p }; setApp(n); void saveSettings(n); } };
  return (
    <>
      <Sect name="Look"><Seg<Theme> label="Look" className="mt-1.5" value={theme} onChange={setTheme} items={[["system", "Same as this computer"], ["light", "Light"], ["dark", "Dark"]]} /></Sect>
      <Sect name="Checks"><div className="flex min-h-10 items-center justify-between gap-4"><span>How many pages to read, how fast, and what to look for.</span><Btn kind="soft" size="sm" onClick={() => setMore(true)}>Options</Btn></div></Sect>
      <Sect name="Agents"><div className="flex min-h-10 items-center justify-between gap-4"><span>{on.length ? `Connected to ${on.join(", ")}.` : "Let Claude Code, Codex, Cursor and others use what Crawlie finds."}</span><Btn kind="soft" size="sm" onClick={() => set({ settings: false, agents: true })}>{on.length ? "Change" : "Connect"}</Btn></div></Sect>
      <Options open={more} onOpenChange={setMore} />
      <Sect name="Updates">
        {app && <><Toggle label="Look for new versions" on={app.checkOnLaunch} onChange={(x) => save({ checkOnLaunch: x })} /><Toggle label="Install them without asking" note="A new version starts the next time Crawlie opens." on={app.autoUpdate} onChange={(x) => save({ autoUpdate: x })} /></>}
        <div className="flex min-h-10 items-center justify-between gap-3"><span aria-live="polite">{u.bad || u.say || (u.step === "none" || u.step === "looking" ? `Crawlie ${v}` : `Crawlie ${u.version} is out. You have ${v}.`)}</span>{u.step === "none" || u.step === "looking" ? <Btn kind="soft" size="sm" disabled={u.step === "looking"} onClick={() => void look(true)}>{u.step === "looking" ? "Looking" : "Check now"}</Btn> : <Update size="sm" />}</div>
      </Sect>
    </>
  );
}
export function Settings() {
  const open = use((s) => s.settings);
  return (
    <Dialog.Root open={open} onOpenChange={(settings) => set({ settings })}>
      <Dialog.Portal>
        <Dialog.Overlay className="fade fixed inset-0 z-[95] bg-black/45" />
        <Dialog.Content aria-describedby={undefined} className="fixed left-1/2 top-1/2 z-[96] w-[500px] -translate-x-1/2 -translate-y-1/2 outline-none">
          <div className="glass rise !relative max-h-[84vh] overflow-y-auto rounded-[28px] text-fg">
            <div className="flex items-center justify-between px-6 pb-3 pt-5"><Dialog.Title className="m-0 text-[20px] font-semibold tracking-tight">Settings</Dialog.Title><Dialog.Close asChild><IconBtn tip="Close" className="-mr-2"><X /></IconBtn></Dialog.Close></div>
            <Inside />
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
