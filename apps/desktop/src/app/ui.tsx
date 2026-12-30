import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { DropdownMenu as M, Popover as P, Switch, Tooltip as T } from "radix-ui";
import { Check } from "lucide-react";
import { clsx } from "clsx";
import type { Severity } from "../lib/types";

export const cx = clsx;

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { kind?: "solid" | "soft" | "ghost"; size?: "lg" | "md" | "sm" };
export const Btn = forwardRef<HTMLButtonElement, BtnProps>(function Btn({ kind = "ghost", size = "md", className, ...p }, ref) {
  return (
    <button
      ref={ref}
      type="button"
      {...p}
      className={cx(
        "inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full font-medium transition-[background,opacity,transform] duration-150 active:scale-[.97] disabled:opacity-40 disabled:active:scale-100 [&>svg]:size-4",
        size === "lg" ? "h-10 px-5 text-[14px]" : size === "md" ? "h-8 px-3.5 text-[13px]" : "h-7 px-2.5 text-[12px]",
        kind === "solid" && "bg-solid text-solid-fg hover:opacity-85",
        kind === "soft" && "bg-on text-fg hover:bg-[color-mix(in_srgb,var(--fg)_16%,transparent)]",
        kind === "ghost" && "text-fg hover:bg-hover active:bg-on",
        className,
      )}
    />
  );
});

type Side = "bottom" | "top" | "right" | "left";
export function Tip({ tip, side = "bottom", children }: { tip: ReactNode; side?: Side; children: ReactNode }) {
  return (
    <T.Root>
      <T.Trigger asChild>{children}</T.Trigger>
      <T.Portal>
        <T.Content side={side} sideOffset={7} collisionPadding={8} className="fade z-[90] max-w-60 rounded-lg bg-solid px-2.5 py-1.5 text-[12px] font-medium leading-snug text-solid-fg shadow-lg">
          {tip}
        </T.Content>
      </T.Portal>
    </T.Root>
  );
}
export const Tips = ({ children }: { children: ReactNode }) => (
  <T.Provider delayDuration={400} skipDelayDuration={150}>{children}</T.Provider>
);

export const IconBtn = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { tip: string; on?: boolean; side?: Side }>(
  function IconBtn({ tip, on, side = "bottom", className, children, ...p }, ref) {
    return (
      <Tip tip={tip} side={side}>
        <button
          ref={ref}
          type="button"
          aria-label={tip}
          aria-pressed={on}
          {...p}
          className={cx(
            "grid size-8 shrink-0 place-items-center rounded-full text-fg transition-colors duration-150 hover:bg-hover active:bg-on disabled:opacity-35 disabled:hover:bg-transparent [&>svg]:size-4",
            on && "bg-on hover:bg-on",
            className,
          )}
        >
          {children}
        </button>
      </Tip>
    );
  },
);

export function Seg<V extends string>({ value, onChange, items, label, className }: {
  value: V; onChange: (v: V) => void; items: [V, ReactNode, string?][]; label: string; className?: string;
}) {
  return (
    <div role="group" aria-label={label} className={cx("flex h-8 items-center gap-0.5 rounded-full bg-hover p-0.5", className)}>
      {items.map(([v, c, tip]) => {
        const b = (
          <button
            key={v}
            type="button"
            aria-label={tip}
            aria-pressed={v === value}
            onClick={() => onChange(v)}
            className={cx(
              "flex h-7 min-w-8 flex-auto items-center justify-center gap-1.5 rounded-full px-3 text-[12.5px] font-medium text-fg transition-[background,opacity] duration-150 [&>svg]:size-[15px] [&>svg]:shrink-0",
              v === value ? "bg-on" : "opacity-80 hover:opacity-100",
            )}
          >
            {c}
          </button>
        );
        return tip ? <Tip key={v} tip={tip}>{b}</Tip> : b;
      })}
    </div>
  );
}

export type Item = { v: string; name: string; note?: string; icon?: ReactNode; off?: boolean; line?: boolean };
export function Menu({ trigger, items, value, onPick, align = "end", width }: {
  trigger: ReactNode; items: Item[]; value?: string; onPick: (v: string) => void; align?: "start" | "end"; width?: number;
}) {
  return (
    <M.Root modal={false}>
      <M.Trigger asChild>{trigger}</M.Trigger>
      <M.Portal>
        <M.Content
          align={align}
          sideOffset={6}
          collisionPadding={8}
          style={{ width }}
          className="glass fade !relative z-[80] max-h-[70vh] min-w-52 overflow-y-auto rounded-[20px] p-1.5 text-fg"
        >
          {items.map((i) => (
            <div key={i.v}>
              {i.line && <M.Separator className="mx-2 my-1.5 h-px bg-line" />}
              <M.Item
                disabled={i.off}
                onSelect={() => onPick(i.v)}
                className="flex items-center gap-2.5 rounded-[14px] px-2.5 py-2 text-[13px] outline-none data-[highlighted]:bg-on data-[disabled]:opacity-45 [&>svg]:size-4 [&>svg]:shrink-0"
              >
                {i.icon}
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium leading-tight">{i.name}</span>
                  {i.note && <span className="mt-0.5 block text-[12px] leading-snug text-dim">{i.note}</span>}
                </span>
                {value === i.v && <Check className="!size-3.5" />}
              </M.Item>
            </div>
          ))}
        </M.Content>
      </M.Portal>
    </M.Root>
  );
}

export function Pop({ trigger, children, width = 320, align = "end", open, onOpenChange }: {
  trigger: ReactNode; children: ReactNode; width?: number; align?: "start" | "end"; open?: boolean; onOpenChange?: (o: boolean) => void;
}) {
  return (
    <P.Root open={open} onOpenChange={onOpenChange}>
      <P.Trigger asChild>{trigger}</P.Trigger>
      <P.Portal>
        <P.Content
          align={align}
          sideOffset={8}
          collisionPadding={10}
          style={{ width }}
          className="glass fade !relative z-[80] rounded-[22px] p-2 text-fg outline-none"
        >
          {children}
        </P.Content>
      </P.Portal>
    </P.Root>
  );
}

export function Toggle({ label, note, on, onChange }: { label: string; note?: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex min-h-10 items-center gap-4 py-1.5">
      <span className="flex-1">
        <span className="block font-medium">{label}</span>
        {note && <span className="block leading-snug text-dim">{note}</span>}
      </span>
      <Switch.Root
        checked={on}
        onCheckedChange={onChange}
        className="relative h-[22px] w-[38px] shrink-0 rounded-full bg-[color-mix(in_srgb,var(--fg)_20%,transparent)] transition-colors data-[state=checked]:bg-good"
      >
        <Switch.Thumb className="block size-[18px] translate-x-0.5 rounded-full bg-white shadow transition-transform duration-200 data-[state=checked]:translate-x-[18px]" />
      </Switch.Root>
    </label>
  );
}

export const TONE: Record<Severity, string> = { error: "bg-bad", warning: "bg-warn", notice: "bg-note", good: "bg-good" };
export const Dot = ({ sev, className }: { sev: Severity; className?: string }) => (
  <i aria-hidden className={cx("block size-2 shrink-0 rounded-full", TONE[sev], className)} />
);

/** The Crawlie mark. */
export const Mark = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 401 430" className={className} fill="currentColor" aria-hidden>
    <path d="M174.795 364.538H304.606V430H0V125.791H174.795V364.538ZM401 304.209H226.205V65.4623H96.3943V0H401V304.209Z" />
  </svg>
);
