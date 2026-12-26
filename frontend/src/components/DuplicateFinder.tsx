import { ChevronLeft, FolderInput, FolderTree, Pause, Play, Square, Trash2, ZoomIn, ZoomOut } from "lucide-react";
import { clampThumb, THUMB_BASE, THUMB_MAX, THUMB_MIN } from "./GroupList";
import type { DupGroup, DupMember, DupStage, ImageItem, ScanStatus, Sensitivity } from "../types";
import { Btn, IconBtn } from "./ui";
import { useState } from "react";
import { getScanOpts, setScanOpts } from "../services/scanOpts";

function ExtraOptions({ disabled }: { disabled: boolean }) {
  const [o, setO] = useState(getScanOpts); const set = (n: Partial<typeof o>) => { const v = { ...o, ...n }; setO(v); setScanOpts(v); };
  const num = "w-20 rounded-sm border border-line bg-card px-2 py-1 text-[13px]";
  return (<>
    <label className="flex items-start gap-3"><input type="checkbox" name="scan-rotations" disabled={disabled} checked={o.rotations} onChange={(e) => set({ rotations: e.target.checked })} className="mt-0.5 h-4 w-4 accent-[var(--color-ink)]" />
      <span><span className="block font-medium">Scan for 90° rotations</span><span className="block text-[13px] text-ink-dim">Also match pictures that are turned sideways. Slower, and it can add wrong matches.</span></span></label>
    <div className="flex flex-wrap items-center gap-2 text-[13px]"><span className="font-medium text-[14px]">Only load files</span>
      <label>bigger than <input type="number" min={0} name="scan-min-kb" disabled={disabled} value={o.min_kb} onChange={(e) => set({ min_kb: Math.max(0, +e.target.value || 0) })} className={num} /> KB</label>
      <label>and smaller than <input type="number" min={0} name="scan-max-kb" disabled={disabled} value={o.max_kb} onChange={(e) => set({ max_kb: Math.max(0, +e.target.value || 0) })} className={num} /> KB</label><span className="text-ink-dim">(0 = no limit)</span></div>
  </>);
}

export const asItem = (m: DupMember): ImageItem => ({ path: m.path, name: m.name, dir: m.dir, rel: "", ext: m.ext, size: m.size, mtime_ns: m.mtime_ns, width: m.width, height: m.height, format: null, error: null });
const STAGE_NAME: Record<DupStage, string> = { exact: "Exact copies", hash: "Same picture", pixel: "Shifted or edited", feature: "Same object", deep: "Looks alike", closest: "Closest match" };
export const STAGE_HELP: Record<DupStage, string> = { exact: "Identical file contents (SHA-256)", hash: "Same picture, resized or saved again (hash check)", pixel: "Same picture, shifted or colour-edited (pixel and colour check)",
  feature: "Same object from another crop or zoom (keypoint matching)", deep: "Looks alike (AI check)", closest: "Best guess: the most similar picture left, even though the match is weak" };
export const label = (g: DupGroup) => (g.title ? (g.similarity ? `${g.title} · ${Math.round(g.similarity)}%` : g.title) : g.stage === "exact" ? STAGE_NAME.exact : g.stage === "closest" && g.similarity === 0 ? "Not sure · check one by one" : `${STAGE_NAME[g.stage]} · ${Math.round(g.similarity)}%${g.similarity < 85 ? " · review" : ""}`);
const PHASE: Record<string, string> = { hashing: "Reading pictures", exact: "Checking exact copies", hash: "Comparing look-alikes", pixel: "Checking pixels and colours", feature: "Matching keypoints", deep: "Running the AI check", vehicle: "Checking vehicle types", closest: "Pairing the last pictures" };
const FILTERS: { v: Sensitivity; name: string; text: string }[] = [
  { v: "strict", name: "Strict", text: "Exact copies, resized copies and very close frames." },
  { v: "balanced", name: "Normal", text: "Also the same object from another crop or zoom (keypoint matching)." },
  { v: "loose", name: "Loose", text: "Every method, including an AI check, to find edited copies (brighter, darker, blurred, grey, resized, cropped, flipped) of the same picture. Different pictures are kept apart." },
  { v: "samevehicle", name: "Same vehicle", text: "Loose, plus vehicles that only look like the same one: front, rear or side photos with matching colour and identity score. Sure matches are grouped normally. Doubtful ones are grouped too, marked review, so you can check each group." },
  { v: "modelfree", name: "Type + same vehicle", text: "Groups pictures of the same vehicle using picture measurements only (hashes, colour, edges, keypoint matching), then names and sorts every group by vehicle type (truck, car, bus...). Nothing is left in No match: a picture that matches no group well joins the most similar group of its own vehicle type, and the group title counts these best guesses." },
  { v: "vehicle", name: "By class", text: "One group per main vehicle category (Car, Truck / Lorry, Van / LCV, Auto-rickshaw...). Brand and axle count do not make separate groups. Copies of one picture always share a category. Doubtful pictures are in Review Required." },
  { v: "label", name: "For labelling", text: "Puts pictures of the same kind of vehicle together so you can label a whole group at once. Strong matches first. Pictures that match nothing well go into one \"Not sure\" group at the end." },
  { v: "everything", name: "Everything", text: "Puts every picture with its closest match, even a weak one. Groups named Closest match are best guesses." },
];
const clock = (s: number) => { const t = Math.floor(s); return [Math.floor(t / 3600), Math.floor(t / 60) % 60, t % 60].map((n) => String(n).padStart(2, "0")).join(":"); };

