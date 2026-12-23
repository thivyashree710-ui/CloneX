import { useState } from "react";
import { Btn, Modal } from "./ui";

/** Ask for one short name (a new group, a new folder, a rename). */
export function NameDialog(p: { title: string; label: string; initial?: string; action: string; onOk: (name: string) => void; onClose: () => void }) {
  const [v, setV] = useState(p.initial ?? "");
  const ok = () => { if (v.trim()) { p.onOk(v.trim()); p.onClose(); } };
  return (
    <Modal title={p.title} onClose={p.onClose} width={420}>
      <div className="p-4">
        <label className="block text-[14px]"><span className="mb-1 block font-semibold">{p.label}</span>
          <input autoFocus name="name" value={v} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); ok(); } }} maxLength={80} autoComplete="off" spellCheck={false}
            className="t-colors h-9 w-full rounded-sm border border-line bg-canvas px-2.5 text-[14px] outline-none focus:border-focus" /></label>
      </div>
      <div className="flex justify-end gap-2 border-t border-line p-3"><Btn variant="ghost" onClick={p.onClose}>Cancel</Btn><Btn variant="primary" disabled={!v.trim()} onClick={ok}>{p.action}</Btn></div>
    </Modal>
  );
}
