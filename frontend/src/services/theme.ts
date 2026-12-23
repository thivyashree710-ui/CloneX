import { useSyncExternalStore } from "react";

export type ThemeChoice = "light" | "dark" | "system";
const KEY = "dif.theme";
const subs = new Set<() => void>();
const media = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;

export function getChoice(): ThemeChoice {
  try { const v = JSON.parse(localStorage.getItem(KEY) || '"light"'); return v === "dark" || v === "system" ? v : "light"; } catch { return "light"; }
}
export const resolved = (c: ThemeChoice = getChoice()): "light" | "dark" => (c === "system" ? (media?.matches ? "dark" : "light") : c);
function apply() {
  const r = resolved();
  document.documentElement.dataset.theme = r;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", r === "dark" ? "#0f0f10" : "#f2f2f3");
  subs.forEach((f) => f());
}
export function setChoice(c: ThemeChoice) { try { localStorage.setItem(KEY, JSON.stringify(c)); } catch { /* private mode */ } apply(); }
media?.addEventListener("change", () => { if (getChoice() === "system") apply(); });

/** [what the user picked, what is showing now, setter] */
export function useTheme(): [ThemeChoice, "light" | "dark", (c: ThemeChoice) => void] {
  const choice = useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, getChoice, () => "light" as ThemeChoice);
  return [choice, resolved(choice), setChoice];
}
