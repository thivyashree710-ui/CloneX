import { ArrowUp, FolderOpen, Folder, HardDrive, Home, Loader2, Network } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api, type Place, type Places } from "../services/api";
import type { PickerListing } from "../types";
import { Btn, IconBtn, Modal } from "./ui";

function Section({ title, items, current, onGo, icon }: { title: string; items: Place[]; current: string | null; onGo: (p: string) => void; icon: React.ReactNode }) {
  if (!items.length) return null;
  return (
    <div className="mb-3">
      <h3 className="px-2 pb-1 text-[12px] font-medium text-ink-dim">{title}</h3>
      {items.map((it) => (
        <button key={it.path} type="button" title={it.path} onClick={() => onGo(it.path)}
          className={`t-colors flex h-8 w-full items-center gap-2 rounded-sm px-2 text-left text-[14px] ${current === it.path ? "bg-card font-medium text-ink" : "text-ink-dim hover:bg-card hover:text-ink"}`}>
          <span aria-hidden="true" className="shrink-0">{icon}</span><span className="truncate">{it.name}</span>
        </button>))}
    </div>
  );
}

/** Choose a folder from the computer running the app: quick places, drives, and network locations, or type or paste a path (a Windows \\server\share path works too). */
export function OpenFolderDialog({ home, start, onClose, onChoose, onOpenExisting }: { home: string; start: string | null; onClose: () => void; onChoose: (path: string) => Promise<void>; onOpenExisting: (path: string) => void }) {
  const [where, setWhere] = useState<Places | null>(null);
  const [listing, setListing] = useState<PickerListing | null>(null);
  const [typed, setTyped] = useState(start ?? home);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [hidden, setHidden] = useState(false);
  const go = useCallback(async (path: string) => {
    setBusy(true);
    try { const l = await api.pickDirs(path, hidden); setListing(l); setTyped(l.path); setErr(null); }
    catch (e) { setErr(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }, [hidden]);
  useEffect(() => {
    api.places().then((w) => { setWhere(w); if (w.can_add) void go(start ?? w.home ?? home); }).catch(() => { setWhere({ can_add: true, native: false, home, library: [], places: [], drives: [], network: [] }); void go(start ?? home); });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (listing) void go(listing.path); }, [hidden]); // eslint-disable-line react-hooks/exhaustive-deps
  const choose = async () => { if (!listing) return; setBusy(true); try { await onChoose(listing.path); } finally { setBusy(false); } };

  if (where && !where.can_add) {                       // another computer on the network: it may only open folders the Library already has
    return (
      <Modal title="Open folder" onClose={onClose} width={560}>
        <div className="p-4">
          <p className="mb-3 text-ink-dim">New folders can only be added on the computer that runs Duplicate Finder, so nobody on the network can browse its files. Open one of the folders that are already in the Library:</p>
          {where.library.length === 0 && <p className="text-ink-dim">The Library is empty. Add a folder on the main computer first.</p>}
          <div className="max-h-[300px] overflow-auto rounded-sm border border-line bg-canvas p-1.5">
            {where.library.map((p) => (
              <button key={p} type="button" onClick={() => onOpenExisting(p)} className="t-colors flex h-9 w-full items-center gap-2.5 rounded-sm px-2.5 text-left hover:bg-panel"><FolderOpen size={15} aria-hidden="true" className="text-ink-faint" /><span className="truncate" title={p}>{p}</span></button>))}
          </div>
        </div>
        <div className="flex justify-end border-t border-line p-3"><Btn variant="ghost" onClick={onClose}>Close</Btn></div>
      </Modal>
    );
  }
  return (
    <Modal title="Open folder" onClose={onClose} width={820}>
      <div className="flex min-h-0 flex-1">
        <nav aria-label="Places" className="hidden w-[200px] shrink-0 overflow-auto border-r border-line bg-panel p-2 sm:block">
          {!where && <Loader2 size={15} className="m-2 animate-spin text-ink-dim" aria-label="Loading…" />}
          <Section title="Places" items={where?.places ?? []} current={listing?.path ?? null} onGo={go} icon={<Home size={15} />} />
          <Section title="Drives" items={where?.drives ?? []} current={listing?.path ?? null} onGo={go} icon={<HardDrive size={15} />} />
          <Section title="Network" items={where?.network ?? []} current={listing?.path ?? null} onGo={go} icon={<Network size={15} />} />
          {where && !where.network.length && <p className="px-2 text-[12px] leading-snug text-ink-dim">No network folders are connected. In the Files app, open Other Locations and connect (for example smb://10.0.0.2/share). It then shows up here. You can also paste a path like \\10.0.0.2\share\folder above.</p>}
        </nav>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="border-b border-line p-3">
            <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); void go(typed); }}>
              <IconBtn label="Home folder" onClick={() => go(where?.home ?? home)} className="border border-line"><Home size={15} /></IconBtn>
              <IconBtn label="Up one level" disabled={!listing?.parent} onClick={() => listing?.parent && go(listing.parent)} className="border border-line"><ArrowUp size={15} /></IconBtn>
              <input aria-label="Folder path" name="folder-path" autoComplete="off" spellCheck={false} placeholder="Type or paste a folder path" value={typed} onChange={(e) => setTyped(e.target.value)}
                className="mono t-colors h-8 min-w-0 flex-1 rounded-sm border border-line bg-canvas px-2.5 text-[14px] outline-none focus:border-focus focus:ring-1 focus:ring-focus" />
              <Btn type="submit">Go</Btn>
            </form>
            {err && <p role="alert" className="mt-2 text-danger">{err}</p>}
          </div>
          <div className="h-[340px] min-h-0 overflow-auto bg-canvas p-1.5 [overscroll-behavior:contain]" role="list" aria-label="Subfolders">
            {busy && !listing && <div className="flex h-full items-center justify-center"><Loader2 className="animate-spin text-ink-dim" aria-label="Loading…" /></div>}
            {listing?.dirs.length === 0 && <p className="p-3 text-ink-dim">No subfolders here. You can still open this folder.</p>}
            {listing?.dirs.map((d) => (
              <button key={d.path} type="button" role="listitem" onClick={() => go(d.path)} className="t-colors flex h-8 w-full items-center gap-2.5 rounded-sm px-2.5 text-left text-ink hover:bg-panel">
                <Folder size={15} aria-hidden="true" className="text-ink-faint" /><span className="truncate">{d.name}</span></button>
            ))}
          </div>
        </div>
      </div>
      <div className="flex items-center gap-3 border-t border-line p-3">
        <label className="flex items-center gap-2 text-ink-dim select-none"><input type="checkbox" name="show-hidden" checked={hidden} onChange={(e) => setHidden(e.target.checked)} className="accent-[var(--color-ink)]" />Show hidden folders</label>
        <span className="ml-auto" />
        <Btn variant="ghost" onClick={onClose}>Cancel</Btn>
        <Btn variant="primary" disabled={!listing || busy} onClick={choose}>Open this folder</Btn>
      </div>
    </Modal>
  );
}