/** Which section a group belongs to, from the matching stage the scan already recorded. "Uncertain" = the groups that say "review" (under 85%), unless the person approved them. */
export type Cat = "dups" | "same" | "unsure" | "other";
export type CatFilter = "all" | "dups" | "same" | "unsure";
export const groupKey = (g: DupGroup) => { const s = g.members.map((m) => m.path).sort().join("|"); let h = 5381; for (let i = 0; i < s.length; i++) h = (h * 33) ^ s.charCodeAt(i); return `${g.members.length}:${(h >>> 0).toString(36)}`; };
export const category = (g: DupGroup, approved: Set<string>): Cat => {
  if (g.auto || g.name || g.folder || g.title) return "other";
  if (g.stage === "exact") return "dups";
  if (g.similarity < 85 && !approved.has(groupKey(g))) return "unsure";
  return g.stage === "hash" || g.stage === "pixel" ? "dups" : "same";
};
export type GroupSort = "scan" | "most" | "fewest" | "nomatch";
type ScanProps = { recursive: boolean; setRecursive: (b: boolean) => void; scan: ScanStatus | null; groups: DupGroup[]; sensitivity: Sensitivity; setSensitivity: (s: Sensitivity) => void; apart: boolean; setApart: (b: boolean) => void;
  onStart: () => void; onPause: () => void; onResume: () => void; onStop: () => void };

function scanView(p: ScanProps) {
  const { scan } = p, groups = p.groups.filter((g) => !g.auto);   // "No match" is not a duplicate group: leave it out of the counts
  const running = scan?.status === "running", done = scan?.status === "done";
  const pct1 = !scan ? 0 : scan.phase === "hashing" ? (scan.total ? Math.round((scan.done / scan.total) * 100) : 0) : scan.stage_total > 1 ? Math.round((scan.stage_done / scan.stage_total) * 100) : 100;
  const selectedF = FILTERS.find((f) => f.v === p.sensitivity)!;
  const summary = running ? `${scan?.paused ? "Paused" : PHASE[scan?.phase ?? "hashing"]}${scan?.phase === "hashing" ? ` · ${scan?.done.toLocaleString()} of ${scan?.total.toLocaleString()}` : scan && scan.stage_total > 1 && scan.stage_done < scan.stage_total ? ` · ${scan.stage_done.toLocaleString()} of ${scan.stage_total.toLocaleString()}` : ""} · ${clock(scan?.elapsed ?? 0)}`
      : done ? (scan.sensitivity === "folders" ? `${scan.total.toLocaleString()} pictures in ${groups.length.toLocaleString()} ${groups.length === 1 ? "folder" : "folders"}` : groups.length ? `${groups.reduce((n, g) => n + g.members.length, 0).toLocaleString()} of ${scan.total.toLocaleString()} pictures are in groups` : `No duplicates found in ${scan.total.toLocaleString()} pictures`)
    : scan?.status === "cancelled" ? "Scan stopped." : `${selectedF.name}: ${selectedF.text}`;
  const Bar = ({ v, label: l, indeterminate }: { v: number; label: string; indeterminate?: boolean }) => (
    <div role="progressbar" aria-label={l} aria-valuemin={0} aria-valuemax={100} aria-valuenow={indeterminate ? undefined : v} className="h-2 overflow-hidden rounded-xs border border-line bg-canvas">
      <div className={`h-full bg-accent transition-[width] duration-300 ${indeterminate ? "w-1/3 animate-pulse" : ""}`} style={indeterminate ? undefined : { width: `${v}%` }} /></div>);
  return { scan, groups, running, done, pct1, summary, Bar };
}

