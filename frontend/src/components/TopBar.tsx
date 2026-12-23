import { Search, X } from "lucide-react";

/** The bar above every page: a search box and a note that the work stays on this computer. */
export function TopBar({ search, setSearch, searchLabel, searchEnabled, local }:
  { search: string; setSearch: (v: string) => void; searchLabel: string; searchEnabled: boolean; local: boolean }) {
  return (
    <header className="flex h-[62px] shrink-0 items-stretch gap-6 border-b border-line bg-side px-7">
      <div className="ml-auto flex items-center gap-4">
        <label className={`t-colors flex h-10 w-[350px] max-w-[34vw] items-center gap-2.5 rounded-lg border border-line-strong bg-canvas px-3.5 focus-within:border-ink-dim ${searchEnabled ? "" : "opacity-50"}`}>
          <Search size={18} aria-hidden="true" className="shrink-0 text-ink-dim" />
          <input type="search" name="top-search" autoComplete="off" spellCheck={false} disabled={!searchEnabled} value={search} onChange={(e) => setSearch(e.target.value)}
            placeholder={searchLabel} aria-label={searchLabel} className="min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-ink-dim [&::-webkit-search-cancel-button]:hidden" />
          {search && <button type="button" aria-label="Clear search" onClick={() => setSearch("")} className="text-ink-dim hover:text-ink"><X size={14} aria-hidden="true" /></button>}
        </label>
        <span className="flex h-9 items-center gap-2 rounded-full bg-card-hi px-4 text-[14px] text-ink-dim"><span aria-hidden="true" className="h-2 w-2 rounded-full bg-ok" />{local ? "Working on this PC only" : "Files stay on the main computer"}</span>
      </div>
    </header>
  );
}
