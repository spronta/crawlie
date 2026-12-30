import { useEffect, useMemo, useRef, useState } from "react";
import { Dialog } from "radix-ui";
import { again, home, openPage, openTable, openTodo, set, use } from "../lib/store";
import { TABLES } from "../lib/tables";
import { cx } from "./ui";

export function Palette() {
  const open = use((s) => s.palette), site = use((s) => s.site), shared = use((s) => s.shared), [q, setQ] = useState(""), [k, setK] = useState(0), box = useRef<HTMLDivElement>(null);
  useEffect(() => { setQ(""); setK(0); }, [open]);
  const hits = useMemo(() => {
    if (!site || !open) return [];
    const t = q.toLowerCase().trim(), near = (x: string) => (t && x.toLowerCase().startsWith(t) ? 2 : t && x.toLowerCase().includes(t) ? 1 : 0), has = (x: string) => t.split(/\s+/).every((w) => x.toLowerCase().includes(w));
    const all = [
      ...site.todos.filter((x) => has(`${x.title} ${x.rule}`)).slice(0, t ? 12 : 6).map((x) => ({ kind: "To do", name: x.title, note: x.note, go: () => openTodo(x.rule) })),
      ...(t ? TABLES.filter((x) => has(`${x.name} ${x.note} ${x.id}`)).slice(0, 6).map((x) => ({ kind: "Table", name: x.name, note: x.note, go: () => openTable(x.id) })) : []),
      ...site.pages.filter((p) => has(`${p.name} ${p.path} ${p.title ?? ""}`)).sort((a, b) => near(b.name) - near(a.name)).slice(0, 40).map((p) => ({ kind: "Page", name: p.name, note: p.path, go: () => (shared ? set({ sel: [p.u] }) : openPage(p.u)) })),
      ...(shared ? [] : [{ kind: "Do", name: "Check again", note: "", go: again }, { kind: "Do", name: "Another website", note: "", go: home }, { kind: "Do", name: "Connect your agent", note: "", go: () => set({ agents: true }) }, { kind: "Do", name: "Settings", note: "", go: () => set({ settings: true }) }]).filter((x) => has(x.name)),
    ];
    // Whatever starts with what you typed comes first.
    return (t ? all.sort((a, b) => near(b.name) - near(a.name) || +(b.kind === "Do") - +(a.kind === "Do")) : all).slice(0, 50);
  }, [q, site, open, shared]);
  const go = (i: number) => { const h = hits[i]; if (h) { set({ palette: false }); h.go(); } };
  useEffect(() => { box.current?.querySelector(`[data-k="${k}"]`)?.scrollIntoView({ block: "nearest" }); }, [k]);
  return (
    <Dialog.Root open={open && !!site} onOpenChange={(palette) => set({ palette })}>
      <Dialog.Portal>
        <Dialog.Overlay className="fade fixed inset-0 z-[95] bg-black/45" />
        <Dialog.Content aria-describedby={undefined} className="fixed left-1/2 top-[14vh] z-[96] w-[580px] max-w-[calc(100vw-32px)] -translate-x-1/2 outline-none">
          <div className="glass rise !relative overflow-hidden rounded-[26px] text-fg">
            <Dialog.Title className="sr-only">Find anything</Dialog.Title>
            <input
              autoFocus
              value={q}
              onChange={(e) => { setQ(e.target.value); setK(0); }}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") { e.preventDefault(); setK(Math.min(hits.length - 1, k + 1)); }
                if (e.key === "ArrowUp") { e.preventDefault(); setK(Math.max(0, k - 1)); }
                if (e.key === "Enter") { e.preventDefault(); go(k); }
              }}
              placeholder="Find a page, a problem or a table"
              aria-label="Find a page or a problem"
              role="combobox"
              aria-expanded
              aria-controls="found"
              className="h-14 w-full border-b border-line bg-transparent px-5 text-[16px] outline-none placeholder:text-dim"
            />
            <div ref={box} id="found" role="listbox" className="max-h-[46vh] overflow-y-auto p-2">
              {hits.map((h, i) => (
                <button key={h.kind + h.name + h.note} type="button" role="option" aria-selected={k === i} data-k={i} onMouseMove={() => setK(i)} onClick={() => go(i)} className={cx("flex h-10 w-full items-center gap-3 rounded-xl px-3 text-left", k === i && "bg-on")}>
                  <span className="w-11 shrink-0 text-dim">{h.kind}</span><span className="truncate font-medium">{h.name}</span><span className="ml-auto min-w-0 max-w-[45%] truncate text-dim">{h.note}</span>
                </button>
              ))}
              {!hits.length && <p className="m-0 px-3 py-6 text-center">Nothing called “{q}”</p>}
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
