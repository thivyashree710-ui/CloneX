/** Filename that never wraps: the start truncates with an ellipsis but the distinguishing tail (last characters + extension) always stays visible. */
export function FileName({ name, className = "", tail = 11 }: { name: string; className?: string; tail?: number }) {
  const dot = name.lastIndexOf(".");
  const base = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : "";
  const keep = Math.min(tail, Math.max(0, base.length - 6));
  const head = base.slice(0, base.length - keep);
  const end = base.slice(base.length - keep) + ext;
  return (
    <span title={name} translate="no" className={`flex min-w-0 ${className}`}>
      <span className="truncate">{head}</span><span className="shrink-0">{end}</span>
    </span>
  );
}
