import { AlertTriangle, CheckCircle2, Info } from "lucide-react";
import type { Toast } from "../hooks/useToasts";

export function Toasts({ toasts, dismiss }: { toasts: Toast[]; dismiss: (id: number) => void }) {
  return (
    <div className="pointer-events-none fixed top-4 left-1/2 z-[60] flex w-[min(560px,92vw)] -translate-x-1/2 flex-col gap-2" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} role="status" className={`anim-toast pointer-events-auto flex items-start gap-3 rounded-md border border-l-4 bg-panel px-4 py-3 text-[15px] shadow-[var(--shadow-pop)] ${t.kind === "error" ? "border-danger" : t.kind === "ok" ? "border-ok" : "border-accent"}`}>
          <span aria-hidden="true" className="mt-0.5 shrink-0">{t.kind === "error" ? <AlertTriangle size={18} className="text-danger" /> : t.kind === "ok" ? <CheckCircle2 size={18} className="text-ok" /> : <Info size={18} className="text-ink-dim" />}</span>
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{t.text}</span>
          <button type="button" aria-label="Dismiss message" onClick={() => dismiss(t.id)} className="t-colors -mr-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-xs text-ink-dim hover:bg-card hover:text-ink"><span aria-hidden="true">✕</span></button>
        </div>
      ))}
    </div>
  );
}
