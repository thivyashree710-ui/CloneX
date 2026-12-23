export function bytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const u = ["KB", "MB", "GB", "TB"]; let v = n / 1024, i = 0;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${v >= 100 ? v.toFixed(0) : v.toFixed(1)} ${u[i]}`;
}
export const dims = (w: number | null, h: number | null) => (w && h ? `${w}×${h}` : "—");
export const mpix = (w: number | null, h: number | null) => (w && h ? `${((w * h) / 1e6).toFixed(2)} MP` : "—");
export const when = (ns: number) => new Date(ns / 1e6).toLocaleString(undefined, { year: "numeric", month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit" });
export const baseName = (p: string) => p.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || p;
export function ratio(w: number | null, h: number | null): string {
  if (!w || !h) return "—";
  const g = (a: number, b: number): number => (b ? g(b, a % b) : a);
  const d = g(w, h), a = w / d, b = h / d;
  return a <= 32 && b <= 32 ? `${a}:${b}` : `${(w / h).toFixed(2)}:1`;
}
