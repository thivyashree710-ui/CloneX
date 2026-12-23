import { X } from "lucide-react";
import { useState } from "react";
import { DEFAULT_CLASSES } from "../hooks/useClasses";
import type { Root } from "../types";
import type { NetMap } from "../services/netpath";
import { useTheme, type ThemeChoice } from "../services/theme";
import { Btn, IconBtn, Modal } from "./ui";

const KEYS: [string, string][] = [["Ctrl O", "Open a folder"], ["Ctrl A", "Select all images"], ["Space", "Select or deselect the current image"], ["Enter", "Open the current image full size"], ["Arrow keys", "Move between images"], ["I", "Show or hide the inspector"], ["Esc", "Clear the selection"]];

const THEMES: [ThemeChoice, string, string][] = [["light", "Paper", "Light, for bright rooms"], ["dark", "Darkroom", "Dark, easy on the eyes at night"], ["system", "Match this computer", "Follows the system setting"]];

export function SettingsDialog({ roots, onRemoveRoot, onClose, classes, onSaveClasses, isHost, netMaps, onSaveNetMaps }: { roots: Root[]; onRemoveRoot: (r: Root) => void; onClose: () => void; classes: string[]; onSaveClasses: (list: string[]) => Promise<void>; isHost: boolean; netMaps: NetMap[]; onSaveNetMaps: (m: NetMap[]) => Promise<void> }) {
  const [choice, , setTheme] = useTheme();
  const [text, setText] = useState(classes.join("\n")), [saving, setSaving] = useState(""), [saved, setSaved] = useState(false);
  const [nt, setNt] = useState(netMaps.map((m) => `${m.local} = ${m.network}`).join("\n")), [ntMsg, setNtMsg] = useState("");
  const parsedMaps: NetMap[] = nt.split("\n").map((l) => { const i = l.indexOf("="); return i < 0 ? null : { local: l.slice(0, i).trim(), network: l.slice(i + 1).trim() }; }).filter((m): m is NetMap => !!m && !!m.local && !!m.network);
  const list = text.split("\n").map((x) => x.trim()).filter(Boolean);
  return (
    <Modal title="Settings" onClose={onClose} width={580}>
      <div className="min-h-0 flex-1 overflow-auto p-4 [overscroll-behavior:contain]">
        <h3 className="text-[14px]">Appearance</h3>
        <div role="radiogroup" aria-label="Theme" className="mt-2 mb-6 grid grid-cols-3 gap-2">
          {THEMES.map(([v, name, hint]) => (
            <button key={v} type="button" role="radio" aria-checked={choice === v} onClick={() => setTheme(v)}
              className={`t-colors rounded-md border p-2.5 text-left ${choice === v ? "border-ink bg-card-hi" : "border-line bg-card hover:border-line-strong"}`}>
              <span className="block text-[14px] font-medium">{name}</span><span className="block text-[13px] text-ink-dim">{hint}</span>
            </button>))}
        </div>
        <h3 className="text-[14px]">Classes for labelling</h3>
        <p className="mt-0.5 mb-2 text-ink-dim">One class name per line. They appear as buttons above the groups. Keys 1 to 9 pick the first nine, and Shift + 1 to 9 pick the next nine. Putting pictures in a class gives their group that name.</p>
        <textarea name="class-names" aria-label="Class names, one per line" value={text} onChange={(e) => { setText(e.target.value); setSaved(false); }} rows={9} spellCheck={false} className="mono w-full rounded-md border border-line bg-canvas p-2 text-[13px]" />
        <div className="mt-2 mb-6 flex flex-wrap items-center gap-2">
          <Btn size="sm" variant="primary" disabled={!list.length} onClick={() => { setSaving("Saving…"); onSaveClasses(list).then(() => { setSaved(true); setSaving(""); }).catch((e) => setSaving(e instanceof Error ? e.message : "Could not save")); }}>Save classes</Btn>
          <Btn size="sm" variant="ghost" onClick={() => { setText(DEFAULT_CLASSES.join("\n")); setSaved(false); }}>Use the 18 vehicle classes</Btn>
          <span className="text-ink-dim">{saving || (saved ? "Saved for every computer." : `${list.length} classes`)}</span>
        </div>
        {isHost && <>
          <h3 className="text-[14px]">Network paths for other computers</h3>
          <p className="mt-0.5 mb-2 text-ink-dim">When someone on another computer presses Copy path, they should get a path they can open. Turn the folder into a network share first, then write one line per folder: the folder on this computer, an equals sign, and its network path.</p>
          <textarea name="network-paths" aria-label="Network paths, one per line" value={nt} onChange={(e) => { setNt(e.target.value); setNtMsg(""); }} rows={3} spellCheck={false} placeholder={"/home/user/Downloads = \\\\192.168.1.10\\Downloads"} className="mono w-full rounded-md border border-line bg-canvas p-2 text-[13px]" />
          <div className="mt-2 mb-6 flex flex-wrap items-center gap-2">
            <Btn size="sm" variant="primary" onClick={() => { setNtMsg("Saving…"); onSaveNetMaps(parsedMaps).then(() => setNtMsg("Saved.")).catch((e) => setNtMsg(e instanceof Error ? e.message : "Could not save")); }}>Save network paths</Btn>
            <span className="text-ink-dim">{ntMsg || `${parsedMaps.length} ${parsedMaps.length === 1 ? "folder" : "folders"}`}</span>
          </div>
        </>}
        <h3 className="text-[14px]">Library folders</h3>
        <p className="mt-0.5 mb-2 text-ink-dim">The app can only read and change files inside these folders. Removing one only revokes access. No files are touched.</p>
        <ul className="rounded-md border border-line bg-canvas">
          {roots.length === 0 && <li className="p-3 text-ink-dim">No folders yet.</li>}
          {roots.map((r) => (
            <li key={r.id} className="flex items-center gap-2 border-b border-line px-3 py-2 last:border-0">
              <span className="mono min-w-0 flex-1 truncate text-[13px]" title={r.path}>{r.path}</span>
              {r.exists === false && <span className="text-warn">Missing</span>}
              <IconBtn label={`Remove access to ${r.path}`} tip="Remove access" danger onClick={() => onRemoveRoot(r)} className="!h-6 !w-6"><X size={13} /></IconBtn>
            </li>
          ))}
        </ul>
        <h3 className="mt-6 text-[14px]">Keyboard shortcuts</h3>
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
          {KEYS.map(([k, d]) => <div key={k} className="contents"><dt className="flex gap-1">{k.split(" ").map((x) => <kbd key={x}>{x}</kbd>)}</dt><dd className="text-ink-dim">{d}</dd></div>)}
        </dl>
        <h3 className="mt-6 text-[14px]">About</h3>
        <p className="mt-0.5 text-ink-dim">Runs entirely on this PC (127.0.0.1). Images are never uploaded.</p>
      </div>
    </Modal>
  );
}