/** The "how similar counts as a duplicate" slider with its labels. */
function MatchSlider(p: { sensitivity: Sensitivity; setSensitivity: (s: Sensitivity) => void; disabled?: boolean }) {
  const selectedF = FILTERS.find((f) => f.v === p.sensitivity)!;
  return (
    <div className="w-full max-w-[820px]">
      <input type="range" name="scan-match" min={0} max={FILTERS.length - 1} step={1} value={FILTERS.findIndex((f) => f.v === p.sensitivity)} disabled={p.disabled}
        aria-label="How similar counts as a duplicate" aria-valuetext={selectedF.name} title={selectedF.text}
        onChange={(e) => p.setSensitivity(FILTERS[Number(e.target.value)].v)}
        style={{ marginInline: `calc(100% / ${FILTERS.length * 2} - 8px)`, width: `calc(100% - 100% / ${FILTERS.length} + 16px)` }}
        className="block h-5 cursor-pointer accent-[var(--color-ink)] disabled:cursor-not-allowed disabled:opacity-60" />
      <div className="grid text-center text-[12px] leading-4" style={{ gridTemplateColumns: `repeat(${FILTERS.length}, 1fr)` }}>
        {FILTERS.map((f) => (
          <button key={f.v} type="button" disabled={p.disabled} title={f.text} onClick={() => p.setSensitivity(f.v)}
            className={`t-colors whitespace-nowrap disabled:cursor-not-allowed ${f.v === p.sensitivity ? "font-semibold text-ink" : "text-ink-dim enabled:hover:text-ink"}`}>{f.v === "label" ? "Labelling" : f.name}</button>))}
      </div>
    </div>
  );
}

/** Step 2 of the flow: after a folder is opened, choose how to scan, then press Start scan. Nothing is scanned before that. */
export function ScanSetup(p: ScanProps & { folder: string; onShowSaved: () => void; onForce: () => void }) {
  const { scan, groups, running } = scanView(p);
  const selectedF = FILTERS.find((f) => f.v === p.sensitivity)!;
  const saved = !!scan && scan.status === "done";
  const row = "flex items-start gap-2.5 text-[14px] select-none";
  return (
    <div className="flex min-h-0 flex-1 items-start justify-center overflow-auto p-8">
      <section aria-label="Scan settings" className="w-full max-w-[920px] space-y-6 rounded-md border border-line bg-panel p-6">
        <div>
          <h2 className="text-[18px] font-semibold">Scan settings</h2>
          <p className="mt-1 break-all text-[14px] text-ink-dim" title={p.folder}>{p.folder}</p>
        </div>
        <div className="space-y-2">
          <span className="text-[14px] font-medium">How similar counts as a duplicate</span>
          <MatchSlider sensitivity={p.sensitivity} setSensitivity={p.setSensitivity} disabled={running} />
          <p className="max-w-[90ch] text-[14px] text-ink-dim text-pretty" aria-live="polite"><b className="font-semibold text-ink">{selectedF.name}:</b> {selectedF.text}</p>
        </div>
        <div className="space-y-3">
          <label className={row}><input type="checkbox" name="scan-subfolders" checked={p.recursive} onChange={(e) => p.setRecursive(e.target.checked)} className="mt-0.5 h-4 w-4 accent-[var(--color-ink)]" />
            <span><span className="block font-medium">Look in subfolders</span><span className="block text-[13px] text-ink-dim">Also scan the folders inside this one.</span></span></label>
          <label className={row}><input type="checkbox" name="scan-apart" checked={p.apart} onChange={(e) => p.setApart(e.target.checked)} className="mt-0.5 h-4 w-4 accent-[var(--color-ink)]" />
            <span><span className="block font-medium">Keep folders apart</span><span className="block text-[13px] text-ink-dim">Never put pictures from different folders in one group. Use it when your folders are already sorted by class.</span></span></label>
          <ExtraOptions disabled={running} />
        </div>
        {running && scan && scan.folder === p.folder && (
          <p role="status" className="rounded-sm border border-line bg-card px-3 py-2 text-[14px] text-ink-dim">
            {"A scan of this folder is running now. "}
            {scan.phase === "hashing" ? `${scan.done.toLocaleString()} of ${scan.total.toLocaleString()} pictures read.` : PHASE[scan.phase] ?? ""}
          </p>)}
        <div className="flex flex-wrap items-center gap-3">
          {running && scan?.folder === p.folder && <Btn variant="secondary" onClick={p.onShowSaved}>Show the running scan</Btn>}
          <Btn variant="primary" icon={<Play size={14} />} onClick={p.onStart}>Start scan</Btn>
          {saved && !running && <Btn variant="ghost" onClick={p.onForce} title="Scan every picture again, even if nothing changed">Scan again anyway</Btn>}
          {saved && !running && <Btn variant="secondary" onClick={p.onShowSaved} title="Go back to the groups from the last scan, without scanning again">Show last results{scan?.restored ? ` (${new Date(scan.restored * 1000).toLocaleDateString([], { dateStyle: "medium" })})` : ""} · {groups.length.toLocaleString()} {groups.length === 1 ? "group" : "groups"}</Btn>}
        </div>
      </section>
    </div>
  );
}

