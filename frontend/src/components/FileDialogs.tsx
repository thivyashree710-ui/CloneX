import { Copy, FolderInput, FolderOpen, Pencil, Trash2, Undo2 } from "lucide-react";
import { useState } from "react";
import { api, type FileResult } from "../services/api";
import { baseName } from "../services/format";
import { Btn, Modal } from "./ui";

const plural = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** What happened, with Undo. Shared by move, copy, delete and rename. */
function Outcome({ res, onClose, onUndone }: { res: FileResult; onClose: () => void; onUndone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [undone, setUndone] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const n = res.moved.length, renamed = res.moved.filter((m) => m.renamed).length;
  const what = { move: `moved to ${res.dest ? baseName(res.dest) : ""}`, copy: `copied to ${res.dest ? baseName(res.dest) : ""}`, delete: "moved to the Trash", rename: "renamed" }[res.kind];
  const undo = async () => {
    if (res.id === null) return;
    setBusy(true); setErr(null);
    try { const u = await api.undoOp(res.id); setUndone(u.failed.length ? `Put back ${u.restored}. ${u.failed.length} could not be put back: ${u.failed[0].reason}` : "Everything is back the way it was."); onUndone(); }
    catch (e) { setErr(msg(e)); } finally { setBusy(false); }
  };
  return (
    <Modal title={undone ? "Undone" : "Done"} onClose={onClose} width={520}>
      <div className="space-y-2 p-4 text-[14px]">
        {undone ? <p>{undone}</p> : (<>
          <p><b>{plural(n, "picture was", "pictures were")}</b> {what}.{res.labels > 0 && <> {plural(res.labels, "label file", "label files")} went with {res.labels === 1 ? "it" : "them"}.</>}</p>
          {res.dest && res.kind !== "rename" && <p className="break-all text-[13px] text-ink-dim">{res.dest}</p>}
          {res.kind === "delete" && <p className="text-ink-dim">They are not erased. Open Trash in the Files app to restore them, or press Undo.</p>}
          {res.kind !== "delete" && <p className="text-ink-dim">The change is real: open the Files app and you will see it.</p>}
          {renamed > 0 && <p className="text-ink-dim">{renamed} got a number added to its name because that name was already taken. Nothing was overwritten.</p>}
          {res.skipped.length > 0 && <p className="text-warn">{res.skipped.length} not changed: {res.skipped[0].reason}{res.skipped.length > 1 ? " (and others)" : ""}.</p>}
        </>)}
        {err && <p role="alert" className="text-danger">{err}</p>}
      </div>
      <div className="flex justify-end gap-2 border-t border-line p-3">
        {!undone && res.id !== null && <Btn variant="secondary" icon={<Undo2 size={14} />} disabled={busy} onClick={() => void undo()}>Undo</Btn>}
        <Btn variant="primary" onClick={onClose}>Done</Btn>
      </div>
    </Modal>
  );
}

const LabelsBox = ({ on, set }: { on: boolean; set: (b: boolean) => void }) => (
  <label className="flex items-center gap-2 text-[14px] select-none"><input type="checkbox" name="with-labels" checked={on} onChange={(e) => set(e.target.checked)} className="h-4 w-4 accent-[var(--color-ink)]" />Take the matching label files (.txt) along</label>
);

interface Common { paths: string[]; onClose: () => void; onChanged: (kind: FileResult["kind"], from: string[]) => void; onUndone: () => void }

/** Move or copy to another folder. */
export function MoveDialog(p: Common & { folders: string[]; start: string | null; authorise: (path: string) => Promise<string>; presetDest?: string; presetNew?: string }) {
  const [mode, setMode] = useState<"move" | "copy">("move");
  const [dest, setDest] = useState<string | null>(p.presetDest ?? null);
  const [newFolder, setNewFolder] = useState(p.presetNew ?? "");
  const [labels, setLabels] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [res, setRes] = useState<FileResult | null>(null);
  const n = p.paths.length, verb = mode === "move" ? "Move" : "Copy";
  const choose = async () => {
    setErr(null);
    try { const r = await api.nativePick(dest ?? p.start); if (r.path) setDest(await p.authorise(r.path)); } catch (e) { setErr(msg(e)); }
  };
  const run = async () => {
    if (!dest) return;
    setBusy(true); setErr(null);
    try { const r = await api.moveFiles(p.paths, dest, newFolder.trim() || undefined, mode, labels); setRes(r); if (r.moved.length) p.onChanged(r.kind, r.moved.map((m) => m.from)); }
    catch (e) { setErr(msg(e)); } finally { setBusy(false); }
  };
  if (res) return <Outcome res={res} onClose={p.onClose} onUndone={p.onUndone} />;
  return (
    <Modal title={`${verb} ${plural(n, "picture", "pictures")}`} onClose={p.onClose} width={560}>
      <div className="min-h-0 flex-1 space-y-4 overflow-auto p-4">
        <div role="radiogroup" aria-label="Move or copy" className="inline-flex rounded-sm border border-line bg-canvas p-0.5">
          {([["move", "Move", <FolderInput key="m" size={14} />], ["copy", "Copy", <Copy key="c" size={14} />]] as const).map(([v, l, ic]) => (
            <button key={v} type="button" role="radio" aria-checked={mode === v} onClick={() => setMode(v)}
              className={`t-colors flex h-8 items-center gap-1.5 rounded-xs px-3.5 text-[14px] font-medium ${mode === v ? "bg-panel text-ink shadow-[var(--shadow-card)]" : "text-ink-dim hover:text-ink"}`}>{ic}{l}</button>))}
        </div>
        <div>
          <h3 className="mb-2 text-[14px] font-semibold">{mode === "move" ? "Move to" : "Copy to"}</h3>
          <ul className="max-h-[200px] overflow-auto rounded-md border border-line bg-card" role="radiogroup" aria-label="Destination folder">
            {p.folders.map((f) => (
              <li key={f} className="border-b border-line last:border-b-0">
                <button type="button" role="radio" aria-checked={dest === f} onClick={() => setDest(f)} title={f}
                  className={`t-colors flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-card-hi ${dest === f ? "bg-card-hi shadow-[inset_3px_0_0_var(--color-ink)]" : ""}`}>
                  <FolderOpen size={16} aria-hidden="true" className="shrink-0 text-ink-dim" />
                  <span className="min-w-0 flex-1"><span className="block truncate text-[14px] font-medium">{baseName(f)}</span><span className="block truncate text-[13px] text-ink-dim">{f}</span></span>
                </button>
              </li>))}
            {p.folders.length === 0 && <li className="p-3 text-[14px] text-ink-dim">No folders yet. Use the button below to choose one.</li>}
          </ul>
          <Btn className="mt-2" variant="secondary" icon={<FolderInput size={15} />} onClick={() => void choose()}>Choose another folder…</Btn>
          {dest && !p.folders.includes(dest) && <p className="mt-2 text-[13px] text-ink-dim">Chosen: <span className="break-all">{dest}</span></p>}
        </div>
        <label className="block text-[14px]">
          <span className="mb-1 block font-semibold">New folder inside it <span className="font-normal text-ink-dim">(optional)</span></span>
          <input name="new-folder" value={newFolder} onChange={(e) => setNewFolder(e.target.value)} placeholder="For example: duplicates" autoComplete="off" maxLength={200}
            className="t-colors h-8 w-full rounded-sm border border-line bg-canvas px-2.5 text-[14px] outline-none focus:border-focus" />
        </label>
        <LabelsBox on={labels} set={setLabels} />
        <p className="text-[13px] text-ink-dim">{mode === "move" ? "The pictures leave the old folder and appear in the new one in your Files app." : "The originals stay where they are and copies appear in the new folder."} Nothing is overwritten. You can undo right after.</p>
        {err && <p role="alert" className="text-[14px] text-danger">{err}</p>}
      </div>
      <div className="flex justify-end gap-2 border-t border-line p-3">
        <Btn variant="ghost" onClick={p.onClose}>Cancel</Btn>
        <Btn variant="primary" disabled={!dest || busy} icon={mode === "move" ? <FolderInput size={15} /> : <Copy size={15} />} onClick={() => void run()}>{busy ? `${verb === "Move" ? "Moving" : "Copying"}…` : `${verb} ${plural(n, "picture", "pictures")}`}</Btn>
      </div>
    </Modal>
  );
}

/** Delete = send to the Trash, never erase. */
export function DeleteDialog(p: Common) {
  const [labels, setLabels] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [res, setRes] = useState<FileResult | null>(null);
  const n = p.paths.length;
  const run = async () => {
    setBusy(true); setErr(null);
    try { const r = await api.deleteFiles(p.paths, labels); setRes(r); if (r.moved.length) p.onChanged("delete", r.moved.map((m) => m.from)); }
    catch (e) { setErr(msg(e)); } finally { setBusy(false); }
  };
  if (res) return <Outcome res={res} onClose={p.onClose} onUndone={p.onUndone} />;
  return (
    <Modal title={`Delete ${plural(n, "picture", "pictures")}?`} onClose={p.onClose} width={480}>
      <div className="space-y-3 p-4 text-[14px]">
        <p>{plural(n, "picture goes", "pictures go")} to the Trash. Nothing is erased for good: you can restore {n === 1 ? "it" : "them"} from Trash in the Files app, or press Undo right after.</p>
        <LabelsBox on={labels} set={setLabels} />
        {err && <p role="alert" className="text-danger">{err}</p>}
      </div>
      <div className="flex justify-end gap-2 border-t border-line p-3">
        <Btn variant="ghost" onClick={p.onClose}>Cancel</Btn>
        <Btn variant="primary" className="!bg-danger hover:!brightness-90" disabled={busy} icon={<Trash2 size={15} />} onClick={() => void run()}>{busy ? "Moving to Trash…" : `Move ${plural(n, "picture", "pictures")} to Trash`}</Btn>
      </div>
    </Modal>
  );
}

/** Rename one picture (and its label file). */
export function RenameDialog(p: Common) {
  const path = p.paths[0], old = baseName(path), dot = old.lastIndexOf(".");
  const [name, setName] = useState(dot > 0 ? old.slice(0, dot) : old);
  const [labels, setLabels] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [res, setRes] = useState<FileResult | null>(null);
  const run = async () => {
    setBusy(true); setErr(null);
    try { const r = await api.renameFile(path, name.trim(), labels); setRes(r); p.onChanged("rename", [path]); }
    catch (e) { setErr(msg(e)); } finally { setBusy(false); }
  };
  if (res) return <Outcome res={res} onClose={p.onClose} onUndone={p.onUndone} />;
  return (
    <Modal title="Rename picture" onClose={p.onClose} width={480}>
      <form className="space-y-3 p-4 text-[14px]" onSubmit={(e) => { e.preventDefault(); if (name.trim() && !busy) void run(); }}>
        <label className="block"><span className="mb-1 block font-semibold">New name</span>
          <span className="flex items-center gap-2"><input name="new-name" autoFocus value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" maxLength={200}
            className="t-colors h-8 min-w-0 flex-1 rounded-sm border border-line bg-canvas px-2.5 text-[14px] outline-none focus:border-focus" /><span className="text-ink-dim">{dot > 0 ? old.slice(dot) : ""}</span></span></label>
        <LabelsBox on={labels} set={setLabels} />
        {err && <p role="alert" className="text-danger">{err}</p>}
        <div className="flex justify-end gap-2 pt-1"><Btn variant="ghost" onClick={p.onClose}>Cancel</Btn><Btn variant="primary" type="submit" icon={<Pencil size={14} />} disabled={busy || !name.trim()}>{busy ? "Renaming…" : "Rename"}</Btn></div>
      </form>
    </Modal>
  );
}

export interface ExportGroup { id: number; name: string; paths: string[] }

/** Export the finished classes: one folder per class, every file renamed <old name>_<class>_grouped, plus a labels.csv. Copy by default.
 *  On the computer that runs the app it writes into a folder; from another computer it downloads a ZIP. */
export function ExportDialog(p: { groups: ExportGroup[]; selected: Set<string>; folders: string[]; start: string | null; unsorted: number; isHost: boolean; authorise: (path: string) => Promise<string>; onClose: () => void; onChanged: (kind: FileResult["kind"], from: string[]) => void; onUndone: () => void }) {
  const [mode, setMode] = useState<"move" | "copy">("copy");
  const [scope, setScope] = useState<"all" | "selected">("all");
  const [dest, setDest] = useState<string | null>(null);
  const [labels, setLabels] = useState(true);
  const [csv, setCsv] = useState(true);
  const [busy, setBusy] = useState(false);
  const [prog, setProg] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<{ ids: number[]; groups: number; pictures: number; labels: number; skipped: number; undone: boolean; zip?: boolean } | null>(null);
  const plan = p.groups.map((g) => ({ ...g, paths: scope === "all" ? g.paths : g.paths.filter((x) => p.selected.has(x)) })).filter((g) => g.paths.length > 0);
  const total = plan.reduce((n, g) => n + g.paths.length, 0);
  const verb = mode === "move" ? "Move" : "Copy";
  const example = plan[0] ? (() => { const n = baseName(plan[0].paths[0]), dot = n.lastIndexOf("."); return `${plan[0].name}_grouped/${dot > 0 ? n.slice(0, dot) : n}_${plan[0].name}_grouped${dot > 0 ? n.slice(dot) : ""}`; })() : "";
  const choose = async () => { setErr(null); try { const r = await api.nativePick(dest ?? p.start); if (r.path) setDest(await p.authorise(r.path)); } catch (e) { setErr(msg(e)); } };
  const run = async () => {
    if (!dest || !plan.length) return;
    setBusy(true); setErr(null); setProg(0);
    const ids: number[] = [], from: string[] = [], rows: { file: string; class: string; original: string }[] = []; let pictures = 0, lab = 0, skipped = 0;
    try {
      for (const g of plan) {
        const r = await api.moveFiles(g.paths, dest, `${g.name}_grouped`, mode, labels, `${g.name}_grouped`);
        if (r.id !== null) ids.push(r.id);
        pictures += r.moved.length; lab += r.labels; skipped += r.skipped.length; from.push(...r.moved.map((m) => m.from));
        r.moved.forEach((m) => rows.push({ file: `${g.name}_grouped/${baseName(m.to)}`, class: g.name, original: m.from }));
        setProg((n) => n + 1);
      }
      if (csv && rows.length) await api.exportLabels(dest, rows);
      setDone({ ids, groups: plan.length, pictures, labels: lab, skipped, undone: false });
      if (mode === "move" && from.length) p.onChanged("move", from);
    } catch (e) { setErr(`${msg(e)}${ids.length ? ` (${ids.length} classes were already exported; Undo is in the result.)` : ""}`); if (ids.length) setDone({ ids, groups: ids.length, pictures, labels: lab, skipped, undone: false }); }
    finally { setBusy(false); }
  };
  const zip = async () => {
    if (!plan.length) return;
    setBusy(true); setErr(null);
    try {
      const z = await api.exportZip(plan.map((g) => ({ name: g.name, paths: g.paths })));
      window.location.href = `/api/export/zip/${z.id}`;               // the browser downloads it to this computer
      setDone({ ids: [], groups: plan.length, pictures: z.files, labels: 0, skipped: z.skipped, undone: false, zip: true });
    } catch (e) { setErr(msg(e)); } finally { setBusy(false); }
  };
  const undo = async () => {
    if (!done) return;
    setBusy(true); setErr(null);
    try { for (const id of done.ids) await api.undoOp(id); setDone({ ...done, undone: true }); p.onUndone(); }
    catch (e) { setErr(msg(e)); } finally { setBusy(false); }
  };
  if (done) return (
    <Modal title={done.undone ? "Undone" : "Done"} onClose={p.onClose} width={520}>
      <div className="space-y-2 p-4 text-[14px]">
        {done.undone ? <p>Everything is back the way it was.</p> : done.zip ? (<>
          <p><b>{plural(done.pictures, "picture", "pictures")}</b> from {plural(done.groups, "class", "classes")} are in your download: <span className="mono">exported-classes.zip</span>.</p>
          <p className="text-ink-dim">Look in your Downloads folder. Open the ZIP to see one folder per class and labels.csv.</p>
          {done.skipped > 0 && <p className="text-warn">{done.skipped} could not be added.</p>}
        </>) : (<>
          <p><b>{plural(done.groups, "class was", "classes were")}</b> {mode === "move" ? "moved" : "copied"} into {plural(done.groups, "folder", "folders")}: {plural(done.pictures, "picture", "pictures")}{done.labels > 0 && <>, {plural(done.labels, "label file", "label files")}</>}.</p>
          {dest && <p className="break-all text-[13px] text-ink-dim">{dest}</p>}
          <p className="text-ink-dim">Open the Files app and you will see one folder for each class{csv ? ", and labels.csv" : ""}. Undo takes the pictures back out{csv ? " (labels.csv stays; delete it by hand)" : ""}.</p>
          {done.skipped > 0 && <p className="text-warn">{done.skipped} not changed.</p>}
        </>)}
        {err && <p role="alert" className="text-danger">{err}</p>}
      </div>
      <div className="flex justify-end gap-2 border-t border-line p-3">
        {!done.undone && done.ids.length > 0 && <Btn variant="secondary" icon={<Undo2 size={14} />} disabled={busy} onClick={() => void undo()}>Undo</Btn>}
        <Btn variant="primary" onClick={p.onClose}>Done</Btn>
      </div>
    </Modal>);
  return (
    <Modal title="Export your classes" onClose={p.onClose} width={580}>
      <div className="min-h-0 flex-1 space-y-4 overflow-auto p-4">
        <p className="text-[14px] text-ink-dim">Takes the pictures you put in classes. Each class gets its own folder, and every file is renamed to its old name plus the class and _grouped.</p>
        {p.groups.length === 0 ? <p className="rounded-sm border border-line bg-card p-3 text-[14px]">Nothing to export yet. Put pictures in classes on the Duplicates page first, and they appear on this page.</p> : (<>
          <div className="flex flex-wrap gap-3">
            {p.isHost && <div role="radiogroup" aria-label="Copy or move" className="inline-flex rounded-sm border border-line bg-canvas p-0.5">
              {([["copy", "Copy", <Copy key="c" size={14} />], ["move", "Move", <FolderInput key="m" size={14} />]] as const).map(([v, l, ic]) => (
                <button key={v} type="button" role="radio" aria-checked={mode === v} onClick={() => setMode(v)}
                  className={`t-colors flex h-8 items-center gap-1.5 rounded-xs px-3.5 text-[14px] font-medium ${mode === v ? "bg-panel text-ink shadow-[var(--shadow-card)]" : "text-ink-dim hover:text-ink"}`}>{ic}{l}</button>))}
            </div>}
            <div role="radiogroup" aria-label="Which pictures" className="inline-flex rounded-sm border border-line bg-canvas p-0.5">
              {([["all", "All classes"], ["selected", "Selected pictures only"]] as const).map(([v, l]) => (
                <button key={v} type="button" role="radio" aria-checked={scope === v} onClick={() => setScope(v)}
                  className={`t-colors h-8 rounded-xs px-3.5 text-[14px] font-medium ${scope === v ? "bg-panel text-ink shadow-[var(--shadow-card)]" : "text-ink-dim hover:text-ink"}`}>{l}</button>))}
            </div>
          </div>
          <div>
            <h3 className="mb-1 text-[14px] font-semibold">What will be made</h3>
            <ul className="max-h-[150px] overflow-auto rounded-md border border-line bg-card text-[14px]">
              {plan.map((g) => <li key={g.id} className="flex items-center justify-between gap-3 border-b border-line px-3 py-1.5 last:border-b-0"><span className="mono truncate">{g.name}_grouped/</span><span className="tabular shrink-0 text-ink-dim">{plural(g.paths.length, "picture", "pictures")}</span></li>)}
              {plan.length === 0 && <li className="p-3 text-ink-dim">None of the selected pictures are in a class.</li>}
            </ul>
            {example && <p className="mt-1 text-[13px] text-ink-dim">For example <span className="mono">{example}</span></p>}
            {p.unsorted > 0 && <p className="mt-1 text-[13px] text-warn">{plural(p.unsorted, "picture is", "pictures are")} not sorted yet and will not be exported.</p>}
          </div>
          {p.isHost ? (<>
            <div>
              <h3 className="mb-2 text-[14px] font-semibold">{verb} into</h3>
              <ul className="max-h-[160px] overflow-auto rounded-md border border-line bg-card" role="radiogroup" aria-label="Destination folder">
                {p.folders.map((f) => (
                  <li key={f} className="border-b border-line last:border-b-0">
                    <button type="button" role="radio" aria-checked={dest === f} onClick={() => setDest(f)} title={f}
                      className={`t-colors flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-card-hi ${dest === f ? "bg-card-hi shadow-[inset_3px_0_0_var(--color-ink)]" : ""}`}>
                      <FolderOpen size={16} aria-hidden="true" className="shrink-0 text-ink-dim" />
                      <span className="min-w-0 flex-1"><span className="block truncate text-[14px] font-medium">{baseName(f)}</span><span className="block truncate text-[13px] text-ink-dim">{f}</span></span>
                    </button>
                  </li>))}
                {p.folders.length === 0 && <li className="p-3 text-[14px] text-ink-dim">No folders yet. Use the button below to choose one.</li>}
              </ul>
              <Btn className="mt-2" variant="secondary" icon={<FolderInput size={15} />} onClick={() => void choose()}>Choose another folder…</Btn>
              {dest && !p.folders.includes(dest) && <p className="mt-2 text-[13px] text-ink-dim">Chosen: <span className="break-all">{dest}</span></p>}
            </div>
            <label className="flex items-start gap-2.5 text-[14px]"><input type="checkbox" name="export-csv" checked={csv} onChange={(e) => setCsv(e.target.checked)} className="mt-0.5 h-4 w-4 accent-[var(--color-ink)]" />
              <span><span className="block font-medium">Also write labels.csv</span><span className="block text-[13px] text-ink-dim">A list of every new file name, its class and where it came from.</span></span></label>
            <LabelsBox on={labels} set={setLabels} />
            <p className="text-[13px] text-ink-dim">{mode === "move" ? "The pictures leave their old folder." : "The originals stay where they are and copies appear in the new folders."} Nothing is overwritten. You can undo it.</p>
          </>) : <p className="text-[13px] text-ink-dim">The pictures are packed into one ZIP and downloaded to this computer, with one folder per class and labels.csv. Nothing on the server changes.</p>}
        </>)}
        {err && <p role="alert" className="text-[14px] text-danger">{err}</p>}
      </div>
      <div className="flex justify-end gap-2 border-t border-line p-3">
        <Btn variant="ghost" onClick={p.onClose}>Cancel</Btn>
        {p.isHost
          ? <Btn variant="primary" disabled={!dest || busy || !plan.length} icon={mode === "move" ? <FolderInput size={15} /> : <Copy size={15} />} onClick={() => void run()}>{busy ? `Working… ${prog} of ${plan.length}` : `${verb} ${plural(total, "picture", "pictures")}`}</Btn>
          : <Btn variant="primary" disabled={busy || !plan.length} icon={<Copy size={15} />} onClick={() => void zip()}>{busy ? "Making the ZIP…" : `Download ZIP (${plural(total, "picture", "pictures")})`}</Btn>}
      </div>
    </Modal>
  );
}
