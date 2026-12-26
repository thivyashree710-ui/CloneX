import { isInside, parentOf } from "../services/paths";
import { AppRail, type Tab } from "../components/AppRail";
import { TopBar } from "../components/TopBar";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CommandBar } from "../components/CommandBar";
import { Gallery } from "../components/Gallery";
import { Inspector } from "../components/Inspector";
import { buildMenus } from "../components/appMenus";
import { CompareDialog } from "../components/CompareDialog";
import { TitleBar } from "../components/TitleBar";
import { Lightbox } from "../components/Lightbox";
import { OpenFolderDialog } from "../components/OpenFolderDialog";
import { SettingsDialog } from "../components/SettingsDialog";
import { Sidebar } from "../components/Sidebar";
import { StatusBar } from "../components/StatusBar";
import { Toasts } from "../components/Toasts";
import { WorkspaceHeader } from "../components/WorkspaceHeader";
import { useClasses } from "../hooks/useClasses";
import { useSuggest } from "../hooks/useSuggest";
import { copyText } from "../services/clipboard";
import { pathToCopy, type NetMap } from "../services/netpath";
import { UploadDialog, type LocalPick } from "../components/UploadDialog";
import { category, DuplicateFinder, groupKey, ResultsBar, ScanInfo, ScanSetup, type Cat, type CatFilter, type GroupSort } from "../components/DuplicateFinder";
import { clampThumb, GroupList, GroupPicker, type Preview } from "../components/GroupList";
import { PreviewPanel } from "../components/PreviewPanel";
import { NameDialog } from "../components/NameDialog";
import { pairKey, SimilarDialog } from "../components/SimilarDialog";
import { ContextMenu, type MenuItem } from "../components/ContextMenu";
import { ShortcutsDialog } from "../components/ShortcutsDialog";
import { drag } from "../services/dnd";
import { DeleteDialog, ExportDialog, MoveDialog, RenameDialog } from "../components/FileDialogs";
import { useImages } from "../hooks/useImages";
import { useScan } from "../hooks/useScan";
import { useCustomGroups } from "../hooks/useCustomGroups";
import { useToasts } from "../hooks/useToasts";
import { api } from "../services/api";
import type { DupGroup, ImageItem, Query, Root, Sensitivity, Session, SortKey, ViewMode } from "../types";
import { appWindow, inDesktop, pickFolderNative } from "../services/desktop";
import { baseName } from "../services/format";
import { useTheme } from "../services/theme";
import { getZoom, setZoom, ZOOM_STEP } from "../services/zoom";

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const loadPref = <T,>(k: string, d: T): T => { try { const v = localStorage.getItem("dif." + k); return v ? (JSON.parse(v) as T) : d; } catch { return d; } };
const savePref = (k: string, v: unknown) => { try { localStorage.setItem("dif." + k, JSON.stringify(v)); } catch { /* private mode */ } };

