import { getZoom } from "../services/zoom";
import { FolderTree as FolderIcon, PanelLeftClose, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Root } from "../types";
import { FolderTree } from "./FolderTree";
import { IconBtn } from "./ui";

const num = (k: string, d: number) => { try { const v = Number(localStorage.getItem("dif." + k)); return v > 0 ? v : d; } catch { return d; } };

/** A thin bar you drag to resize a neighbour. Arrow keys work too. */
function Splitter({ dir, label, onDrag }: { dir: "col" | "row"; label: string; onDrag: (delta: number) => void }) {
  const last = useRef(0);
  const move = (e: React.PointerEvent) => { if (e.buttons !== 1) return; const v = dir === "col" ? e.clientX : e.clientY; onDrag((v - last.current) / getZoom()); last.current = v; };
  return (
    <div role="separator" aria-orientation={dir === "col" ? "vertical" : "horizontal"} aria-label={label} tabIndex={0}
      onPointerDown={(e) => { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); last.current = dir === "col" ? e.clientX : e.clientY; }} onPointerMove={move}
      onKeyDown={(e) => { const k = dir === "col" ? ["ArrowLeft", "ArrowRight"] : ["ArrowUp", "ArrowDown"]; if (e.key === k[0]) { e.preventDefault(); onDrag(-16); } else if (e.key === k[1]) { e.preventDefault(); onDrag(16); } }}
      className={`group z-10 shrink-0 touch-none ${dir === "col" ? "absolute top-0 -right-1 h-full w-2 cursor-col-resize" : "relative h-2 w-full cursor-row-resize"}`}>
      <span className={`absolute bg-transparent transition-colors group-hover:bg-line-strong group-focus-visible:bg-focus group-active:bg-ink ${dir === "col" ? "top-0 left-[3px] h-full w-0.5" : "top-[3px] left-0 h-0.5 w-full"}`} />
    </div>
  );
}

export function Sidebar({ roots, current, onOpenDialog, onOpen, onRemoveRoot, onDropPaths, reloadKey, groupsSlot, onHide }:
  { onHide: () => void; onDropPaths: (paths: string[], dest: string, copy: boolean) => void; groupsSlot?: React.ReactNode; roots: Root[]; current: string | null; onOpenDialog: () => void; onOpen: (p: string) => void; onRemoveRoot: (r: Root) => void; reloadKey: number }) {
  const [width0, setWidth] = useState(() => num("sideW", 280));
  const [wideW, setWideW] = useState(() => num("sideWD2", 340));
  const width = groupsSlot ? wideW : width0;
  useEffect(() => { try { localStorage.setItem("dif.sideW", String(Math.round(width0))); localStorage.setItem("dif.sideWD2", String(Math.round(wideW))); } catch { /* private mode */ } }, [width0, wideW]);
  const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
  return (
    <nav aria-label="Folders" style={{ width, maxWidth: "45%" }} className="relative flex shrink-0 flex-col border-r border-line bg-side">
      <Splitter dir="col" label="Resize the left column" onDrag={(d) => (groupsSlot ? setWideW : setWidth)((w) => clamp(w + d, 200, groupsSlot ? 760 : 560))} />
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 px-4">
        <h2 className="flex items-center gap-2 text-[14px] font-medium text-ink-dim"><FolderIcon size={15} aria-hidden="true" />My folders{roots.length > 0 && <span className="tabular rounded-full bg-card-hi px-2 text-[12px] text-ink">{roots.length}</span>}</h2>
        <span className="flex shrink-0 items-center gap-0.5">
          <IconBtn label="Open a folder" tip="Open a folder" onClick={onOpenDialog} className="!h-7 !w-7"><Plus size={15} /></IconBtn>
          <IconBtn label="Hide the left panel" kbd="Ctrl+B" onClick={onHide}><PanelLeftClose size={16} /></IconBtn>
        </span>
      </div>
      <div className={groupsSlot ? "max-h-[120px] shrink-0 overflow-auto" : "min-h-0 flex-1 overflow-auto"}><FolderTree roots={roots} current={current} onOpen={onOpen} onRemoveRoot={onRemoveRoot} reloadKey={reloadKey} onDropPaths={onDropPaths} /></div>

      {groupsSlot}
    </nav>
  );
}
