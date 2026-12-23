import { isInside } from "../services/paths";
import { ChevronRight, Folder, FolderOpen, HardDrive, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api } from "../services/api";
import type { Root, TreeChild } from "../types";
import { baseName } from "../services/format";
import { drag } from "../services/dnd";

interface NodeProps { path: string; name: string; count?: number; hasChildren: boolean; depth: number; current: string | null; onOpen: (p: string) => void; onRemove?: () => void; reloadKey: number; isRoot?: boolean; onDropPaths?: (paths: string[], dest: string, copy: boolean) => void }

function Node({ path, name, count, hasChildren, depth, current, onOpen, onRemove, reloadKey, isRoot, onDropPaths }: NodeProps) {
  const [open, setOpen] = useState(!!isRoot);
  const [over, setOver] = useState(false);
  const [kids, setKids] = useState<TreeChild[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => { api.tree(path).then((r) => { setKids(r.children); setErr(null); }).catch((e) => setErr(String(e.message ?? e))); }, [path]);
  useEffect(() => { if (open) load(); }, [open, load, reloadKey]);
  const active = current === path;
  const inPath = current !== null && current !== path && isInside(current, path);
  useEffect(() => { if (inPath && !open) setOpen(true); }, [inPath]); // eslint-disable-line react-hooks/exhaustive-deps
  const expandable = hasChildren || isRoot;
  const Icon = isRoot ? HardDrive : active ? FolderOpen : Folder;
  return (
    <li role="none">
      <div role="treeitem" aria-level={depth + 1} aria-selected={active} aria-expanded={expandable ? open : undefined} tabIndex={active || depth === 0 ? 0 : -1}
        onKeyDown={(e) => {
          if (!e.altKey && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Enter", " "].includes(e.key)) e.stopPropagation();   // Alt+arrows are Back / Forward / Up
          if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen(path); }
          else if (e.altKey) return;
          else if (e.key === "ArrowRight" && expandable && !open) setOpen(true);
          else if (e.key === "ArrowLeft" && open) setOpen(false);
        }}
        onClick={() => onOpen(path)} title={path} style={{ paddingLeft: 6 + depth * 14 }}
        onDragOver={(e) => { if (!drag.paths.length || !onDropPaths) return; e.preventDefault(); e.dataTransfer.dropEffect = e.ctrlKey ? "copy" : "move"; if (!over) setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { if (!drag.paths.length || !onDropPaths) return; e.preventDefault(); setOver(false); const ps = drag.paths; drag.paths = []; onDropPaths(ps, path, e.ctrlKey); }}
        className={`t-colors group relative flex h-7 cursor-default items-center gap-1.5 rounded-sm pr-1.5 ${over ? "bg-card-hi text-ink outline-2 -outline-offset-2 outline-ink" : active ? "bg-card text-ink" : "text-ink-dim hover:bg-panel hover:text-ink"}`}>
        <button type="button" tabIndex={-1} aria-label={open ? `Collapse ${name}` : `Expand ${name}`} onClick={(e) => { e.stopPropagation(); if (expandable) setOpen((o) => !o); }}
          className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-xs text-ink-faint hover:text-ink ${expandable ? "" : "invisible"}`}>
          <ChevronRight size={12} aria-hidden="true" className={`transition-transform duration-150 ${open ? "rotate-90" : ""}`} />
        </button>
        <Icon size={15} aria-hidden="true" className={`shrink-0 ${active ? "text-ink" : "text-ink-faint group-hover:text-ink-dim"}`} />
        <span className={`min-w-0 flex-1 truncate ${active ? "font-medium" : ""}`}>{name}</span>
        {count ? <span className="tabular shrink-0 text-[13px] text-ink-dim">{count.toLocaleString()}</span> : null}
        {onRemove && (
          <button type="button" aria-label={`Remove access to ${name}`} title="Remove from Library (files are not touched)" onClick={(e) => { e.stopPropagation(); onRemove(); }}
            className="hidden h-5 w-5 shrink-0 items-center justify-center rounded-xs text-ink-dim hover:bg-line hover:text-danger group-hover:flex focus-visible:flex"><X size={12} aria-hidden="true" /></button>
        )}
      </div>
      {open && err && <div className="py-0.5 text-[13px] text-danger" style={{ paddingLeft: 30 + depth * 14 }}>{err}</div>}
      {open && kids && kids.length > 0 && (
        <ul role="group" className="relative">
          <span aria-hidden="true" className="absolute top-0 bottom-1 w-px bg-line/70" style={{ left: 13 + depth * 14 }} />
          {kids.map((k) => <Node key={k.path} path={k.path} name={k.name} count={k.image_count} hasChildren={k.has_children} depth={depth + 1} current={current} onOpen={onOpen} reloadKey={reloadKey} onDropPaths={onDropPaths} />)}
        </ul>
      )}
    </li>
  );
}

export function FolderTree({ roots, current, onOpen, onRemoveRoot, reloadKey, onDropPaths }: { onDropPaths?: (paths: string[], dest: string, copy: boolean) => void; roots: Root[]; current: string | null; onOpen: (p: string) => void; onRemoveRoot: (r: Root) => void; reloadKey: number }) {
  if (!roots.length) return <p className="px-4 py-3 text-ink-dim">No folders yet. Choose Open Folder to add one.</p>;
  return (
    <ul role="tree" aria-label="Library folders" className="px-2 py-1">
      {roots.map((r) => <Node key={r.id} isRoot path={r.path} name={baseName(r.path)} hasChildren depth={0} current={current} onOpen={onOpen} onRemove={() => onRemoveRoot(r)} reloadKey={reloadKey} onDropPaths={onDropPaths} />)}
    </ul>
  );
}
