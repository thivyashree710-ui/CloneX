import { useState } from "react";
import { CircleHelp, FolderOpen, Home, LayoutGrid, PackageCheck, PanelLeftClose, PanelLeftOpen, Settings } from "lucide-react";
import { LogoMark } from "./Logo";

export type Tab = "home" | "folders" | "duplicates" | "grouped";

const fmt = (n: number) => (n > 999 ? "999+" : String(n));
const KEY = "dif.nav.collapsed";

/** The side bar with words: Home, My folders, Duplicates, Grouped, plus Settings and Help. The button at the top closes it down to icons only (and opens it again). */
export function AppRail({ active, counts, onTab, onSettings, onHelp }:
  { active: Tab; counts: { folders: number; duplicates: number; grouped: number }; onTab: (t: Tab) => void; onSettings: () => void; onHelp: () => void }) {
  const [collapsed, setCollapsed] = useState(() => { try { return localStorage.getItem(KEY) === "1"; } catch { return false; } });
  const toggle = () => setCollapsed((c) => { const n = !c; try { localStorage.setItem(KEY, n ? "1" : "0"); } catch { /* private mode */ } return n; });
  const items: { tab: Tab; label: string; icon: React.ReactNode; n: number }[] = [
    { tab: "home", label: "Home", icon: <Home size={22} strokeWidth={1.7} />, n: 0 },
    { tab: "folders", label: "My folders", icon: <FolderOpen size={22} strokeWidth={1.7} />, n: counts.folders },
    { tab: "duplicates", label: "Duplicates", icon: <LayoutGrid size={22} strokeWidth={1.7} />, n: counts.duplicates },
    { tab: "grouped", label: "Grouped", icon: <PackageCheck size={22} strokeWidth={1.7} />, n: counts.grouped },
  ];
  const row = `t-colors relative flex h-11 items-center rounded-lg text-[16px] text-ink-dim hover:bg-card-hi hover:text-ink ${collapsed ? "w-11 justify-center" : "w-full gap-3 px-3"}`;
  const badge = "tabular rounded-full bg-[#2f2e34] px-1.5 text-center text-[11.5px] leading-[18px] text-white";
  return (
    <nav aria-label="Main" className={`t-colors flex shrink-0 flex-col border-r border-line bg-side py-3 ${collapsed ? "w-[70px] items-center" : "w-[224px] px-3"}`}>
      <div className={`mb-4 flex h-11 items-center ${collapsed ? "flex-col gap-2" : "justify-between pl-1"}`}>
        <button type="button" onClick={() => onTab("home")} aria-label="CloneX: Home" title="CloneX" className="flex items-center gap-2 text-ink"><LogoMark size={26} />{!collapsed && <span className="text-[18px] font-semibold tracking-tight">CloneX</span>}</button>
        {!collapsed && <button type="button" onClick={toggle} aria-label="Close the side bar" title="Close the side bar" className="t-colors flex h-9 w-9 items-center justify-center rounded-lg text-ink-dim hover:bg-card-hi hover:text-ink"><PanelLeftClose size={20} strokeWidth={1.7} /></button>}
      </div>
      {collapsed && <button type="button" onClick={toggle} aria-label="Open the side bar" title="Open the side bar" className={`${row} mb-2`}><PanelLeftOpen size={20} strokeWidth={1.7} /></button>}
      <div className={`flex flex-col gap-1.5 ${collapsed ? "items-center" : ""}`}>
        {items.map((it) => (
          <button key={it.tab} type="button" onClick={() => onTab(it.tab)} title={it.label} aria-label={it.label} aria-current={active === it.tab ? "page" : undefined}
            className={`${row} ${active === it.tab ? "bg-card-hi font-semibold !text-ink" : ""}`}>
            {it.icon}
            {!collapsed && <span className="flex-1 text-left">{it.label}</span>}
            {it.n > 0 && (collapsed ? <span className={`${badge} absolute -top-1.5 -right-2 min-w-[20px]`}>{fmt(it.n)}</span> : <span className={`${badge} min-w-[22px]`}>{fmt(it.n)}</span>)}
          </button>
        ))}
      </div>
      <div className={`mt-auto flex flex-col gap-1.5 ${collapsed ? "items-center" : ""}`}>
        <button type="button" onClick={onSettings} title="Settings" aria-label="Settings" className={row}><Settings size={21} strokeWidth={1.7} />{!collapsed && <span>Settings</span>}</button>
        <button type="button" onClick={onHelp} title="Help and keyboard shortcuts" aria-label="Help" className={row}><CircleHelp size={21} strokeWidth={1.7} />{!collapsed && <span>Help</span>}</button>
      </div>
    </nav>
  );
}
