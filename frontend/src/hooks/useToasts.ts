import { useCallback, useState } from "react";
export interface Toast { id: number; kind: "ok" | "error" | "info"; text: string }
let n = 0;
export function useToasts() {
  const [toasts, set] = useState<Toast[]>([]);
  const push = useCallback((kind: Toast["kind"], text: string) => {
    const id = ++n;
    set((t) => [...t.slice(-3), { id, kind, text }]);
    setTimeout(() => set((t) => t.filter((x) => x.id !== id)), kind === "error" ? 7000 : kind === "info" ? 5500 : 3500);
  }, []);
  const dismiss = useCallback((id: number) => set((t) => t.filter((x) => x.id !== id)), []);
  return { toasts, push, dismiss };
}
