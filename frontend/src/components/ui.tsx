import { Check, ChevronDown } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";

/* ---------- Tooltip: shows on hover (after a short delay) and on keyboard focus; never blocks the pointer ---------- */
export function Tip({ label, kbd, children, side = "bottom" }: { label: string; kbd?: string; children: ReactNode; side?: "bottom" | "top" | "right" }) {
  const pos = side === "top" ? "bottom-full mb-1.5 left-1/2 -translate-x-1/2" : side === "right" ? "left-full ml-2 top-1/2 -translate-y-1/2" : "top-full mt-1.5 left-1/2 -translate-x-1/2";
  return (
    <span className="group/tip relative inline-flex">
      {children}
      <span role="tooltip" className={`pointer-events-none absolute z-50 flex items-center gap-1.5 whitespace-nowrap rounded-sm border border-line bg-canvas px-2 py-1 text-[13px] text-ink opacity-0 shadow-[var(--shadow-pop)] transition-opacity duration-100 group-hover/tip:opacity-100 group-hover/tip:delay-500 group-focus-within/tip:opacity-100 ${pos}`}>
        {label}{kbd && <kbd>{kbd}</kbd>}
      </span>
    </span>
  );
}

/* ---------- Buttons ---------- */
type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { icon?: ReactNode; variant?: "primary" | "secondary" | "ghost" | "danger"; size?: "sm" | "md" };
export function Btn({ icon, variant = "secondary", size = "md", children, className = "", ...p }: BtnProps) {
  const v = {
    primary: "bg-accent text-on-accent hover:bg-[color-mix(in_srgb,var(--color-accent)_86%,white)] font-semibold shadow-[0_8px_22px_-10px_var(--color-accent)]",
    secondary: "border border-line bg-card text-ink hover:bg-card-hi hover:border-line-strong",
    ghost: "text-ink-dim hover:bg-card hover:text-ink",
    danger: "border border-line bg-card text-danger hover:bg-card-hi",
  }[variant];
  return (
    <button type="button" {...p} className={`t-colors t-press inline-flex shrink-0 items-center justify-center gap-2 rounded-sm font-medium whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent ${size === "sm" ? "h-7 px-2.5 text-[13px]" : "h-8 px-3 text-[14px]"} ${v} ${className}`}>
      {icon && <span aria-hidden="true" className="flex">{icon}</span>}{children}
    </button>
  );
}

export function IconBtn({ label, tip, kbd, active, danger, children, className = "", ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; tip?: string; kbd?: string; active?: boolean; danger?: boolean }) {
  return (
    <Tip label={tip ?? label} kbd={kbd}>
      <button type="button" aria-label={label} aria-pressed={active} {...p}
        className={`t-colors t-press inline-flex h-8 w-8 items-center justify-center rounded-sm disabled:cursor-not-allowed disabled:opacity-40 ${active ? "bg-card-hi text-ink" : danger ? "text-ink-dim hover:bg-card hover:text-danger" : "text-ink-dim hover:bg-card hover:text-ink"} ${className}`}>
        <span aria-hidden="true" className="flex">{children}</span>
      </button>
    </Tip>
  );
}

/* ---------- Menu (popover with roving arrow-key focus) ---------- */
export function Menu({ label, icon, text, align = "left", width = 220, children, badge }: { label: string; icon?: ReactNode; text?: string; align?: "left" | "right"; width?: number; children: ReactNode | ((close: () => void) => ReactNode); badge?: string | number | null }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useEffect(() => {
    if (!open) return;
    const items = () => Array.from(root.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([disabled])') ?? []);
    items()[0]?.focus();
    const down = (e: MouseEvent) => { if (root.current && !root.current.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); setOpen(false); trigger.current?.focus(); }
      else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault(); const l = items(); if (!l.length) return;
        const i = l.indexOf(document.activeElement as HTMLElement); l[(i + (e.key === "ArrowDown" ? 1 : -1) + l.length) % l.length]?.focus();
      }
    };
    document.addEventListener("mousedown", down); document.addEventListener("keydown", key, true);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key, true); };
  }, [open]);
  const btn = (
    <button ref={trigger} type="button" aria-haspopup="menu" aria-expanded={open} aria-label={label} onClick={() => setOpen((o) => !o)}
      className={`t-colors t-press inline-flex h-8 items-center gap-1.5 rounded-sm px-2 ${open ? "bg-card-hi text-ink" : "text-ink-dim hover:bg-card hover:text-ink"}`}>
      {icon && <span aria-hidden="true" className="flex">{icon}</span>}
      {text && <span className="hidden text-[14px] font-medium @min-[860px]:inline">{text}</span>}
      {badge ? <span className="tabular rounded-xs bg-ink px-1 text-[13px] font-semibold text-canvas">{badge}</span> : null}
      <ChevronDown size={13} aria-hidden="true" className="opacity-70" />
    </button>
  );
  return (
    <div ref={root} className="relative">
      {open ? btn : <Tip label={label}>{btn}</Tip>}
      {open && (
        <div role="menu" aria-label={label} style={{ width }} className={`anim-pop absolute top-full z-40 mt-1 max-h-[70vh] overflow-auto rounded-md border border-line bg-panel p-1 shadow-[var(--shadow-pop)] ${align === "right" ? "right-0" : "left-0"}`}>
          {typeof children === "function" ? children(close) : children}
        </div>
      )}
    </div>
  );
}

