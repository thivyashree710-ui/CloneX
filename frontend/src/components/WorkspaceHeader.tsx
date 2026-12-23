import { ChevronRight, LayoutGrid, List, PanelLeftOpen, PanelRightClose, PanelRightOpen } from "lucide-react";
import { Fragment } from "react";
import type { Query, Root, ViewMode } from "../types";
import { baseName, bytes } from "../services/format";
import { isInside, joinPath, partsBelow } from "../services/paths";
import { IconBtn, Segmented } from "./ui";

/** Path of the open folder as clickable segments, starting at the authorised root it lives in. */
function Breadcrumb({ folder, roots, onOpen }: { folder: string; roots: Root[]; onOpen: (p: string) => void }) {
  const root = roots.filter((r) => isInside(folder, r.path)).sort((a, b) => b.path.length - a.path.length)[0];
  const parts: { name: string; path: string }[] = [];
  if (root) {
    parts.push({ name: baseName(root.path), path: root.path });
    let acc = root.path;
    for (const seg of partsBelow(folder, root.path)) { acc = joinPath(acc, seg); parts.push({ name: seg, path: acc }); }
  } else parts.push({ name: baseName(folder), path: folder });
  return (
    <nav aria-label="Current folder" className="flex min-w-0 items-center text-[14px]" title={folder}>
      <ol className="flex min-w-0 items-center">
        {parts.map((p, i) => {
          const last = i === parts.length - 1;
          return (
            <Fragment key={p.path}>
              {i > 0 && <ChevronRight size={13} aria-hidden="true" className="mx-0.5 shrink-0 text-ink-faint" />}
              <li className={`min-w-0 ${last ? "shrink" : "max-w-[160px] shrink-[2]"}`}>
                {last ? <h1 aria-current="page" className="truncate text-[16px] font-semibold" translate="no">{p.name}</h1>
                  : <button type="button" onClick={() => onOpen(p.path)} translate="no" className="t-colors block max-w-full truncate rounded-xs px-1 text-ink-dim hover:bg-card hover:text-ink">{p.name}</button>}
              </li>
            </Fragment>
          );
        })}
      </ol>
    </nav>
  );
}

export function WorkspaceHeader(p: {
  query: Query | null; roots: Root[]; setQuery: (f: (q: Query) => Query) => void; onOpen: (path: string) => void; total: number; bytesTotal: number | null;
  mode: "gallery" | "duplicates" | "grouped"; setMode: (m: "gallery" | "duplicates" | "grouped") => void; dupBadge: number | null; groupedBadge: number | null;
  view: ViewMode; setView: (v: ViewMode) => void; inspectorOpen: boolean; toggleInspector: () => void; sideHidden: boolean; toggleSide: () => void;
  scanControls?: React.ReactNode; scanInfo?: React.ReactNode;     // Duplicates mode: the scan settings live on this same card
}) {
  return (
    <div className="flex min-h-14 shrink-0 flex-wrap items-center gap-x-3 gap-y-2 py-2 pr-5 pl-5">
      {p.sideHidden && <IconBtn label="Show the left panel" kbd="Ctrl+B" onClick={p.toggleSide}><PanelLeftOpen size={16} /></IconBtn>}
      <div className="flex min-w-[160px] flex-1 items-baseline gap-3">
        {p.query ? <Breadcrumb folder={p.query.folder} roots={p.roots} onOpen={p.onOpen} /> : <h1 className="text-[16px] font-semibold">Library</h1>}
        {p.query && <span className="tabular shrink-0 text-[14px] text-ink-dim">{p.total.toLocaleString()}&nbsp;{p.total === 1 ? "image" : "images"}{p.bytesTotal !== null ? <> · {bytes(p.bytesTotal)}</> : null}</span>}
      </div>
      {p.mode === "duplicates" && p.scanControls ? <div className="flex w-full flex-wrap items-center gap-x-3 gap-y-2">{p.scanControls}</div> : null}
      {p.mode === "gallery" && <>
      <Segmented<ViewMode> label="View mode" value={p.view} onChange={p.setView} options={[{ value: "grid", label: "Grid view", icon: <LayoutGrid size={14} /> }, { value: "list", label: "List view", icon: <List size={14} /> }]} />
      <IconBtn label={p.inspectorOpen ? "Hide inspector" : "Show inspector"} kbd="I" active={p.inspectorOpen} onClick={p.toggleInspector}>
        {p.inspectorOpen ? <PanelRightClose size={16} /> : <PanelRightOpen size={16} />}
      </IconBtn>
      </>}
      {p.mode === "duplicates" && p.scanInfo}
    </div>
  );
}
