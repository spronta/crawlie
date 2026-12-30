import { ArrowDown, Check, RotateCw, X } from "lucide-react";
import { openExternal } from "@platform/api";
import { byHand, install, quiet, reopen, useUpdate, whatsNew } from "../lib/update";
import { Btn, cx, IconBtn, Tip } from "./ui";

/** The Update button. One press gets the new version, installs it and opens it again. Not there unless there's something to do. */
export function Update({ size = "lg" }: { size?: "lg" | "sm" }) {
  const u = useUpdate(), going = u.step === "getting" || u.step === "reopening", pct = Math.round(u.part * 100);
  if (u.step === "none" || u.step === "looking") return null;
  const [name, tip, press] = u.step === "ready" ? ["Restart to update", `Crawlie ${u.version} is installed and starts when you reopen it.`, () => void reopen()] as const
    : u.step === "link" ? ["Get the update", `Crawlie ${u.version} is out. This opens the download page.`, () => void openExternal(u.url)] as const
    : u.step === "reopening" ? ["Reopening", "", () => {}] as const
    : u.step === "getting" ? [pct ? `Updating ${pct}%` : "Updating", "", () => {}] as const
    : ["Update", `Crawlie ${u.version} is out. It takes a moment, then opens again where you were.`, () => void install()] as const;
  const button = (
    <button type="button" onClick={press} aria-disabled={going} className={cx("rise relative isolate flex shrink-0 items-center justify-center gap-1.5 overflow-hidden whitespace-nowrap rounded-full bg-new font-medium text-white transition-[filter,transform,min-width] duration-300 [&>svg]:shrink-0", size === "lg" ? "h-11 px-5 text-[14px] shadow-[0_10px_30px_rgb(10_108_255/.35)] [&>svg]:size-4" : "h-7 px-3 text-[12px] [&>svg]:size-3.5", going ? cx("tabular-nums", size === "lg" ? "min-w-[146px]" : "min-w-[112px]") : "hover:brightness-110 active:scale-[.97]")}>
      {going && <span aria-hidden className="absolute inset-0 -z-10 bg-black/35"><span className="absolute inset-y-0 left-0 bg-new transition-[width] duration-300 ease-out" style={{ width: `${u.step === "reopening" ? 100 : pct}%` }} /></span>}
      {u.step === "out" || u.step === "link" ? <ArrowDown /> : u.step === "ready" ? <RotateCw /> : null}
      <span className={cx(u.step === "reopening" && "working")}>{name}</span>
    </button>
  );
  return <>{tip ? <Tip tip={tip}>{button}</Tip> : button}<span role="status" className="sr-only">{going ? (u.step === "reopening" ? "Reopening Crawlie" : "Updating Crawlie") : ""}</span></>;
}

/** What to say about updates: that one just finished, that there isn't one, or why it didn't work. */
export function UpdateNotes() {
  const u = useUpdate();
  if (u.bad) return (
    <div role="alert" className="glass rise right-3 top-[62px] z-40 w-[300px] rounded-[22px] p-4">
      <div className="flex items-start justify-between gap-2"><p className="m-0 text-[14px] leading-snug">{u.bad}</p><IconBtn tip="Close" className="-mr-1.5 -mt-1.5" onClick={quiet}><X /></IconBtn></div>
      <div className="mt-3.5 flex gap-2"><Btn kind="solid" onClick={() => void install()}>Try again</Btn><Btn kind="soft" onClick={() => void openExternal(byHand())}>Download it instead</Btn></div>
    </div>
  );
  return u.say ? (
    <div role="status" className={cx("glass rise right-3 top-[62px] z-40 flex h-11 items-center gap-2 rounded-full pl-4", u.fresh ? "pr-1.5" : "pr-4")}>
      {u.fresh && <Check className="size-4 text-good" />}<span>{u.say}</span>
      {u.fresh && <Btn kind="soft" className="ml-1" onClick={() => { void openExternal(whatsNew(u.version)); quiet(); }}>What’s new</Btn>}
    </div>
  ) : null;
}