/** Step 3: one slim line above the groups: back to the settings, what the scan found, and Pause / Stop while it runs. */
export function ResultsBar(p: ScanProps & { onBack: () => void }) {
  const { scan, running, summary } = scanView(p);
  return (
    <>
      {!running && <Btn size="sm" variant="secondary" icon={<ChevronLeft size={14} />} onClick={p.onBack} title="Change how the pictures are matched, or scan again">Scan settings</Btn>}
      <span className="min-w-[160px] flex-1 truncate text-[14px] text-ink-dim" aria-live="polite" title={summary}>{summary}</span>
      {running && (<>
        <Btn size="sm" variant="secondary" icon={scan?.paused ? <Play size={14} /> : <Pause size={14} />} onClick={scan?.paused ? p.onResume : p.onPause}>{scan?.paused ? "Resume" : "Pause"}</Btn>
        <Btn size="sm" variant="secondary" icon={<Square size={13} />} onClick={p.onStop}>Stop</Btn>
      </>)}
    </>
  );
}

/** Only while a scan runs, or when some pictures could not be read. Otherwise nothing is shown here. */
export function ScanInfo(p: ScanProps) {
  const { scan, running, pct1, Bar } = scanView(p);
  const showErr = !!scan?.errors && !scan?.restored;      // a saved scan that is only reloaded never shows read problems: they belong to the old run
  if (!running && !showErr && !scan?.restored) return null;
  return (
    <div className="w-full">
      {running && <Bar v={pct1} label="Scan progress" indeterminate={scan?.phase !== "hashing" && !(scan && scan.stage_total > 1 && scan.stage_done < scan.stage_total)} />}
      {scan?.restored && !running ? <p className="mt-1 text-[13px] text-ink-dim">Your saved scan from {new Date(scan.restored * 1000).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })} is back, with your groups. Open Scan settings to scan again.</p> : null}
      {showErr && scan && !running && scan.errors >= Math.max(3, scan.total / 4)
        ? <p role="alert" className="mt-2 rounded-lg border border-danger/50 bg-danger/10 px-3 py-2 text-[14px] text-danger">{scan.errors.toLocaleString()} of {scan.total.toLocaleString()} pictures could not be read, so the result is not reliable. This is a problem with CloneX, not with your pictures. Please send the file clonex.log so it can be fixed (Windows: %APPDATA%\CloneX, Linux: ~/.config/CloneX).</p>
        : showErr && scan ? <p className="mt-1 text-[13px] text-warn">{scan.errors} picture{scan.errors === 1 ? "" : "s"} could not be read and {scan.errors === 1 ? "was" : "were"} skipped.</p> : null}
    </div>
  );
}

