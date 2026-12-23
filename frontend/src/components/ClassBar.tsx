import { Settings2 } from "lucide-react";

/** One button per class. Click it (or press its key) to put the selected pictures into that class; with nothing selected, the whole open group goes in. */
export function ClassBar({ classes, counts, onPick, onEdit, hint }: { classes: string[]; counts: Map<string, number>; onPick: (name: string) => void; onEdit: () => void; hint: string }) {
  return (
    <div role="toolbar" aria-label="Classes" className="flex flex-wrap items-center gap-1.5 border-b border-line bg-panel px-6 py-2 text-[13px]">
      <span className="mr-1 text-ink-dim" title={hint}>Class</span>
      {classes.map((c, i) => {
        const n = counts.get(c.toLowerCase()) ?? 0, key = i < 9 ? String(i + 1) : i < 18 ? `⇧${i - 8}` : "";
        return (
          <button key={c} type="button" onClick={(e) => { onPick(c); e.currentTarget.blur(); }} title={`${hint}${key ? ` (key ${key})` : ""}`}
            className="t-colors inline-flex h-7 items-center gap-1.5 rounded-sm border border-line bg-card px-2 hover:border-line-strong hover:bg-card-hi">
            {key && <kbd className="mono rounded-xs bg-line px-1 text-[11px] leading-4 text-ink-dim">{key}</kbd>}
            <span>{c}</span>
            <span className={`tabular text-[12px] ${n ? "font-semibold text-ink" : "text-ink-faint"}`}>{n}</span>
          </button>);
      })}
      <button type="button" onClick={onEdit} aria-label="Change the class names" title="Change the class names" className="t-colors ml-1 grid size-7 place-items-center rounded-sm text-ink-dim hover:bg-card-hi hover:text-ink"><Settings2 size={15} /></button>
    </div>
  );
}