export function MenuItem({ icon, children, checked, onSelect, disabled, hint, role = "menuitem", danger }: { icon?: ReactNode; children: ReactNode; checked?: boolean; onSelect?: () => void; disabled?: boolean; hint?: string; role?: "menuitem" | "menuitemradio" | "menuitemcheckbox"; danger?: boolean }) {
  return (
    <button type="button" role={role} aria-checked={role === "menuitem" ? undefined : !!checked} disabled={disabled} onClick={onSelect}
      className={`t-colors flex h-8 w-full items-center gap-2.5 rounded-xs px-2 text-left text-[14px] hover:bg-card-hi focus-visible:bg-card-hi disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent ${danger ? "text-danger" : "text-ink"}`}>
      <span aria-hidden="true" className="flex w-4 justify-center text-ink-dim">{role === "menuitem" ? icon : checked ? <Check size={14} /> : null}</span>
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {hint && <span className="text-[13px] text-ink-faint">{hint}</span>}
    </button>
  );
}
export const MenuLabel = ({ children }: { children: ReactNode }) => <div className="px-2 pt-2 pb-1 text-[13px] font-medium text-ink-dim">{children}</div>;
export const MenuSep = () => <div role="separator" className="my-1 h-px bg-line" />;

/* ---------- Segmented control ---------- */
export function Segmented<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: { value: T; label: string; icon: ReactNode }[]; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex rounded-sm border border-line bg-panel p-0.5">
      {options.map((o) => (
        <Tip key={o.value} label={o.label}>
          <button type="button" role="radio" aria-checked={value === o.value} aria-label={o.label} onClick={() => onChange(o.value)}
            className={`t-colors flex h-6 w-7 items-center justify-center rounded-xs ${value === o.value ? "bg-card-hi text-ink" : "text-ink-dim hover:text-ink"}`}><span aria-hidden="true" className="flex">{o.icon}</span></button>
        </Tip>
      ))}
    </div>
  );
}

/* ---------- Layout bits ---------- */
export function Section({ title, children, right }: { title: string; children: ReactNode; right?: ReactNode }) {
  return (
    <section className="border-t border-line px-4 py-3">
      <div className="mb-2 flex items-center justify-between"><h3 className="text-[14px] font-semibold text-ink">{title}</h3>{right}</div>
      {children}
    </section>
  );
}

export function Field({ k, children, mono }: { k: string; children: ReactNode; mono?: boolean }) {
  return (
    <div className="grid grid-cols-[84px_minmax(0,1fr)] gap-x-2 py-[3px]">
      <dt className="text-ink-dim">{k}</dt>
      <dd className={`min-w-0 [overflow-wrap:anywhere] text-ink ${mono ? "mono" : ""}`}>{children}</dd>
    </div>
  );
}

export function Modal({ title, onClose, children, width = 560 }: { title: string; onClose: () => void; children: ReactNode; width?: number }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };   // first in line, so the page behind never also sees this Esc
    document.addEventListener("keydown", h, true); return () => document.removeEventListener("keydown", h, true);
  }, [onClose]);
  return (
    <div className="anim-fade fixed inset-0 z-40 flex items-center justify-center bg-ink/40 backdrop-blur-[2px] [overscroll-behavior:contain]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={title} style={{ width }} className="anim-pop flex max-h-[82vh] max-w-[94vw] flex-col rounded-lg border border-line bg-panel shadow-[var(--shadow-pop)]">
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <h2 className="text-[16px]">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close dialog" className="t-colors flex h-7 w-7 items-center justify-center rounded-sm text-ink-dim hover:bg-card hover:text-ink"><span aria-hidden="true">✕</span></button>
        </div>
        {children}
      </div>
    </div>
  );
}