export function DuplicateFinder(p: {
  folder: string; recursive: boolean; setRecursive: (b: boolean) => void; scan: ScanStatus | null; groups: DupGroup[];
  sensitivity: Sensitivity; setSensitivity: (s: Sensitivity) => void; apart: boolean; setApart: (b: boolean) => void; onStart: () => void; onPause: () => void; onResume: () => void; onStop: () => void;
  onAction: (kind: "move" | "delete", paths: string[]) => void; keeps: Record<number, string>; setKeep: (gid: number, path: string) => void; selected: Set<string>; setSelected: (f: (s: Set<string>) => Set<string>) => void; activeId: number | null; listSlot?: React.ReactNode; onExport: () => void;
  grouped?: boolean; groupedCount?: number;   // grouped: this is the Grouped page; groupedCount: pictures already moved there
  sortBy: GroupSort; setSortBy: (v: GroupSort) => void; catFilter: CatFilter; setCatFilter: (v: CatFilter) => void; catCounts: Record<Cat, number>; onMoveTo: (name: string) => void; thumbPx: number; setThumbPx: (f: (n: number) => number) => void; onMoveToFolder: (dest: string, newFolder?: string) => void; previewed: number; onMoveInto: (id: number) => void; onUndoMove: () => void; canUndoMove: boolean;   // 1 when a picture is clicked (shown on the left) but not selected
}) {
  const { scan, groups, selected } = p;
  const folderMode = groups.some((g) => g.folder);
  const running = scan?.status === "running", done = scan?.status === "done";
  const keepOf = (g: DupGroup) => p.keeps[g.id] ?? g.keep;
  const extras = (g: DupGroup) => g.members.filter((m) => m.path !== keepOf(g));
  const activeIdx = Math.max(0, groups.findIndex((g) => g.id === p.activeId));
  const active = groups[activeIdx] ?? null;

  const marked = (g: DupGroup) => g.members.filter((m) => selected.has(m.path)).length;
  const totalMarked = groups.reduce((n, g) => n + marked(g), 0);
  const chosen = () => groups.flatMap((g) => g.members.filter((m) => selected.has(m.path)).map((m) => m.path));
  const allExtras = () => groups.filter((g) => !g.name && !g.folder).flatMap((g) => extras(g).map((m) => m.path));
  const clearAll = () => p.setSelected((s) => { const n = new Set(s); groups.forEach((g) => g.members.forEach((m) => n.delete(m.path))); return n; });
  return (
    <div className="flex min-h-0 flex-1">
      {/* ---------- right column */}
      <div className="flex min-w-0 flex-1 flex-col">
        <section aria-label="Duplicate groups" className="flex min-h-0 flex-1 flex-col">
          {active ? (<>
            <div className="flex shrink-0 flex-nowrap items-center gap-x-1.5 overflow-x-auto border-b border-line bg-panel px-4 py-2 text-[14px] whitespace-nowrap [&>*]:shrink-0">
              <span className="tabular mr-1 shrink-0"><b className="font-semibold">{(totalMarked || p.previewed).toLocaleString()}</b> <span className="text-ink-dim">{totalMarked ? "selected" : p.previewed ? "clicked" : "selected"}</span></span>
              {!folderMode && !p.grouped && scan?.sensitivity !== "label" && <Btn size="sm" variant="ghost" className="!text-danger" disabled={allExtras().length === 0} onClick={() => p.onAction("delete", allExtras())} title="Send every extra copy in every group to the Trash, and keep one picture per group. You are asked first.">Delete all copies…</Btn>}
              <Btn size="sm" variant="ghost" disabled={totalMarked === 0} onClick={clearAll}>Clear</Btn>
              {!p.grouped && p.sensitivity !== "label" && p.sensitivity !== "folders" && p.sensitivity !== "vehicle" && (
                <label className="flex shrink-0 items-center gap-1.5 text-ink-dim"><span className="sr-only">Show</span>
                  <select name="show-category" aria-label="Show these groups" value={p.catFilter} onChange={(e) => p.setCatFilter(e.target.value as CatFilter)} className="t-colors h-8 w-[190px] rounded-sm border border-line bg-canvas px-2 text-[14px] text-ink">
                    <option value="all">All groups</option>
                    <option value="dups">Duplicates ({p.catCounts.dups})</option>
                    <option value="same">Same subject ({p.catCounts.same})</option>
                    <option value="unsure">Uncertain ({p.catCounts.unsure})</option>
                  </select>
                </label>)}
              <label className="flex shrink-0 items-center gap-1.5 text-ink-dim"><span className="sr-only">Sort the groups</span>
                <select name="sort-groups" aria-label="Sort the groups" value={p.sortBy} onChange={(e) => p.setSortBy(e.target.value as GroupSort)} className="t-colors h-8 w-[138px] rounded-sm border border-line bg-canvas px-2 text-[14px] text-ink">
                  <option value="scan">Scan order</option>
                  <option value="most">Most pictures first</option>
                  <option value="fewest">Fewest pictures first</option>
                  <option value="nomatch">No match first</option>
                </select></label>
              <span className="ml-auto flex shrink-0 items-center gap-2">
                {p.grouped && <Btn size="sm" variant="secondary" icon={<FolderTree size={14} />} onClick={p.onExport} title="Copy each class into its own folder">Export…</Btn>}
                <Btn size="sm" variant="secondary" icon={<FolderInput size={14} />} disabled={totalMarked === 0} onClick={() => p.onAction("move", chosen())} title="Move or copy the selected files to another folder">Move files…</Btn>
                <Btn size="sm" variant="secondary" icon={<Trash2 size={14} />} disabled={totalMarked === 0} onClick={() => p.onAction("delete", chosen())} title="Send the selected files to the Trash">Delete…</Btn>
                <span role="group" aria-label="Picture size" className="flex items-center">
                  <IconBtn label="Smaller pictures" kbd="-" disabled={p.thumbPx <= THUMB_MIN} onClick={() => p.setThumbPx((n) => clampThumb(n / 1.2))}><ZoomOut size={15} /></IconBtn>
                  <button type="button" title="Back to 100% (0)" aria-label={`Picture size ${Math.round((p.thumbPx / THUMB_BASE) * 100)} percent. Reset to 100 percent`} onClick={() => p.setThumbPx(() => THUMB_BASE)} className="tabular t-colors h-8 min-w-[2.75rem] rounded-sm px-1 text-center text-[13px] text-ink-dim hover:bg-card hover:text-ink">{Math.round((p.thumbPx / THUMB_BASE) * 100)}%</button>
                  <IconBtn label="Bigger pictures" kbd="+" disabled={p.thumbPx >= THUMB_MAX} onClick={() => p.setThumbPx((n) => clampThumb(n * 1.2))}><ZoomIn size={15} /></IconBtn>
                  <input type="range" name="picture-size" aria-label="Picture size" min={0} max={100} step={1} value={Math.round((Math.log(p.thumbPx / THUMB_MIN) / Math.log(THUMB_MAX / THUMB_MIN)) * 100)}
                    onChange={(e) => { const v = Number(e.target.value) / 100; p.setThumbPx(() => clampThumb(THUMB_MIN * Math.pow(THUMB_MAX / THUMB_MIN, v))); }}
                    className="mx-1.5 hidden h-1 w-20 cursor-pointer min-[1500px]:block accent-[var(--color-ink)]" />
                </span>
              </span>
            </div>

            {p.listSlot}
          </>) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
              <h3 className="text-[16px] font-semibold">{p.grouped ? "Nothing is grouped yet" : (p.groupedCount ?? 0) > 0 ? "Every group is done" : done ? "No duplicates found" : running ? "Scanning…" : "Find duplicate pictures"}</h3>
              <p className="max-w-[46ch] text-ink-dim text-pretty">{p.grouped ? "Put pictures in a class on the Duplicates page, and they move here by themselves." : (p.groupedCount ?? 0) > 0 ? `${p.groupedCount!.toLocaleString()} pictures are on the Grouped page. Nothing is left to sort here.` : null}</p>
            {!p.grouped && !((p.groupedCount ?? 0) > 0) && <p className="max-w-[46ch] text-ink-dim text-pretty">{done ? `Checked ${scan!.total.toLocaleString()} pictures.${scan!.total === 0 ? " None were found directly in this folder. Tick Subfolders to include folders inside it." : " Try Loose to catch edited or resized copies."}` : running ? "Matching copies appear here as soon as the scan finishes." : "Choose how strict the match should be, then press Start scan. Nothing is changed in your folder. Duplicates are only grouped for you to review."}</p>}
            </div>)}
        </section>
      </div>
    </div>
  );
}

