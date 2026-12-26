import type { BarMenu } from "./TitleBar";
import type { Sensitivity } from "../types";
import type { ThemeChoice } from "../services/theme";

/** Everything the menu bar needs from the workspace. Each item calls the same function as its keyboard shortcut or button, so the menus add no new behaviour of their own. */
export interface MenuCtx {
  hasFolder: boolean; mode: "gallery" | "duplicates" | "grouped"; scanning: boolean; hasGroups: boolean; hasSelection: boolean;
  sensitivity: Sensitivity; recursive: boolean; apart: boolean; hideDone: boolean; inspectorOpen: boolean; theme: ThemeChoice;
  recent: { label: string; open: () => void }[];
  openFolder: () => void; goHome: () => void; refresh: () => void; exit: () => void;
  undo: () => void; cut: () => void; copy: () => void; paste: () => void; selectAll: () => void; clearSelection: () => void;
  setMode: (m: "gallery" | "duplicates") => void; compare: () => void; toggleInspector: () => void; setTheme: (t: ThemeChoice) => void;
  zoomIn: () => void; zoomOut: () => void; zoomReset: () => void; shortcuts: () => void;
  scan: () => void; stopScan: () => void; setSensitivity: (s: Sensitivity) => void; autoSelect: () => void; deleteAllCopies: () => void;
  moveFiles: () => void; deleteFiles: () => void; rename: () => void; newFolder: () => void;
  toggleRecursive: () => void; toggleApart: () => void; toggleHideDone: () => void; settings: () => void; about: () => void;
}

const LEVELS: [Sensitivity, string][] = [["strict", "Strict"], ["balanced", "Normal"], ["loose", "Loose"], ["samevehicle", "Same vehicle"], ["modelfree", "Type + same vehicle"], ["vehicle", "By class"], ["everything", "Everything"], ["label", "Labelling"]];

export function buildMenus(c: MenuCtx): BarMenu[] {
  const dup = c.mode === "duplicates";
  return [
    { label: "File", items: [
      { label: "Home", onClick: c.goHome, disabled: !c.hasFolder },
      { label: "Open folder…", kbd: "Ctrl+O", onClick: c.openFolder },
      ...(c.recent.length ? [{ divider: true }, ...c.recent.map((r) => ({ label: r.label, onClick: r.open }))] : []),
      { divider: true },
      { label: "Refresh", kbd: "F5", onClick: c.refresh, disabled: !c.hasFolder },
      { divider: true },
      { label: "Exit", onClick: c.exit }] },
    { label: "Edit", items: [
      { label: "Undo", kbd: "Ctrl+Z", onClick: c.undo },
      { divider: true },
      { label: "Cut", kbd: "Ctrl+X", onClick: c.cut, disabled: !c.hasSelection },
      { label: "Copy", kbd: "Ctrl+C", onClick: c.copy, disabled: !c.hasSelection },
      { label: "Paste", kbd: "Ctrl+V", onClick: c.paste, disabled: !c.hasFolder },
      { divider: true },
      { label: "Select all", kbd: "Ctrl+A", onClick: c.selectAll, disabled: !c.hasFolder },
      { label: "Clear selection", kbd: "Esc", onClick: c.clearSelection, disabled: !c.hasSelection }] },
    { label: "View", items: [
      { label: "Gallery", checked: c.mode === "gallery", onClick: () => c.setMode("gallery"), disabled: !c.hasFolder },
      { label: "Duplicates", checked: dup, onClick: () => c.setMode("duplicates"), disabled: !c.hasFolder },
      { divider: true },
      { label: "Compare two pictures", kbd: "C", onClick: c.compare, disabled: !dup || !c.hasGroups },
      { label: "Inspector", kbd: "I", checked: c.inspectorOpen, onClick: c.toggleInspector },
      { divider: true },
      { label: "Paper theme (light)", checked: c.theme === "light", onClick: () => c.setTheme("light") },
      { label: "Darkroom theme (dark)", checked: c.theme === "dark", onClick: () => c.setTheme("dark") },
      { label: "Match this computer", checked: c.theme === "system", onClick: () => c.setTheme("system") },
      { divider: true },
      { label: "Zoom in", onClick: c.zoomIn }, { label: "Zoom out", onClick: c.zoomOut }, { label: "Actual size", onClick: c.zoomReset }] },
    { label: "Tools", items: [
      { label: dup && c.hasGroups ? "Scan again" : "Start scan", onClick: c.scan, disabled: !c.hasFolder || c.scanning },
      { label: "Stop scan", onClick: c.stopScan, disabled: !c.scanning },
      { divider: true },
      ...LEVELS.map(([v, name]) => ({ label: `Match: ${name}`, checked: c.sensitivity === v, onClick: () => c.setSensitivity(v), disabled: c.scanning })),
      { divider: true },
      { label: "Auto-select the extra copies", onClick: c.autoSelect, disabled: !dup || !c.hasGroups },
      { label: "Delete all extra copies…", onClick: c.deleteAllCopies, disabled: !dup || !c.hasGroups }] },
    { label: "Actions", items: [
      { label: "Move or copy…", onClick: c.moveFiles, disabled: !c.hasSelection },
      { label: "Delete…", kbd: "Del", onClick: c.deleteFiles, disabled: !c.hasSelection },
      { label: "Rename…", kbd: "F2", onClick: c.rename, disabled: !c.hasSelection },
      { divider: true },
      { label: "New folder…", kbd: "Ctrl+Shift+N", onClick: c.newFolder, disabled: !c.hasFolder }] },
    { label: "Options", items: [
      { label: "Include subfolders", checked: c.recursive, onClick: c.toggleRecursive },
      { label: "Keep folders apart", checked: c.apart, onClick: c.toggleApart },
      { label: "Hide groups marked done", checked: c.hideDone, onClick: c.toggleHideDone },
      { divider: true },
      { label: "Settings…", onClick: c.settings }] },
    { label: "Help", items: [
      { label: "Keyboard shortcuts", kbd: "?", onClick: c.shortcuts },
      { label: "About CloneX", onClick: c.about }] },
  ];
}
