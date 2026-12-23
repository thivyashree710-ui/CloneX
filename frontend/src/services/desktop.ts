/** Things only the desktop app can do. In a normal browser every function here quietly does nothing, so the same page runs in both.
 *  The Windows app (Electron) puts `window.cloneX` into the page (see desktop-win/preload.js). The older Tauri shell puts `window.__TAURI__`. */
type Win = { minimize(): Promise<void>; toggleMaximize(): Promise<void>; close(): Promise<void>; isMaximized(): Promise<boolean> };
type CloneX = { win: Win; pickFolder(title: string, startIn?: string | null): Promise<string | null> };
type TauriGlobal = { window?: { getCurrentWindow(): Win }; dialog?: { open(o: Record<string, unknown>): Promise<string | string[] | null> } };

const electron = (): CloneX | undefined => (window as unknown as { cloneX?: CloneX }).cloneX;
const tauri = (): TauriGlobal | undefined => (window as unknown as { __TAURI__?: TauriGlobal }).__TAURI__;

export const inDesktop = (): boolean => !!electron()?.win || !!tauri()?.window;
export const desktopOS = (): "windows" | "linux" | "mac" => (/Windows/i.test(navigator.userAgent) ? "windows" : /Mac/i.test(navigator.userAgent) ? "mac" : "linux");
export const appWindow = (): Win | null => electron()?.win ?? tauri()?.window?.getCurrentWindow() ?? null;

/** The system's own folder chooser. Resolves to the folder path, or null if the person cancelled. */
export async function pickFolderNative(title: string, startIn?: string | null): Promise<string | null> {
  const e = electron();
  if (e) return (await e.pickFolder(title, startIn ?? null)) ?? null;
  const open = tauri()?.dialog?.open; if (!open) return null;
  const r = await open({ directory: true, multiple: false, title, ...(startIn ? { defaultPath: startIn } : {}) });
  return typeof r === "string" ? r : null;
}