export function Workspace({ session }: { session: Session }) {
  const { toasts, push, dismiss } = useToasts();
  const [roots, setRoots] = useState<Root[]>(session.roots);
  const [recent, setRecent] = useState<string[]>(session.recent);
  const [query, setQueryState] = useState<Query | null>(null);
  const [view, setView] = useState<ViewMode>(() => loadPref("view", "grid"));
  const [cardMin, setCardMin] = useState<number>(() => loadPref("cardMin", 210));
  const [fit, setFit] = useState<"contain" | "cover">(() => loadPref("fit", "contain"));
  const [inspectorOpen, setInspectorOpen] = useState<boolean>(() => loadPref("inspector2", window.innerWidth >= 1600));
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [focusIdx, setFocusIdx] = useState<number | null>(null);
  const [focusItem, setFocusItem] = useState<ImageItem | null>(null);
  const [anchor, setAnchor] = useState<number | null>(null);
  const [lightbox, setLightbox] = useState<number | null>(null);
  const [preview, setPreview] = useState<Preview>(null);
  const [thumbPx, setThumbPx] = useState<number>(() => { try { const v = Number(localStorage.getItem("dif.stripPx")); if (v) return clampThumb(v); const old = Number(localStorage.getItem("dif.stripSize2") ?? 1); return [64, 96, 140][Math.min(2, Math.max(0, old))]; } catch { return 96; } });   // picture size in the groups (96 = 100%)
  useEffect(() => { try { localStorage.setItem("dif.stripPx", String(thumbPx)); } catch { /* private mode */ } }, [thumbPx]);
  const [ask, setAsk] = useState<{ title: string; label: string; action: string; onOk: (name: string) => void } | null>(null);
  const [clip, setClip] = useState<{ paths: string[]; cut: boolean } | null>(null);          // Ctrl+C / Ctrl+X
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);  // right-click menu
  const [help, setHelp] = useState(false);
  const [canAdd, setCanAdd] = useState<boolean | null>(null);   // false on another computer: it may only open folders already in the Library
  useEffect(() => { api.places().then((w) => setCanAdd(w.can_add)).catch(() => setCanAdd(true)); }, []);
  const [compare, setCompare] = useState<{ gid: number; other: string } | null>(null);   // two pictures of one group, side by side
  const [makingFolder, setMakingFolder] = useState(false);
  const hist = useRef<{ list: string[]; i: number }>({ list: [], i: -1 });                  // Alt+Left / Alt+Right
  const [fileAct, setFileAct] = useState<{ kind: "move" | "delete" | "rename" | "export"; paths: string[]; presetDest?: string; presetNew?: string } | null>(null);
  const [dialog, setDialog] = useState<"open" | "settings" | null>(null);
  const [localPick, setLocalPick] = useState<LocalPick | null>(null);   // a folder chosen on THIS computer (not the server), about to be copied over
  const localInput = useRef<HTMLInputElement>(null);
  const [scrollTick, setScrollTick] = useState(0);
  const [treeKey, setTreeKey] = useState(0);
  const [folderBytes, setFolderBytes] = useState<number | null>(null);
  const pickerRef = useRef<() => void>(() => {});
  const [mode, setMode] = useState<"gallery" | "duplicates" | "grouped">("gallery");
  const [section, setSection] = useState<"home" | "folders">("home");     // which page shows while no folder is open
  const [homeSearch, setHomeSearch] = useState("");
  const [sensitivity, setSensitivity] = useState<Sensitivity>(() => { const s = loadPref("sensitivity2", "strict"); return ["strict", "balanced", "loose", "samevehicle", "modelfree", "vehicle", "everything", "label"].includes(s) ? s : "strict"; });
  const [recursiveScan, setRecursiveScan] = useState(true);
  const [apart, setApart] = useState<boolean>(() => { try { return localStorage.getItem("dif.apart") === "1"; } catch { return false; } });
  useEffect(() => { try { localStorage.setItem("dif.apart", apart ? "1" : "0"); } catch { /* private mode */ } }, [apart]);
  const [reviewId, setReviewId] = useState<number | null>(null);   // the group being compared
  const [keeps, setKeeps] = useState<Record<number, string>>({});
  useEffect(() => savePref("sensitivity2", sensitivity), [sensitivity]);
  const pathsCache = useRef<{ key: string; paths: string[] } | null>(null);

  useEffect(() => savePref("view", view), [view]);
  useEffect(() => savePref("cardMin", cardMin), [cardMin]);
  useEffect(() => savePref("fit", fit), [fit]);
  useEffect(() => savePref("inspector2", inspectorOpen), [inspectorOpen]);
  const [sideHidden, setSideHidden] = useState<boolean>(() => loadPref("sideHidden", false));
  useEffect(() => savePref("sideHidden", sideHidden), [sideHidden]);

  const imgs = useImages(query);
  const scanner = useScan(query?.folder ?? null, useCallback((m: string) => push("error", m), [push]));
  // A scan that was opened (or brought back after a restart) shows the setting it was made with, not whatever the slider was left on
  const scanSens = scanner.scan?.sensitivity, scanRec = scanner.scan?.recursive, scanId = scanner.scan?.id;
  useEffect(() => { if (scanSens) setSensitivity(scanSens); if (scanRec !== undefined) setRecursiveScan(scanRec); }, [scanId]);   // eslint-disable-line react-hooks/exhaustive-deps
  const custom = useCustomGroups(query?.folder ?? null, scanner.groups, scanner.scan?.started ?? null, scanner.ready);
  const { classes, save: saveClasses } = useClasses();
  const [netMaps, setNetMaps] = useState<NetMap[]>([]);
  useEffect(() => { api.netpaths().then((r) => setNetMaps(r.maps)).catch(() => {}); }, []);
  const saveNetMaps = useCallback(async (m: NetMap[]) => { const r = await api.putNetpaths(m); setNetMaps(r.maps); }, []);
  const groups = custom.shown;                       // the scan's groups plus the ones made by hand
  const [hideDone, setHideDone] = useState<boolean>(() => loadPref("hideDone", false));
  useEffect(() => savePref("hideDone", hideDone), [hideDone]);
  const [sortBy, setSortBy] = useState<GroupSort>(() => { const v = loadPref<string>("groupSort", "scan"); return v === "most" || v === "fewest" || v === "nomatch" ? v : "scan"; });
  useEffect(() => savePref("groupSort", sortBy), [sortBy]);
  const [catFilter, setCatFilter] = useState<CatFilter>(() => { const v = loadPref<string>("catFilter", "all"); return v === "dups" || v === "same" || v === "unsure" ? v : "all"; });
  useEffect(() => savePref("catFilter", catFilter), [catFilter]);
  // Groups the person approved as "same subject" (kept per folder, by their pictures, so a new scan finds them again).
  const approvedKey = `approved:${query?.folder ?? ""}`;
  const [approved, setApproved] = useState<Set<string>>(new Set());
  useEffect(() => { try { setApproved(new Set(JSON.parse(localStorage.getItem(approvedKey) ?? "[]") as string[])); } catch { setApproved(new Set()); } }, [approvedKey]);
  const approveGroup = useCallback((g: DupGroup) => setApproved((a) => { const n = new Set(a).add(groupKey(g)); try { localStorage.setItem(approvedKey, JSON.stringify([...n])); } catch { /* full */ } return n; }), [approvedKey]);
  // Groups the person rejected ("Not the same"): a fresh scan makes the same group again, so it is sent to No match again, never shown as a match.
  const rejectedKey = `rejected:${query?.folder ?? ""}`;
  const handledReject = useRef<Set<string>>(new Set());
  useEffect(() => { handledReject.current = new Set(); }, [rejectedKey, scanner.scan?.status === "running"]);   // a new scan applies the rejections again
  const rejectGroup = useCallback((g: DupGroup) => { try { const r = new Set(JSON.parse(localStorage.getItem(rejectedKey) ?? "[]") as string[]); r.add(groupKey(g)); localStorage.setItem(rejectedKey, JSON.stringify([...r])); } catch { /* full */ } handledReject.current.add(groupKey(g)); }, [rejectedKey]);
  const catCounts = useMemo(() => { const c: Record<Cat, number> = { dups: 0, same: 0, unsure: 0, other: 0 }; groups.forEach((g) => { c[category(g, approved)]++; }); return c; }, [groups, approved]);
  const allVisible = useMemo(() => {
    let list = hideDone ? groups.filter((g) => !custom.done.has(g.id)) : groups;
    if (catFilter !== "all" && mode === "duplicates") list = list.filter((g) => category(g, approved) === catFilter);
    if (sortBy === "scan") return list;
    if (sortBy === "nomatch") return [...list.filter((g) => g.auto), ...list.filter((g) => !g.auto)];   // the pictures that matched nothing first, the rest in scan order
    return [...list].sort((a, b) => sortBy === "most" ? b.members.length - a.members.length || a.id - b.id : a.members.length - b.members.length || a.id - b.id);
  }, [groups, hideDone, custom.done, sortBy, catFilter, approved, mode]);
  // Groups you named (a class) move to the Grouped page by themselves; the Duplicates page keeps only what is still to sort, plus "No match".
  const visible = useMemo(() => allVisible.filter((g) => (mode === "grouped" ? !!g.name && !g.auto : !g.name || !!g.auto)), [allVisible, mode]);
  const pendingCount = useMemo(() => groups.filter((g) => !g.name && !g.auto).length, [groups]);
  const groupedPics = useMemo(() => groups.reduce((n, g) => n + (g.name && !g.auto ? g.members.length : 0), 0), [groups]);
  useEffect(() => { setSelected(new Set()); }, [mode === "grouped"]);   // eslint-disable-line react-hooks/exhaustive-deps
  const progress = useMemo(() => {                   // a picture counts as labelled once it is in a group you named, or in a group you marked done
    let total = 0, labelled = 0;
    groups.forEach((g) => { if (g.auto) return; total += g.members.length; if (g.name || custom.done.has(g.id)) labelled += g.members.length; });
    return { total, labelled, doneCount: groups.filter((g) => !g.auto && custom.done.has(g.id)).length };
  }, [groups, custom.done]);
  useEffect(() => { setKeeps({}); setReviewId(null); }, [query?.folder]);
  useEffect(() => { if (visible.length && (reviewId === null || !visible.some((g) => g.id === reviewId))) setReviewId(visible[0].id); }, [visible, reviewId]);
  // The flow: Home -> open a folder -> "Scan settings" page -> Start scan -> only the groups. Nothing is scanned until Start scan is pressed.
  const [dupStep, setDupStep] = useState<"setup" | "results">("setup");
  useEffect(() => { setDupStep("setup"); }, [query?.folder]);
  const startScan = useCallback((force = false) => {
    void scanner.start(recursiveScan, sensitivity, apart, force).then((sc) => {
      if (!sc) return;
      setDupStep("results");
      if (sc.restored && sc.status === "done") push("info", "Nothing changed since the last scan, so the saved groups were used. No new scan was needed.");
    });
  }, [scanner, recursiveScan, sensitivity, apart, push]);
  const dupOf = useMemo(() => { const m = new Map<string, number>(); groups.forEach((g, i) => g.members.forEach((x) => m.set(x.path, i))); return m; }, [groups]);
  const focusGroup = focusItem ? groups[dupOf.get(focusItem.path) ?? -1] ?? null : null;
  const filtered = !!query && (query.ext.length > 0 || query.q !== "");
  const unfilteredTotal = useMemo(() => Object.values(imgs.extCounts).reduce((a, b) => a + b, 0), [imgs.extCounts]);

  const setQuery = useCallback((f: (q: Query) => Query) => setQueryState((q) => (q ? f(q) : q)), []);

  // total size of the open folder for the header (uses the existing /api/folder contract)
  useEffect(() => {
    setFolderBytes(null);
    if (!query) return;
    let live = true;
    api.folder(query.folder, query.recursive).then((r) => { if (live) setFolderBytes(r.bytes); }).catch(() => {});
    return () => { live = false; };
  }, [query?.folder, query?.recursive, treeKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const openFolder = useCallback((path: string, scan = false, fromHist = false) => {
    if (!fromHist) { const h = hist.current; if (h.list[h.i] !== path) { h.list = [...h.list.slice(0, h.i + 1), path]; h.i = h.list.length - 1; } }
    setMode(scan ? "duplicates" : "gallery"); if (scan) setDupStep("setup");
    setQueryState((q) => ({ folder: path, recursive: q?.recursive ?? false, sort: q?.sort ?? "name", order: q?.order ?? "asc", ext: [], q: "" }));
    setSelected(new Set()); setFocusIdx(null); setFocusItem(null); setAnchor(null); setLightbox(null); pathsCache.current = null;
    api.touchRecent(path).then(() => api.recent()).then(setRecent).catch(() => {});
  }, []);

  // Query changes that alter ordering invalidate index-based state (focus / range anchor).
  const qkey = query ? JSON.stringify({ ...query }) : "";
  useEffect(() => { setFocusIdx(null); setAnchor(null); setLightbox(null); pathsCache.current = null; }, [qkey]);

  const allPaths = useCallback(async (): Promise<string[]> => {
    if (!query) return [];
    if (pathsCache.current?.key === qkey) return pathsCache.current.paths;
    const r = await api.imagePaths(query); pathsCache.current = { key: qkey, paths: r.paths }; return r.paths;
  }, [query, qkey]);

  const toggle = useCallback(async (idx: number, it: ImageItem, shift: boolean) => {
    if (shift && anchor !== null) {
      try {
        const paths = await allPaths(); const [a, b] = anchor < idx ? [anchor, idx] : [idx, anchor];
        setSelected((s) => { const n = new Set(s); paths.slice(a, b + 1).forEach((p) => n.add(p)); return n; });
      } catch (e) { push("error", e instanceof Error ? e.message : String(e)); }
    } else {
      setSelected((s) => { const n = new Set(s); if (n.has(it.path)) n.delete(it.path); else n.add(it.path); return n; });
      setAnchor(idx);
    }
    setFocusIdx(idx); setFocusItem(it);
  }, [anchor, allPaths, push]);

  /** Select the range from the anchor to idx, like Shift+click in a file manager. `add` keeps what was already selected. */
  const rangeTo = useCallback(async (idx: number, add: boolean) => {
    try {
      const paths = await allPaths(); const a = anchor ?? idx; const [lo, hi] = a < idx ? [a, idx] : [idx, a];
      setSelected((s) => { const n = add ? new Set(s) : new Set<string>(); paths.slice(lo, hi + 1).forEach((x) => n.add(x)); return n; });
      if (anchor === null) setAnchor(idx);
    } catch (e) { push("error", msg(e)); }
  }, [anchor, allPaths, push]);
  const selectOnly = useCallback(async (idx: number) => {
    try { const paths = await allPaths(); if (paths[idx]) { setSelected(new Set([paths[idx]])); setAnchor(idx); } } catch (e) { push("error", msg(e)); }
  }, [allPaths, push]);
  const clickItem = useCallback((idx: number, it: ImageItem, e: React.MouseEvent) => {
    setFocusIdx(idx); setFocusItem(it);
    if (e.shiftKey) { void rangeTo(idx, e.ctrlKey || e.metaKey); return; }        // Shift: a range. Ctrl+Shift: add the range
    if (e.ctrlKey || e.metaKey) { void toggle(idx, it, false); return; }            // Ctrl: add or remove one
    setSelected(new Set([it.path])); setAnchor(idx);                                // plain click: only this one
  }, [toggle, rangeTo]);

  const selectAll = useCallback(async () => {
    try { const paths = await allPaths(); setSelected(new Set(paths)); push("info", `Selected ${paths.length.toLocaleString()} images`); }
    catch (e) { push("error", e instanceof Error ? e.message : String(e)); }
  }, [allPaths, push]);

  const jumpSel = (idx: number, extend: boolean) => {
    if (!imgs.total) return;
    const i = Math.min(imgs.total - 1, Math.max(0, idx));
    imgs.ensure(i, i); setFocusIdx(i); const it = imgs.getItem(i); if (it) setFocusItem(it); setScrollTick((x) => x + 1);
    if (extend) void rangeTo(i, false); else void selectOnly(i);
  };
  const moveSel = (delta: number, extend: boolean) => jumpSel((focusIdx ?? -delta) + delta, extend);
  // arrow-key navigation needs the item once its page arrives
  useEffect(() => { if (focusIdx !== null) { const it = imgs.getItem(focusIdx); if (it && it.path !== focusItem?.path) setFocusItem(it); } });

  const chooseRoot = async (path: string) => {
    try { const r = await api.addRoot(path); setRoots(await api.roots()); setDialog(null); openFolder(r.opened, true); push("ok", `Opened ${baseName(r.opened)}`); }
    catch (e) { push("error", e instanceof Error ? e.message : String(e)); }
  };
  // "Open folder" shows the computer's own folder chooser (Files). If that isn't available, fall back to the in-app list.
  const picking = useRef(false);
  const authorise = useCallback(async (path: string) => { const r = await api.addRoot(path); setRoots(await api.roots()); return r.opened; }, []);
  const afterChange = useCallback((kind: string, from: string[]) => {
    setSelected(new Set()); pathsCache.current = null; setFocusIdx(null); setFocusItem(null);
    imgs.refresh(); setTreeKey((k) => k + 1);
    if (scanner.scan?.sensitivity === "folders") { if (kind !== "copy") void scanner.start(recursiveScan, "folders", apart); }   // folder view: list the folders again
    else if (kind !== "copy") { scanner.drop(from); custom.putBack(new Set(from)); }
  }, [imgs, scanner, custom.putBack]);   // eslint-disable-line react-hooks/exhaustive-deps
  // Find Similar Vehicles: pairs the person approved or rejected, kept per folder like the group approvals, and applied again after every scan.
  const pairsKey = `pairs:${query?.folder ?? ""}`;
  const [pairs, setPairs] = useState<{ ok: string[][]; no: string[][] }>({ ok: [], no: [] });
  useEffect(() => { try { const v = JSON.parse(localStorage.getItem(pairsKey) ?? "null"); setPairs({ ok: v?.ok ?? [], no: v?.no ?? [] }); } catch { setPairs({ ok: [], no: [] }); } }, [pairsKey]);
  const savePairs = useCallback((n: { ok: string[][]; no: string[][] }) => { setPairs(n); try { localStorage.setItem(pairsKey, JSON.stringify(n)); } catch { /* full */ } }, [pairsKey]);
  /** A move made by hand wins: an approved pair it splits is forgotten, or the replay below would put the picture straight back. */
  const forgetPairs = useCallback((ps: Set<string>) => {
    const ok = pairs.ok.filter(([a, b]) => ps.has(a) === ps.has(b));
    if (ok.length < pairs.ok.length) savePairs({ ...pairs, ok });
  }, [pairs, savePairs]);
  // the selected pictures, or, when nothing is selected, the one picture that was clicked and is shown on the left
  const picked = useCallback((): Set<string> => (selected.size ? selected : preview ? new Set([preview.path]) : new Set<string>()), [selected, preview]);
  const moveToGroup = useCallback((name: string) => {
    const ps = picked(), n = custom.moveTo(name, ps);
    if (n) { forgetPairs(ps); setSelected(new Set()); push("ok", `Moved ${n.toLocaleString()} ${n === 1 ? "picture" : "pictures"} into "${name.trim()}"`); }
    else push("info", "Click or select a picture first");
  }, [custom, picked, push, forgetPairs]);
  const moveIntoGroup = useCallback((id: number) => {
    const g = groups.find((x) => x.id === id), ps = picked(), n = custom.moveInto(id, ps);
    if (n) { forgetPairs(ps); setSelected(new Set()); push("ok", `Moved ${n.toLocaleString()} ${n === 1 ? "picture" : "pictures"} into ${g?.name ?? g?.rel ?? `Group ${id}`}`); }
    else push("info", "Click or select a picture that is in another group first");
  }, [custom, groups, picked, push, forgetPairs]);
  // ===== file-manager actions: keyboard, right-click menu and drag-and-drop all call these =====
  const plural = (n: number) => `${n.toLocaleString()} ${n === 1 ? "picture" : "pictures"}`;
  /** What an action applies to: the selection, else the picture you are on. */
  const targets = (): string[] => (selected.size ? [...selected] : mode === "gallery" ? (focusItem ? [focusItem.path] : []) : preview ? [preview.path] : []);
  const refreshAll = () => { imgs.refresh(); setTreeKey((k) => k + 1); pathsCache.current = null; if (scanner.scan?.sensitivity === "folders") void scanner.start(recursiveScan, "folders", apart); };
  const copyPaths = (cut: boolean, paths: string[] = targets()) => {
    if (!paths.length) { push("info", "Select a picture first"); return; }
    setClip({ paths, cut });
    push("ok", `${cut ? "Cut" : "Copied"} ${plural(paths.length)}. Open a folder and press Ctrl+V to paste.`);
  };
  const paste = async () => {
    if (!query) return;
    if (!clip) { push("info", "Nothing to paste. Select pictures and press Ctrl+C or Ctrl+X first."); return; }
    try {
      const r = await api.moveFiles(clip.paths, query.folder, undefined, clip.cut ? "move" : "copy", true);
      if (r.moved.length) { afterChange(r.kind, r.moved.map((m) => m.from)); if (clip.cut) setClip(null); }
      const why = r.skipped.length ? ` ${r.skipped.length} skipped: ${r.skipped[0].reason}.` : "";
      push(r.moved.length ? "ok" : "info", r.moved.length ? `${clip.cut ? "Moved" : "Copied"} ${plural(r.moved.length)} here. Ctrl+Z undoes it.${why}` : `Nothing was pasted.${why}`);
    } catch (e) { push("error", msg(e)); }
  };
  const undoLast = async () => {
    if ((mode === "duplicates" || mode === "grouped") && custom.canUndo) { custom.undo(); push("info", "Undid the last group move"); return; }
    try {
      const op = (await api.ops()).find((o) => !o.undone);
      if (!op) { push("info", "Nothing to undo"); return; }
      const r = await api.undoOp(op.id); afterUndo();
      push(r.failed.length ? "error" : "ok", r.failed.length ? `Could not undo everything: ${r.failed[0].reason}` : `Undid the last ${op.kind}`);
    } catch (e) { push("error", msg(e)); }
  };
  const deleteCurrent = (paths: string[] = targets()) => { if (paths.length) setFileAct({ kind: "delete", paths }); else push("info", "Select a picture first"); };
  const renameCurrent = (path?: string) => {
    const one = path ?? (selected.size === 1 ? [...selected][0] : selected.size > 1 ? null : focusItem?.path ?? preview?.path);
    if (one === null) push("info", "Select just one picture to rename"); else if (one) setFileAct({ kind: "rename", paths: [one] }); else push("info", "Select a picture first");
  };
  const goUp = () => {
    if (!query) return;
    const f = query.folder, parent = parentOf(f);
    if (parent && roots.some((r) => isInside(parent, r.path))) openFolder(parent);
    else push("info", "This is the top of your Library. Use Open folder to add another folder.");
  };
  const goHist = (d: number) => { const h = hist.current, n = h.i + d; if (n < 0 || n >= h.list.length) return; h.i = n; openFolder(h.list[n], false, true); };
  const createFolder = async (name: string) => {
    if (!query) return;
    try { await api.makeFolder(query.folder, name); setTreeKey((k) => k + 1); push("ok", `Created the folder "${name}"`); } catch (e) { push("error", msg(e)); }
  };
  const startDrag = (it: ImageItem, e: React.DragEvent) => {
    const ps = selected.has(it.path) ? [...selected] : [it.path];
    if (!selected.has(it.path)) setSelected(new Set([it.path]));
    drag.paths = ps; e.dataTransfer.setData("text/plain", plural(ps.length)); e.dataTransfer.effectAllowed = "copyMove";
  };
  const dropOn = async (paths: string[], dest: string, copy: boolean) => {
    if (!copy && dest === query?.folder) { push("info", "They are already in that folder"); return; }
    try {
      const r = await api.moveFiles(paths, dest, undefined, copy ? "copy" : "move", true);
      if (r.moved.length) afterChange(r.kind, r.moved.map((m) => m.from));
      const why = r.skipped.length ? ` ${r.skipped.length} skipped: ${r.skipped[0].reason}.` : "";
      push(r.moved.length ? "ok" : "info", r.moved.length ? `${copy ? "Copied" : "Moved"} ${plural(r.moved.length)} to ${baseName(dest)}. Ctrl+Z undoes it.${why}` : `Nothing was moved.${why}`);
    } catch (e) { push("error", msg(e)); }
  };
  const openCompare = (g: DupGroup, other?: string) => {
    const keep = keeps[g.id] ?? g.keep, o = other ?? (preview && preview.gid === g.id && preview.path !== keep ? preview.path : g.members.find((m) => m.path !== keep)?.path);
    if (g.members.length > 1 && o) { setReviewId(g.id); setCompare({ gid: g.id, other: o }); } else push("info", "A group needs two pictures to compare");
  };
  const compareGroup = compare ? visible.find((g) => g.id === compare.gid) : undefined;
  const stepCompareGroup = (d: number) => {
    if (!compare) return;
    const i = visible.findIndex((g) => g.id === compare.gid), n = visible[i + d];
    if (n) openCompare(n, undefined);
  };
  /** Right-click on a picture inside a group (Duplicates mode): move it to another group, select it, keep it, delete it. */
  const openGroupMenu = (e: React.MouseEvent, path: string) => {
    e.preventDefault(); e.stopPropagation();
    const home = groups.find((g) => g.members.some((m) => m.path === path)); if (!home) return;
    const ps = selected.has(path) && selected.size > 1 ? [...selected] : [path], many = ps.length > 1, folders = !!home.folder;
    const marked = selected.has(path), isKeep = (keeps[home.id] ?? home.keep) === path;
    setReviewId(home.id); setPreview({ gid: home.id, path });
    setMenu({ x: e.clientX, y: e.clientY, items: [
      { heading: `${folders ? "Move to folder" : "Move to group"}${many ? ` (${ps.length} pictures)` : ""}` },
      { label: folders ? "+ New folder…" : "+ New group…", onClick: () => movePathsTo(new Set(ps), "new") },
      ...(!folders ? [{ label: "No match (belongs to no group)", kbd: "N", onClick: () => markNoMatch(new Set(ps)) }] : []),
      ...(!folders && classes.length ? [{ heading: "Put in class" }, ...classes.map((c) => ({ label: c, onClick: () => putInClass(c, undefined, new Set(ps)) }))] : []),
      ...(folders ? groups.filter((g) => g.id !== home.id && !!g.folder).map((g) => ({ label: `${g.rel ?? g.name} · ${g.members.length}`, onClick: () => movePathsTo(new Set(ps), g.id) })) : []),
      { divider: true },
      { label: marked ? "Unselect" : "Select", kbd: "Space", onClick: () => setSelected((s) => { const n = new Set(s); if (marked) n.delete(path); else n.add(path); return n; }) },
      ...(!isKeep && !home.name && !home.folder ? [{ label: "Keep this one", onClick: () => setKeeps((k) => ({ ...k, [home.id]: path })) }] : []),
      { label: "Open full size", onClick: () => window.open(api.imageUrl(path), "_blank", "noopener") },
      ...(!folders ? [{ label: "Never group this picture", onClick: () => { void api.neverGroup(ps).then(() => { markNoMatch(new Set(ps)); push("ok", "It will never be put in a group in later scans."); }).catch((er) => push("error", String(er instanceof Error ? er.message : er))); } }] : []),
      { divider: true },
      { label: "Delete", kbd: "Del", danger: true, onClick: () => deleteCurrent(ps) }] });
  };
  const openMenu = (e: React.MouseEvent, path?: string, idx?: number) => {
    e.preventDefault(); e.stopPropagation();
    if (!path) {
      setMenu({ x: e.clientX, y: e.clientY, items: [
        { label: "Paste into this folder", kbd: "Ctrl+V", onClick: () => void paste(), disabled: !clip || !query },
        { label: "New folder", kbd: "Ctrl+Shift+N", onClick: () => setMakingFolder(true), disabled: !query },
        { divider: true },
        { label: "Select all", kbd: "Ctrl+A", onClick: () => void selectAll(), disabled: !query },
        { label: "Refresh", kbd: "F5", onClick: refreshAll },
        { divider: true }, { label: "Keyboard shortcuts", kbd: "?", onClick: () => setHelp(true) }] });
      return;
    }
    let ps: string[];
    if (selected.has(path)) ps = [...selected]; else { setSelected(new Set([path])); ps = [path]; }
    if (idx !== undefined) { setFocusIdx(idx); setAnchor(idx); }
    const one = ps.length === 1;
    setMenu({ x: e.clientX, y: e.clientY, items: [
      { label: "Open", kbd: "Enter", disabled: !one, onClick: () => (idx !== undefined ? setLightbox(idx) : window.open(api.imageUrl(path), "_blank", "noopener")) },
      { divider: true },
      { label: "Copy", kbd: "Ctrl+C", onClick: () => copyPaths(false, ps) },
      { label: "Cut", kbd: "Ctrl+X", onClick: () => copyPaths(true, ps) },
      { label: "Paste into this folder", kbd: "Ctrl+V", onClick: () => void paste(), disabled: !clip },
      { divider: true },
      { label: "Rename", kbd: "F2", disabled: !one, onClick: () => renameCurrent(path) },
      { label: "Move to…", onClick: () => setFileAct({ kind: "move", paths: ps }) },
      { label: "Delete", kbd: "Del", danger: true, onClick: () => deleteCurrent(ps) },
      { divider: true },
      { label: "Select all", kbd: "Ctrl+A", onClick: () => void selectAll() }] });
  };

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && ((t.tagName === "INPUT" && (t as HTMLInputElement).type !== "checkbox") || t.tagName === "SELECT" || t.tagName === "TEXTAREA")) return;   // a tick box is not a text field: Esc and the arrows still work
      if (lightbox !== null || dialog || fileAct || menu || help || makingFolder || ask || compare) return;
      const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
      if (mod && !e.altKey && k === "b") { e.preventDefault(); setSideHidden((x) => !x); return; }
      if (mod && !e.altKey && k === "o") { e.preventDefault(); pickerRef.current(); return; }
      if (mod && !e.altKey && k === "a") { e.preventDefault(); void selectAll(); return; }
      if (mod && !e.altKey && (k === "c" || k === "x") && !window.getSelection()?.toString()) { e.preventDefault(); copyPaths(k === "x"); return; }
      if (mod && !e.altKey && k === "v") { e.preventDefault(); void paste(); return; }
      if (mod && !e.altKey && !e.shiftKey && k === "z") { e.preventDefault(); void undoLast(); return; }
      if (mod && e.shiftKey && k === "n") { e.preventDefault(); if (query) setMakingFolder(true); return; }
      if (e.altKey && !mod) {
        if (e.key === "ArrowUp") { e.preventDefault(); goUp(); } else if (e.key === "ArrowLeft") { e.preventDefault(); goHist(-1); } else if (e.key === "ArrowRight") { e.preventDefault(); goHist(1); }
        return;
      }
      if (mod) return;
      const onButton = !!t?.closest("button, a");
      if (e.key === "F5") { e.preventDefault(); refreshAll(); return; }
      if (e.key === "F2") { e.preventDefault(); renameCurrent(); return; }
      if (e.key === "F1" || (e.key === "?" && !onButton)) { e.preventDefault(); setHelp(true); return; }
      if (e.key === "Delete") { e.preventDefault(); deleteCurrent(); return; }
      if (e.key === "Backspace" && !onButton) { e.preventDefault(); goUp(); return; }
      if (mode === "duplicates" || mode === "grouped") { if (e.key === "Escape") { if (selected.size > 0) setSelected(new Set()); else setMode("gallery"); } else if (/^Digit[1-9]$/.test(e.code) && !onButton && !e.altKey) { const c = classes[Number(e.code.slice(5)) - 1 + (e.shiftKey ? 9 : 0)]; if (c) { e.preventDefault(); putInClass(c); } } else if (e.key.toLowerCase() === "a" && !onButton && !e.ctrlKey && !e.metaKey && !e.altKey) { const sg = reviewId !== null ? suggestions.get(reviewId) : undefined, g = visible.find((x) => x.id === reviewId); if (sg && g && !g.name) { e.preventDefault(); putInClass(sg.cls, g.id); } } else if (e.key.toLowerCase() === "i" && !onButton) setInspectorOpen((o) => !o); else if (e.key.toLowerCase() === "d" && !onButton && reviewId !== null) toggleDoneGroup(reviewId); else if (e.key.toLowerCase() === "c" && !onButton) { const g = visible.find((x) => x.id === reviewId); if (g && !g.folder && !g.auto) openCompare(g); } else if (e.key.toLowerCase() === "n" && !onButton) markNoMatch(selected.size ? new Set(selected) : preview ? new Set([preview.path]) : new Set()); return; }
      const inWidget = !!t?.closest('[role="treeitem"], [role="menu"], [role="radiogroup"]');
      const cols = Number((document.querySelector("[role=listbox]") as HTMLElement | null)?.dataset.cols ?? 1) || 1;
      if (e.key === "Escape") setSelected(new Set());
      else if (e.key.toLowerCase() === "i" && !onButton) setInspectorOpen((o) => !o);
      else if (inWidget) return;
      else if (e.key === "ArrowRight") { e.preventDefault(); moveSel(1, e.shiftKey); } else if (e.key === "ArrowLeft") { e.preventDefault(); moveSel(-1, e.shiftKey); }
      else if (e.key === "ArrowDown") { e.preventDefault(); moveSel(view === "grid" ? cols : 1, e.shiftKey); } else if (e.key === "ArrowUp") { e.preventDefault(); moveSel(view === "grid" ? -cols : -1, e.shiftKey); }
      else if (e.key === "Home") { e.preventDefault(); jumpSel(0, e.shiftKey); } else if (e.key === "End") { e.preventDefault(); jumpSel(imgs.total - 1, e.shiftKey); }
      else if (e.key === " " && !onButton && focusIdx !== null && focusItem) { e.preventDefault(); void toggle(focusIdx, focusItem, false); }
      else if (e.key === "Enter" && !onButton && focusIdx !== null) setLightbox(focusIdx);
    };
    window.addEventListener("keydown", h); return () => window.removeEventListener("keydown", h);
  });   // no dependency list: it reads the newest state on every key press

  const toggleDoneGroup = (id: number) => {
    if (hideDone && !custom.done.has(id)) {            // it is about to disappear: move on to the next group
      const i = visible.findIndex((g) => g.id === id), next = visible[i + 1] ?? visible[i - 1];
      if (next) setReviewId(next.id);
    }
    custom.toggleDone(id);
  };
  const mergeGroups = (from: number, to: number) => {
    const a = groups.find((g) => g.id === from), b = groups.find((g) => g.id === to);
    if (!a || !b) return;
    const ps = new Set(a.members.map((m) => m.path)), n = custom.moveInto(to, ps);
    if (n) { forgetPairs(ps); setSelected(new Set()); setReviewId(to); push("ok", `Merged ${plural(n)} into ${b.name ?? `Group ${b.id}`}. Ctrl+Z undoes it.`); }
  };
  /** The dropdown under the left preview: move just that picture into another group, or into another real folder in the By folder view. */
  const movePathsTo = useCallback((ps: Set<string>, target: number | "new") => {
    if (!ps.size) return;
    const one = ps.size === 1, what = one ? "the picture" : `${ps.size.toLocaleString()} pictures`, g = typeof target === "number" ? groups.find((x) => x.id === target) : null;
    const inFolders = groups.some((x) => x.folder);
    if (target === "new") {
      setAsk(inFolders ? { title: "New folder", label: "Folder name", action: "Make folder and move", onOk: (nf) => { if (query?.folder) setFileAct({ kind: "move", paths: [...ps], presetDest: query.folder, presetNew: nf }); } }
        : { title: "New group", label: "Group name", action: "Make group and move", onOk: (v) => { if (custom.moveTo(v, ps)) { forgetPairs(ps); push("ok", `Moved ${what} into ${v}`); } } });
      return;
    }
    if (inFolders) { if (g?.folder) setFileAct({ kind: "move", paths: [...ps], presetDest: g.folder }); return; }
    if (custom.moveInto(target, ps)) { forgetPairs(ps); setSelected((x) => { const n = new Set(x); ps.forEach((q) => n.delete(q)); return n; }); push("ok", `Moved ${what} into ${g?.name ?? g?.title ?? `Group ${target}`}`); }
  }, [groups, custom, query?.folder, push, forgetPairs]);
  /** Put pictures into a class (a group with that name). The selected pictures go; with nothing selected the whole open group goes, and the app jumps to the next group. */
  const { suggestions } = useSuggest(visible, reviewId, mode === "duplicates" && scanner.scan?.sensitivity !== "vehicle", classes);   // By class is already decided: no second, low-confidence "Accept" chip
  const putInClass = useCallback((name: string, gid?: number, only?: Set<string>) => {
    if (groups.some((g) => g.folder)) { push("info", "Classes work in the Duplicates view, not in By folder"); return; }
    const act = groups.find((g) => g.id === (gid ?? reviewId)), whole = !only && (gid !== undefined || selected.size === 0);
    if (whole && (!act || act.auto)) { push("info", "Select some pictures first, then pick the class"); return; }
    const ps = only ? new Set(only) : whole ? new Set(act!.members.map((m) => m.path)) : new Set(selected);
    if (!ps.size) return;
    if (whole && ps.size > 100 && !window.confirm(`Put all ${ps.size.toLocaleString()} pictures of this group in ${name}?`)) return;
    const at = visible.findIndex((g) => g.id === (gid ?? reviewId));
    const n = custom.moveTo(name, ps);
    if (!n) { push("info", `Those pictures are already in ${name}`); return; }
    forgetPairs(ps);
    api.learn(name, [...ps]).catch(() => {});                  // remembered for the next scan (quietly off where the class helper is not set up)
    setSelected((x) => { const z = new Set(x); ps.forEach((q) => z.delete(q)); return z; });
    push("ok", `Put ${plural(n)} in ${name}${mode === "duplicates" ? ". It moved to the Grouped page" : ""}. Ctrl+Z undoes it.`);
    if (whole) {                                          // on to the next group that is not labelled yet
      const next = visible.slice(at + 1).find((g) => !g.name && !g.auto && !custom.done.has(g.id));
      if (next) { setReviewId(next.id); setPreview({ gid: next.id, path: next.keep }); }
    }
  }, [groups, visible, reviewId, selected, custom, push, mode, forgetPairs]);
  const classCounts = useMemo(() => new Map(groups.filter((g) => g.name && !g.auto).map((g) => [g.name!.toLowerCase(), g.members.length])), [groups]);
  /** "No match": put pictures that belong to no group into one group called No match (made the first time, added to after that). */
  const markNoMatch = useCallback((ps: Set<string>) => {
    if (!ps.size || groups.some((g) => g.folder)) return;
    const auto = groups.find((g) => g.auto), n = auto ? custom.moveInto(auto.id, ps) : custom.moveTo("No match", ps);
    if (n) { forgetPairs(ps); setSelected((x) => { const z = new Set(x); ps.forEach((q) => z.delete(q)); return z; }); push("ok", `Put ${plural(n)} in No match. Ctrl+Z undoes it.`); }
  }, [groups, custom, push, forgetPairs]);
  useEffect(() => {
    if (scanner.scan?.status !== "done" || mode !== "duplicates") return;
    let rej: Set<string>; try { rej = new Set(JSON.parse(localStorage.getItem(rejectedKey) ?? "[]") as string[]); } catch { return; }
    const hit = groups.filter((g) => category(g, new Set()) !== "other" && rej.has(groupKey(g)) && !handledReject.current.has(groupKey(g)));
    if (!hit.length) return;
    hit.forEach((g) => handledReject.current.add(groupKey(g)));
    markNoMatch(new Set(hit.flatMap((g) => g.members.map((m) => m.path))));
  }, [groups, scanner.scan?.status, mode, rejectedKey, markNoMatch]);
  const [similarOpen, setSimilarOpen] = useState(false);
  const okPairs = useMemo(() => new Set(pairs.ok.map(([a, b]) => pairKey(a, b))), [pairs]);
  const noPairs = useMemo(() => new Set(pairs.no.map(([a, b]) => pairKey(a, b))), [pairs]);
  /** Put the two pictures in one group: into the real group one of them is already in, else into a new "Same vehicle" group. Returns false when nothing needed doing. */
  const joinPair = useCallback((a: string, b: string): boolean => {
    const ga = groups.find((g) => g.members.some((m) => m.path === a)), gb = groups.find((g) => g.members.some((m) => m.path === b));
    if (!ga || !gb || (ga.id === gb.id && !ga.auto)) return false;      // two pictures that are both in No match still need a group of their own
    const real = (g: DupGroup) => !g.auto && !g.folder;
    if (real(ga)) return custom.moveInto(ga.id, new Set([b])) > 0;
    if (real(gb)) return custom.moveInto(gb.id, new Set([a])) > 0;
    const n = groups.filter((g) => g.name && /^Same vehicle \d+$/.test(g.name)).length + 1;
    return custom.moveTo(`Same vehicle ${n}`, new Set([a, b])) > 0;
  }, [groups, custom]);
  const approvePair = useCallback((a: string, b: string) => { savePairs({ ...pairs, ok: [...pairs.ok, [a, b]] }); handledPair.current.add(pairKey(a, b)); if (joinPair(a, b)) push("ok", "Put the two pictures in one group. Ctrl+Z undoes the move."); }, [pairs, savePairs, joinPair, push]);
  /** Look-alike pairs -> groups. A No match picture joins the real group it looks most like; groups of the same-looking vehicle (Re-ID 80%+) merge; No match look-alikes make a "Looks alike N" group. */
  const approveMany = useCallback((list: { a: string; b: string; reid: number }[]) => {
    const real = (g: DupGroup) => !g.auto && !g.folder, home = new Map<string, DupGroup>();
    groups.forEach((g) => g.members.forEach((m) => home.set(m.path, g)));
    const node = (path: string) => { const g = home.get(path); return g && real(g) ? `g${g.id}` : `p${path}`; };
    const up = new Map<string, string>(); const root = (x: string): string => { let r = x; while ((up.get(r) ?? r) !== r) r = up.get(r)!; return r; };
    list.forEach(({ a, b, reid }) => { const A = node(a), B = node(b); if (A === B) return; if (A[0] === "g" && B[0] === "g" && reid < 0.8) return; up.set(root(A), root(B)); });
    const comps = new Map<string, string[]>(); [...new Set(list.flatMap((x) => [node(x.a), node(x.b)]))].forEach((x) => { const r = root(x); (comps.get(r) ?? comps.set(r, []).get(r)!).push(x); });
    let n = groups.filter((g) => g.name && /^Looks alike \d+$/.test(g.name)).length, joined = 0, merged = 0, made = 0;
    comps.forEach((nodes) => {
      const gs = nodes.filter((x) => x[0] === "g").map((x) => groups.find((g) => g.id === Number(x.slice(1)))!).filter(Boolean).sort((p, q) => q.members.length - p.members.length);
      const pics = new Set(nodes.filter((x) => x[0] === "p").map((x) => x.slice(1)));
      if (gs.length) {
        const to = gs[0].id;
        gs.slice(1).forEach((g) => { const k = custom.moveInto(to, new Set(g.members.map((m) => m.path))); if (k) merged += 1; });
        joined += custom.moveInto(to, pics);
      } else if (pics.size > 1) { n += 1; if (custom.moveTo(`Looks alike ${n}`, pics) > 0) made += 1; }
    });
    push("ok", joined || merged || made ? `${joined} No match picture${joined === 1 ? "" : "s"} joined a group, ${merged} group${merged === 1 ? "" : "s"} merged, ${made} new "Looks alike" group${made === 1 ? "" : "s"}. Check them. Ctrl+Z undoes it.` : "Nothing to group.");
  }, [groups, custom, push]);
  /** Looser: each No match picture joins the real group it looks most like (best pair wins), even when it is only the same type of vehicle. */
  const attachMany = useCallback((list: { a: string; b: string; reid: number }[]) => {
    const real = (g: DupGroup) => !g.auto && !g.folder, home = new Map<string, DupGroup>();
    groups.forEach((g) => g.members.forEach((m) => home.set(m.path, g)));
    const best = new Map<string, { gid: number; reid: number }>();
    list.forEach(({ a, b, reid }) => { for (const [x, y] of [[a, b], [b, a]]) { const gx = home.get(x), gy = home.get(y); if (gx?.auto && gy && real(gy) && reid > (best.get(x)?.reid ?? 0)) best.set(x, { gid: gy.id, reid }); } });
    const by = new Map<number, Set<string>>(); best.forEach((v, path) => (by.get(v.gid) ?? by.set(v.gid, new Set()).get(v.gid)!).add(path));
    let joined = 0; by.forEach((paths, gid) => { joined += custom.moveInto(gid, paths); });
    push("ok", joined ? `${joined} No match picture${joined === 1 ? "" : "s"} joined the group they look most like. Check them. Ctrl+Z undoes it.` : "Nothing to attach.");
  }, [groups, custom, push]);
  const rejectPair = useCallback((a: string, b: string) => savePairs({ ...pairs, no: [...pairs.no, [a, b]] }), [pairs, savePairs]);
  const handledPair = useRef<Set<string>>(new Set());
  useEffect(() => { handledPair.current = new Set(); }, [pairsKey, scanner.scan?.status === "running"]);
  useEffect(() => {                                   // a fresh scan makes the groups again: approved pairs are joined again, one per pass
    if (scanner.scan?.status !== "done" || mode !== "duplicates") return;
    for (const [a, b] of pairs.ok) {
      const k = pairKey(a, b); if (handledPair.current.has(k)) continue;
      const has = (x: string) => groups.some((g) => g.members.some((m) => m.path === x)); if (!has(a) || !has(b)) continue;   // the groups are not loaded yet (or a file is gone): try again on the next pass
      if (joinPair(a, b)) { handledPair.current.add(k); return; }      // only a move that happened counts as done; the groups may still be changing (a rejected group goes to No match first)
    }
  }, [groups, pairs, scanner.scan?.status, mode, joinPair]);
  const movePreviewTo = useCallback((target: number | "new") => { if (preview) movePathsTo(new Set([preview.path]), target); }, [preview, movePathsTo]);
  const afterUndo = useCallback(() => { pathsCache.current = null; imgs.refresh(); setTreeKey((k) => k + 1); if (scanner.scan?.sensitivity === "folders") void scanner.start(recursiveScan, "folders", apart); else scanner.reload(); }, [imgs, scanner]);   // eslint-disable-line react-hooks/exhaustive-deps
  const onLocalFolder = (e: React.ChangeEvent<HTMLInputElement>) => {
    const list = [...(e.target.files ?? [])]; e.target.value = "";
    const pics = list.filter((f) => /\.(jpe?g|png|bmp|tiff?|webp|gif|jfif|ppm|pgm|ico|avif|heic)$/i.test(f.name) && !f.name.startsWith("."))
      .map((f) => { const parts = (f.webkitRelativePath || f.name).split("/"); return { file: f, rel: parts.slice(1).join("/") || f.name }; });
    if (!pics.length) { push("info", list.length ? "There are no pictures in that folder" : "No folder was chosen"); return; }
    setLocalPick({ name: (list[0].webkitRelativePath || "").split("/")[0] || "Uploaded folder", files: pics });
  };
  const openPicker = useCallback(async () => {
    if (picking.current) return;
    picking.current = true;
    try {
      if (canAdd === false) { localInput.current?.click(); return; }   // another computer: its own folder chooser opens; the pictures are then copied to the server
      if (inDesktop()) {                                    // the desktop app: the system's own folder chooser
        const p = await pickFolderNative("Open folder", query?.folder ?? null);
        if (p) await chooseRoot(p);
        return;
      }
      const w = await api.places().catch(() => null);
      if (!w?.native) { setDialog("open"); return; }       // another computer, or no desktop chooser here: use the built-in one
      push("info", "Choose a folder in the window that just opened on the main computer");
      const r = await api.nativePick(query?.folder ?? null);
      if (r.path) await chooseRoot(r.path);
    } catch { setDialog("open"); }
    finally { picking.current = false; }
  }, [query?.folder, canAdd]); // eslint-disable-line react-hooks/exhaustive-deps
  pickerRef.current = () => void openPicker();
  /** A folder that a visitor copied over from their own computer lives under .../uploads/<id>/. Removing it deletes only that copy. */
  const uploadId = (path: string) => path.match(/[\\/]uploads[\\/]([a-f0-9]{16})[\\/]/)?.[1] ?? null;
  const removeUpload = async (path: string) => {
    const id = uploadId(path); if (!id) return;
    if (!window.confirm(`Remove the copy of “${baseName(path)}” from the main computer?\n\nOnly the copy that this website made is deleted. The folder on your own computer is not touched.`)) return;
    try {
      await api.uploadRemove(id); setRoots(await api.roots()); setRecent(await api.recent().catch(() => []));
      if (query && uploadId(query.folder) === id) goHome();
      push("ok", "The copy was removed");
    } catch (e) { push("error", e instanceof Error ? e.message : String(e)); }
  };
  /** Save the names of the selected pictures as a list (CSV), relative to the folder that was opened: handy to delete them yourself on your own computer. */
  const downloadList = (paths: string[]) => {
    if (!paths.length) return;
    const info = new Map<string, { group: string; size: number }>();
    groups.forEach((g) => g.members.forEach((m) => info.set(m.path, { group: g.name ?? g.rel ?? `Group ${g.id}`, size: m.size })));
    const q = (x: string) => `"${x.replace(/"/g, '""')}"`;
    const rows = paths.map((p) => {
      const root = roots.filter((r) => isInside(p, r.path)).sort((a, b) => b.path.length - a.path.length)[0];
      const rel = root ? baseName(root.path) + p.slice(root.path.length) : p;
      const i = info.get(p);
      return [q(rel), q(i?.group ?? ""), String(i?.size ?? "")].join(",");
    });
    const blob = new Blob(["\ufeff" + ["file,group,size_bytes", ...rows].join("\r\n") + "\r\n"], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `selected-pictures-${baseName(query?.folder ?? "folder")}.csv`;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    push("ok", `Saved a list of ${plural(paths.length)}`);
  };
  const removeRoot = async (r: Root) => {
    if (uploadId(r.path)) { await removeUpload(r.path); return; }
    if (!window.confirm(`Remove “${r.path}” from the Library?\n\nNo files are deleted. The app only loses access until you open the folder again.`)) return;
    try {
      await api.removeRoot(r.id); setRoots(await api.roots());
      if (query && isInside(query.folder, r.path)) { setQueryState(null); setSelected(new Set()); setFocusItem(null); setFocusIdx(null); }
      push("ok", "Folder removed from the Library");
    } catch (e) { push("error", e instanceof Error ? e.message : String(e)); }
  };
  const openOnRecent = async (p: string) => {
    try { const r = await api.addRoot(p); setRoots(await api.roots()); openFolder(r.opened, true); } catch (e) { push("error", e instanceof Error ? e.message : String(e)); api.forgetRecent(p).then(() => api.recent()).then(setRecent).catch(() => {}); }
  };
  const onSort = (k: SortKey) => setQuery((o) => ({ ...o, sort: k, order: o.sort === k && o.order === "asc" ? "desc" : "asc" }));
  const step = useCallback((d: number) => {
    if (lightbox === null) return;
    const n = Math.min(imgs.total - 1, Math.max(0, lightbox + d)); imgs.ensure(n, n); setLightbox(n); setFocusIdx(n);
    const it = imgs.getItem(n); if (it) setFocusItem(it); setScrollTick((t) => t + 1);
  }, [lightbox, imgs]);
  const lbItem = lightbox !== null ? imgs.getItem(lightbox) : undefined;
  const closeLightbox = useCallback(() => setLightbox(null), []);
  const closeDialog = useCallback(() => setDialog(null), []);
  /** Back to the Home page: the list of folders and the Open folder button. Nothing is closed or lost; every folder is one click away. */
  const goHome = () => { setSection("home"); setQueryState(null); setSelected(new Set()); setFocusItem(null); setFocusIdx(null); setAnchor(null); setLightbox(null); setCompare(null); setMode("gallery"); pathsCache.current = null; };
  // The top tabs and the icon column go to the same four places.
  const activeTab: Tab = !query ? section : mode === "gallery" ? "folders" : mode;
  const tabCounts = { folders: roots.length, duplicates: query ? pendingCount : 0, grouped: query ? groupedPics : 0 };
  const onTab = (t: Tab) => {
    if (t === "home") { goHome(); return; }
    if (t === "folders") { if (query) setMode("gallery"); else setSection("folders"); return; }
    if (!query) { push("info", `Open a folder first. Then ${t === "duplicates" ? "Duplicates" : "Grouped"} shows its pictures.`); setSection("folders"); return; }
    setMode(t);
  };
  const [topText, setTopText] = useState("");                         // the search box while a folder is open (waits a moment before it filters)
  useEffect(() => { setTopText(query?.q ?? ""); }, [query?.q, query?.folder]);
  useEffect(() => {
    if (!query || mode !== "gallery" || topText === query.q) return;
    const t = setTimeout(() => setQuery((o) => ({ ...o, q: topText })), 220);
    return () => clearTimeout(t);
  });

  const [themeChoice, , setThemeChoice] = useTheme();
  const menus = inDesktop() ? buildMenus({
    hasFolder: !!query, mode, scanning: scanner.scan?.status === "running", hasGroups: visible.length > 0, hasSelection: selected.size > 0 || (mode === "duplicates" ? !!preview : !!focusItem),
    sensitivity, recursive: recursiveScan, apart, hideDone, inspectorOpen, theme: themeChoice,
    recent: recent.slice(0, 5).map((p) => ({ label: baseName(p), open: () => void openOnRecent(p) })),
    openFolder: () => void openPicker(), goHome, refresh: refreshAll, exit: () => void appWindow()?.close(),
    undo: () => void undoLast(), cut: () => copyPaths(true), copy: () => copyPaths(false), paste: () => void paste(), selectAll: () => void selectAll(), clearSelection: () => setSelected(new Set()),
    setMode, compare: () => { const g = visible.find((x) => x.id === reviewId) ?? visible[0]; if (g) openCompare(g); }, toggleInspector: () => setInspectorOpen((o) => !o), setTheme: setThemeChoice,
    zoomIn: () => setZoom(getZoom() + ZOOM_STEP), zoomOut: () => setZoom(getZoom() - ZOOM_STEP), zoomReset: () => setZoom(1), shortcuts: () => setHelp(true),
    scan: () => { setMode("duplicates"); startScan(); }, stopScan: () => void scanner.cancel(), setSensitivity,
    autoSelect: () => setSelected((s) => { const n = new Set(s); visible.forEach((g) => { if (g.name || g.folder) return; const k = keeps[g.id] ?? g.keep; g.members.forEach((m) => { if (m.path === k) n.delete(m.path); else n.add(m.path); }); }); return n; }),
    deleteAllCopies: () => { const ps = visible.filter((g) => !g.name && !g.folder).flatMap((g) => g.members.filter((m) => m.path !== (keeps[g.id] ?? g.keep)).map((m) => m.path)); if (ps.length) deleteCurrent(ps); else push("info", "There are no extra copies"); },
    moveFiles: () => { const ps = targets(); if (ps.length) setFileAct({ kind: "move", paths: ps }); else push("info", "Select a picture first"); },
    deleteFiles: () => deleteCurrent(), rename: () => renameCurrent(), newFolder: () => setMakingFolder(true),
    toggleRecursive: () => setRecursiveScan((v) => !v), toggleApart: () => setApart((v) => !v), toggleHideDone: () => setHideDone((v) => !v),
    settings: () => setDialog("settings"), about: () => push("info", "CloneX 0.1.0. It runs entirely on this computer, and your pictures are never uploaded."),
  }) : [];
  return (
    <div className="flex h-full flex-col">
      {inDesktop() && <TitleBar menus={menus} title={query ? baseName(query.folder) : undefined} />}
      <div className="flex min-h-0 flex-1">
        <AppRail active={activeTab} counts={tabCounts} onTab={onTab} onSettings={() => setDialog("settings")} onHelp={() => setHelp(true)} />
        <div className="flex min-w-0 flex-1 flex-col">
        <TopBar search={query ? topText : homeSearch} setSearch={query ? setTopText : setHomeSearch}
          searchLabel={query ? "Search file names…" : "Search pictures, folders, classes…"} searchEnabled={!query || mode === "gallery"} local={canAdd !== false} />
        <div className="flex min-h-0 flex-1">
        {!sideHidden && !!query && <Sidebar onHide={() => setSideHidden(true)} onDropPaths={(ps, dest, copy) => void dropOn(ps, dest, copy)} roots={roots} current={query?.folder ?? null} onOpenDialog={() => void openPicker()}
          groupsSlot={query && (mode === "grouped" || (mode === "duplicates" && dupStep === "results")) ? <><GroupPicker groups={visible} activeId={reviewId} setActiveId={setReviewId} labelled={progress.labelled} total={progress.total} doneCount={progress.doneCount} hideDone={hideDone} setHideDone={setHideDone} /><PreviewPanel onMoveOne={movePreviewTo} classes={classes} onClassOne={(c) => { if (preview) putInClass(c, undefined, new Set([preview.path])); }} groups={groups} preview={preview} active={groups.find((g) => g.id === reviewId) ?? groups[0] ?? null} keeps={keeps} setKeep={(gid, p) => setKeeps((k) => ({ ...k, [gid]: p }))} selected={selected} setSelected={(f) => setSelected(f)} /></> : undefined}
          onOpen={(p) => openFolder(p)} onRemoveRoot={removeRoot} reloadKey={treeKey} />}
        <main className="flex min-w-0 flex-1 flex-col bg-canvas">
          {query && <WorkspaceHeader mode={mode} setMode={setMode} dupBadge={pendingCount || null} groupedBadge={groupedPics || null} query={query} roots={roots} setQuery={setQuery} onOpen={openFolder} total={unfilteredTotal} bytesTotal={folderBytes} view={view} setView={setView}
            inspectorOpen={inspectorOpen} toggleInspector={() => setInspectorOpen((o) => !o)} sideHidden={sideHidden} toggleSide={() => setSideHidden((x) => !x)}
            scanControls={query && dupStep === "results" ? <ResultsBar recursive={recursiveScan} setRecursive={setRecursiveScan} scan={scanner.scan} groups={scanner.groups} sensitivity={sensitivity} setSensitivity={setSensitivity} apart={apart} setApart={setApart} onStart={() => startScan()} onPause={() => void scanner.pause()} onResume={() => void scanner.resume()} onStop={() => void scanner.cancel()} onBack={() => setDupStep("setup")} /> : undefined} scanInfo={query && dupStep === "results" ? <ScanInfo recursive={recursiveScan} setRecursive={setRecursiveScan} scan={scanner.scan} groups={scanner.groups} sensitivity={sensitivity} setSensitivity={setSensitivity} apart={apart} setApart={setApart} onStart={() => startScan()} onPause={() => void scanner.pause()} onResume={() => void scanner.resume()} onStop={() => void scanner.cancel()} /> : undefined} />}
          {mode === "gallery" && query && <CommandBar query={query} setQuery={setQuery} extCounts={imgs.extCounts} total={imgs.total} selectedCount={selected.size} cardMin={cardMin} setCardMin={setCardMin} fit={fit} setFit={setFit}
            onOpenFolder={() => void openPicker()} onAction={(kind) => setFileAct({ kind, paths: [...selected] })} onSelectAll={selectAll} onClearSelection={() => setSelected(new Set())}
            onRefresh={() => { imgs.refresh(); setTreeKey((k) => k + 1); pathsCache.current = null; }} />}
          {mode === "duplicates" && query && dupStep === "setup" ? (
            <ScanSetup folder={query.folder} recursive={recursiveScan} setRecursive={setRecursiveScan} scan={scanner.scan} groups={scanner.groups} sensitivity={sensitivity} setSensitivity={setSensitivity} apart={apart} setApart={setApart} onStart={() => startScan()} onPause={() => void scanner.pause()} onResume={() => void scanner.resume()} onStop={() => void scanner.cancel()} onShowSaved={() => setDupStep("results")} onForce={() => startScan(true)} />
          ) : (mode === "duplicates" || mode === "grouped") && query ? (
            <DuplicateFinder grouped={mode === "grouped"} groupedCount={groupedPics} folder={query.folder} recursive={recursiveScan} setRecursive={setRecursiveScan} scan={scanner.scan} groups={visible} catFilter={catFilter} setCatFilter={setCatFilter} catCounts={catCounts} sortBy={sortBy} setSortBy={(v) => { if (v === "nomatch" && !groups.some((g) => g.auto)) { push("info", "There is no \"No match\" group. Every picture found a group."); return; } setSortBy(v); }} sensitivity={sensitivity} setSensitivity={setSensitivity}
              apart={apart} setApart={setApart} onStart={() => startScan()} onPause={() => void scanner.pause()} onResume={() => void scanner.resume()} onStop={() => void scanner.cancel()}
              onAction={(kind, paths) => setFileAct({ kind, paths })} onExport={() => setFileAct({ kind: "export", paths: [] })} keeps={keeps} setKeep={(gid, p) => setKeeps((k) => ({ ...k, [gid]: p }))} selected={selected} setSelected={(f) => setSelected(f)} activeId={reviewId} onMoveTo={moveToGroup} thumbPx={thumbPx} setThumbPx={setThumbPx} onMoveInto={moveIntoGroup} onUndoMove={custom.undo} canUndoMove={custom.canUndo} previewed={preview && !selected.size ? 1 : 0} onMoveToFolder={(dest, nf) => { const ps = [...picked()]; if (ps.length) setFileAct({ kind: "move", paths: ps, presetDest: dest, presetNew: nf }); }}
              listSlot={<GroupList sortBy={sortBy} onFindSimilar={() => setSimilarOpen(true)} isUncertain={(g) => !["label", "folders", "vehicle"].includes(scanner.scan?.sensitivity ?? "") && category(g, approved) === "unsure"} onApprove={approveGroup} onReject={(g) => { rejectGroup(g); markNoMatch(new Set(g.members.map((m) => m.path))); }} onCompare={(g) => openCompare(g)} canDeleteCopies={scanner.scan?.sensitivity !== "label" && scanner.scan?.sensitivity !== "folders" && scanner.scan?.sensitivity !== "vehicle"} onDeleteExtras={(paths) => deleteCurrent(paths)} done={custom.done} onToggleDone={toggleDoneGroup} onMerge={mergeGroups} onMovePaths={movePathsTo} onNoMatch={markNoMatch} onDownloadList={downloadList} classes={classes} classCounts={classCounts} onPickClass={(c) => putInClass(c)} onClassifyGroup={(id, c) => putInClass(c, id)} onPutClass={(name, paths, gid) => putInClass(name, gid, paths)} onCopyPaths={(ps) => { const out = ps.map((x) => pathToCopy(x, canAdd !== false, netMaps)); void copyText(out.map((o) => o.text).join("\n")).then((ok) => push(ok ? "ok" : "error", ok ? `Copied ${ps.length === 1 ? "1 path" : `${ps.length.toLocaleString()} paths`}.${out[0]?.note ? " " + out[0].note : ""}` : "Could not copy. Select the pictures and use Download list instead.")); }} suggestions={suggestions} onEditClasses={() => setDialog("settings")} mergeTargets={groups} onContext={openGroupMenu} thumbPx={thumbPx} setThumbPx={setThumbPx} onPutBack={(ps) => { custom.putBack(ps); setSelected((s) => { const n = new Set(s); ps.forEach((x) => n.delete(x)); return n; }); }} onDelete={custom.remove} onRename={custom.rename} groups={visible} activeId={reviewId} setActiveId={setReviewId} selected={selected} setSelected={(f) => setSelected(f)} preview={preview} setPreview={setPreview} keeps={keeps} status={scanner.scan?.status === "running" ? "running" : scanner.scan?.status === "done" ? "done" : "idle"} />} />
          ) : (
          <Gallery section={section} search={homeSearch} onRemoveRoot={removeRoot} onRemoveCopy={(p) => void removeUpload(p)} canAdd={canAdd} onContext={(it, idx, e) => openMenu(e, it.path, idx)} onBlankContext={(e) => openMenu(e)} onDragStart={startDrag} total={imgs.total} getItem={imgs.getItem} ensure={imgs.ensure} view={view} cardMin={cardMin} fit={fit} selected={selected} focusIdx={focusIdx} scrollTick={scrollTick}
            onClickItem={clickItem} onToggle={toggle} onOpen={setLightbox} onOpenFolder={() => void openPicker()} roots={roots} recent={recent} onPickFolder={(p) => void openOnRecent(p)} sort={query?.sort ?? "name"} order={query?.order ?? "asc"} onSort={onSort}
            loading={imgs.loading} error={imgs.error} hasFolder={!!query} filtered={filtered} />
          )}
        </main>
        {inspectorOpen && mode === "gallery" && <Inspector dup={{ scanned: scanner.scan?.status === "done", group: focusGroup, isKeep: !!focusGroup && !!focusItem && (keeps[focusGroup.id] ?? focusGroup.keep) === focusItem.path, onReview: () => { setReviewId(focusGroup?.id ?? null); setMode("duplicates"); } }} item={focusItem} selectedCount={selected.size} roots={roots} onOpenLightbox={() => focusIdx !== null && setLightbox(focusIdx)} onClose={() => setInspectorOpen(false)} onClearSelection={() => setSelected(new Set())} />}
        </div>
        </div>
      </div>
      <StatusBar scan={scanner.scan} folder={query?.folder ?? null} total={unfilteredTotal} filteredTotal={imgs.total} filtered={filtered} selected={selected.size} loading={imgs.loading} />
      {similarOpen && <SimilarDialog groups={groups} approved={okPairs} rejected={noPairs} onApprove={approvePair} onApproveMany={approveMany} onAttach={attachMany} onReject={rejectPair} onClose={() => setSimilarOpen(false)} />}
      {ask && <NameDialog title={ask.title} label={ask.label} action={ask.action} onOk={ask.onOk} onClose={() => setAsk(null)} />}
      {fileAct?.kind === "move" && <MoveDialog presetDest={fileAct.presetDest} presetNew={fileAct.presetNew} paths={fileAct.paths} folders={[...new Set([...roots.map((r) => r.path), ...recent])]} start={query?.folder ?? null} onClose={() => setFileAct(null)} authorise={authorise} onChanged={afterChange} onUndone={afterUndo} />}
      {fileAct?.kind === "export" && <ExportDialog groups={groups.filter((g) => g.name && !g.auto).map((g) => ({ id: g.id, name: g.name!, paths: g.members.map((m) => m.path) }))} unsorted={groups.reduce((n, g) => n + (!g.name && !g.auto ? g.members.length : 0), 0)} isHost={canAdd !== false} selected={selected} folders={[...new Set([...roots.map((r) => r.path), ...recent])]} start={query?.folder ?? null} authorise={authorise} onClose={() => setFileAct(null)} onChanged={afterChange} onUndone={afterUndo} />}
      {fileAct?.kind === "delete" && <DeleteDialog paths={fileAct.paths} onClose={() => setFileAct(null)} onChanged={afterChange} onUndone={afterUndo} />}
      {fileAct?.kind === "rename" && <RenameDialog paths={fileAct.paths} onClose={() => setFileAct(null)} onChanged={afterChange} onUndone={afterUndo} />}
      <input ref={localInput} type="file" multiple hidden aria-hidden="true" tabIndex={-1} onChange={onLocalFolder} {...({ webkitdirectory: "", directory: "" } as Record<string, string>)} />
      {localPick && <UploadDialog pick={localPick} onClose={() => setLocalPick(null)} onDone={async (path) => { setLocalPick(null); try { setRoots(await api.roots()); } catch { /* the list refreshes later */ } openFolder(path, true); push("ok", `Opened ${baseName(path)}. Your pictures were copied to the main computer.`); }} />}
      {dialog === "open" && <OpenFolderDialog home={session.home} start={query?.folder ?? null} onClose={closeDialog} onChoose={chooseRoot} onOpenExisting={(p) => { setDialog(null); openFolder(p, true); }} />}
      {dialog === "settings" && <SettingsDialog roots={roots} onRemoveRoot={removeRoot} onClose={closeDialog} classes={classes} onSaveClasses={saveClasses} isHost={canAdd !== false} netMaps={netMaps} onSaveNetMaps={saveNetMaps} />}
      {compare && compareGroup && (
        <CompareDialog group={compareGroup} keepPath={keeps[compareGroup.id] ?? compareGroup.keep} otherPath={compare.other} marked={selected.has(compare.other)}
          groupIndex={visible.findIndex((g) => g.id === compareGroup.id)} groupCount={visible.length}
          onClose={() => setCompare(null)} onOther={(path) => setCompare({ gid: compareGroup.id, other: path })} onGroup={stepCompareGroup}
          onKeep={(path) => { setKeeps((k) => ({ ...k, [compareGroup.id]: path })); const o = compareGroup.members.find((m) => m.path !== path)?.path; if (o) setCompare({ gid: compareGroup.id, other: o }); }}
          onToggleMark={(path) => setSelected((s) => { const n = new Set(s); if (n.has(path)) n.delete(path); else n.add(path); return n; })}
          onNotSame={(path) => { const rest = compareGroup.members.filter((m) => m.path !== path); markNoMatch(new Set([path])); const keepP = keeps[compareGroup.id] ?? compareGroup.keep; const nxt = rest.find((m) => m.path !== keepP); if (rest.length >= 2 && nxt) setCompare({ gid: compareGroup.id, other: nxt.path }); else setCompare(null); }} />)}
      {lightbox !== null && lbItem && <Lightbox item={lbItem} index={lightbox} total={imgs.total} onClose={closeLightbox} onStep={step} />}
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
      {help && <ShortcutsDialog onClose={() => setHelp(false)} />}
      {makingFolder && query && <NameDialog title="New folder" label="Folder name" action="Create" onOk={(n) => void createFolder(n)} onClose={() => setMakingFolder(false)} />}
      <Toasts toasts={toasts} dismiss={dismiss} />
    </div>
  );
}
