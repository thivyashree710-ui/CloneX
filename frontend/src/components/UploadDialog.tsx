import { useEffect, useRef, useState } from "react";
import { api, ApiError } from "../services/api";
import { Btn, Modal } from "./ui";
import { bytes as fmtBytes } from "../services/format";
import { uploadBaseKey } from "../services/netpath";

export interface LocalPick { name: string; files: { file: File; rel: string }[] }

/** Copies the pictures from a folder on the visitor's own computer to the server, with a progress bar. The visitor's files are only read. */
export function UploadDialog({ pick, onClose, onDone }: { pick: LocalPick; onClose: () => void; onDone: (path: string, session: string) => void }) {
  const total = pick.files.reduce((n, f) => n + f.file.size, 0);
  const [phase, setPhase] = useState<"ask" | "run" | "error">("ask");
  const [done, setDone] = useState(0), [bytes, setBytes] = useState(0), [failed, setFailed] = useState(0), [msg, setMsg] = useState("");
  const [base, setBase] = useState("");
  const abort = useRef<AbortController | null>(null);
  const sid = useRef<string | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const start = async () => {
    setPhase("run"); setDone(0); setBytes(0); setFailed(0); setMsg("");
    const ac = new AbortController(); abort.current = ac;
    let ok = 0, bad = 0, sent = 0, next = 0, firstErr = "";
    try {
      const s = await api.uploadStart(pick.name, pick.files.length, total);
      sid.current = s.session;
      const worker = async () => {
        while (!ac.signal.aborted) {
          const i = next++; if (i >= pick.files.length) return;
          const f = pick.files[i];
          try { await api.uploadFile(s.session, f.rel, f.file, ac.signal); ok++; sent += f.file.size; }
          catch (e) {
            if (ac.signal.aborted) return;
            bad++; if (!firstErr) firstErr = e instanceof ApiError ? e.message : "the connection was lost";
            if (e instanceof ApiError && (e.status === 507 || e.status === 404)) { ac.abort(); firstErr = e.message; }
          }
          setDone(ok + bad); setBytes(sent); setFailed(bad);
        }
      };
      await Promise.all([worker(), worker(), worker(), worker()]);
      if (ac.signal.aborted) throw new Error(firstErr || "Stopped");
      if (ok === 0) throw new Error(firstErr || "No picture could be copied");
      if (base.trim()) { try { localStorage.setItem(uploadBaseKey(s.session), base.trim()); } catch { /* private mode */ } }   // so Copy path can give the path on THIS computer
      onDone(s.path, s.session);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e)); setPhase("error");
      if (sid.current) void api.uploadRemove(sid.current).catch(() => {});        // do not leave a half copy behind
    }
  };
  const stop = () => { abort.current?.abort(); };
  const pct = pick.files.length ? Math.round((done / pick.files.length) * 100) : 0;

  return (
    <Modal title="Open a folder from this computer" onClose={phase === "run" ? stop : onClose} width={480}>
      {phase === "ask" && <>
        <p className="text-[14px]"><b className="font-semibold">{pick.name}</b> has <b className="font-semibold">{pick.files.length.toLocaleString()}</b> {pick.files.length === 1 ? "picture" : "pictures"} ({fmtBytes(total)}).</p>
        <p className="mt-2 text-[14px] text-ink-dim">They are copied over your local network to the computer that runs Duplicate Finder, and checked there for duplicates. Your own files are only read: nothing in your folder is changed or deleted.</p>
        <label className="mt-3 block text-[14px]"><span className="font-medium">Where is this folder on your computer? (optional)</span>
          <input type="text" name="folder-path-here" value={base} onChange={(e) => setBase(e.target.value)} placeholder="for example D:\\Pictures\\bus" spellCheck={false} autoComplete="off"
            className="mono mt-1 h-8 w-full rounded-sm border border-line bg-canvas px-2 text-[13px]" />
          <span className="mt-1 block text-[13px] text-ink-dim">A web page cannot see this. If you type it, Copy path gives the full path of each picture on your computer.</span></label>
        <div className="mt-5 flex justify-end gap-2"><Btn variant="ghost" onClick={onClose}>Cancel</Btn><Btn variant="primary" onClick={() => void start()}>Copy and check</Btn></div>
      </>}
      {phase === "run" && <>
        <p className="text-[14px]">Copying {pick.name}…</p>
        <div className="mt-3 h-2 overflow-hidden rounded-full bg-line" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><div className="h-full bg-accent transition-[width]" style={{ width: `${pct}%` }} /></div>
        <p className="tabular mt-2 text-[13px] text-ink-dim">{done.toLocaleString()} of {pick.files.length.toLocaleString()} pictures · {fmtBytes(bytes)} of {fmtBytes(total)}{failed ? ` · ${failed} could not be copied` : ""}</p>
        <div className="mt-5 flex justify-end"><Btn variant="secondary" onClick={stop}>Stop</Btn></div>
      </>}
      {phase === "error" && <>
        <p className="text-[14px] text-danger">The folder could not be opened.</p>
        <p className="mt-1 text-[14px] text-ink-dim">{msg}</p>
        <div className="mt-5 flex justify-end gap-2"><Btn variant="ghost" onClick={onClose}>Close</Btn><Btn variant="primary" onClick={() => void start()}>Try again</Btn></div>
      </>}
    </Modal>
  );
}
