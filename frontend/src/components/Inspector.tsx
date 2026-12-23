import { Check, Clipboard, Loader2, Maximize2, PanelRightClose } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../services/api";
import { bytes, dims, mpix, ratio, when } from "../services/format";
import type { ImageInfo, ImageItem, Root } from "../types";
import type { DupGroup } from "../types";
import { Btn, Field, IconBtn, Section } from "./ui";
import { Thumb } from "./Thumb";

function CopyBtn({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <IconBtn label={done ? "Copied" : label} onClick={() => { navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1400); }).catch(() => {}); }} className="!h-6 !w-6">
      {done ? <Check size={13} /> : <Clipboard size={13} />}
    </IconBtn>
  );
}

export function Inspector({ item, selectedCount, dup, onOpenLightbox, onClose, onClearSelection }: { item: ImageItem | null; dup: { scanned: boolean; group: DupGroup | null; isKeep: boolean; onReview: () => void }; selectedCount: number; roots: Root[]; onOpenLightbox: () => void; onClose: () => void; onClearSelection: () => void }) {
  const [info, setInfo] = useState<ImageInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { setInfo(null); setErr(null); setBusy(false); }, [item?.path, item?.mtime_ns]);
  const computeHash = async () => {
    if (!item) return; setBusy(true); setErr(null);
    try { setInfo(await api.info(item.path)); } catch (e) { setErr(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  return (
    <aside aria-label="Inspector" className="flex w-[300px] shrink-0 flex-col border-l border-line bg-panel">
      <div className="flex h-14 shrink-0 items-center justify-between px-4">
        <h2 className="text-[16px]">Inspector</h2>
        <IconBtn label="Hide inspector" kbd="I" onClick={onClose}><PanelRightClose size={16} /></IconBtn>
      </div>
      {!item ? (
        <div className="px-4 pt-1 text-ink-dim">
          {selectedCount > 0 ? (
            <div className="rounded-md border border-line bg-card p-3"><div className="text-[16px] font-semibold text-ink"><span className="tabular">{selectedCount.toLocaleString()}</span> images selected</div>
              <p className="mt-1">Click one image to inspect it.</p><Btn className="mt-3" size="sm" onClick={onClearSelection}>Clear selection</Btn></div>
          ) : <p>Select an image to see its details here. Double-click an image to open it at full size.</p>}
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-auto [overscroll-behavior:contain]">
          <div className="px-4 pb-3">
            <button type="button" onClick={onOpenLightbox} aria-label={`Open ${item.name} at full size`} className="t-colors group relative block h-[220px] w-full overflow-hidden rounded-md border border-line bg-mat hover:border-line-strong">
              <Thumb item={item} px={720} className="absolute inset-0 h-full w-full p-3" />
              <span className="t-colors absolute right-2 bottom-2 flex items-center gap-1.5 rounded-xs bg-canvas/80 px-2 py-1 text-[13px] text-ink opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"><Maximize2 size={12} aria-hidden="true" />Full size</span>
            </button>
            <h3 translate="no" className="mono mt-3 text-[14px] leading-snug font-medium [overflow-wrap:anywhere]">{item.name}</h3>
            <div className="mt-1 flex items-start gap-1">
              <p translate="no" className="mono min-w-0 flex-1 text-[13px] leading-snug text-ink-dim [overflow-wrap:anywhere]">{item.dir}</p>
              <CopyBtn text={item.path} label="Copy full path" />
            </div>
          </div>
          <Section title="Details"><dl>
            <Field k="Size">{bytes(item.size)} <span className="text-ink-dim">({item.size.toLocaleString()}&nbsp;B)</span></Field>
            <Field k="Type">{item.format ?? item.ext.toUpperCase()}</Field>
            <Field k="Modified">{when(item.mtime_ns)}</Field>
          </dl></Section>
          <Section title="Image"><dl>
            <Field k="Resolution">{dims(item.width, item.height)}</Field>
            <Field k="Megapixels">{mpix(item.width, item.height)}</Field>
            <Field k="Aspect">{ratio(item.width, item.height)}</Field>
            {item.error && <Field k="Problem"><span className="text-warn">{item.error}</span></Field>}
          </dl></Section>
          <Section title="Fingerprints" right={!info && !busy ? <Btn size="sm" variant="ghost" onClick={computeHash}>Compute SHA-256</Btn> : busy ? <span role="status" className="flex items-center gap-1.5 text-ink-dim"><Loader2 size={13} className="animate-spin" aria-hidden="true" />Computing…</span> : null}>
            <dl>
              <Field k="SHA-256" mono>{info?.sha256 ? <span className="flex items-start gap-1"><span className="min-w-0 flex-1">{info.sha256}</span><CopyBtn text={info.sha256} label="Copy SHA-256" /></span> : <span className="text-ink-dim">Not computed</span>}</Field>
            </dl>
            {err && <p role="alert" className="mt-1 text-danger">{err}</p>}
          </Section>
          {dup.scanned && <Section title="Duplicates">
            {!dup.group ? <p className="text-ink-dim">No duplicates found for this image.</p>
              : (<div className="space-y-2">
                  <dl className="space-y-1">
                    <Field k="Method">{dup.group.method === "exact" ? "Exact (SHA-256)" : "Similar (perceptual hash)"}</Field>
                    <Field k="Similarity">{`${Math.round(dup.group.similarity)}%`}</Field>
                    <Field k="In group">{`${dup.group.members.length} images`}</Field>
                    <Field k="Role">{dup.isKeep ? "Suggested keep" : "Extra copy"}</Field>
                  </dl>
                  <button type="button" onClick={dup.onReview} className="t-colors text-[14px] font-medium text-focus underline-offset-2 hover:underline">Review this group</button>
                </div>)}
          </Section>}
        </div>
      )}
    </aside>
  );
}
