import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError } from "../services/api";
import type { DupGroup, ScanStatus, Sensitivity } from "../types";

/** Owns the duplicate scan for the open folder: starts/stops it, polls progress, and loads the finished groups. */
export function useScan(folder: string | null, onError: (m: string) => void) {
  const [scan, setScan] = useState<ScanStatus | null>(null);
  const [groups, setGroups] = useState<DupGroup[]>([]);
  const [readyFor, setReadyFor] = useState<string | null>(null);
  const alive = useRef(0);

  const loadGroups = useCallback(async (s: ScanStatus, token: number) => {
    const all: DupGroup[] = [];
    for (let off = 0; off < 10_000; off += 500) {
      const r = await api.scanGroups(s.id, off);
      all.push(...r.groups);
      if (all.length >= r.total || r.groups.length === 0) break;
    }
    // The pictures that matched nothing come last, as one group the app made itself: "No match".
    if (s.sensitivity !== "folders" && (s.ungrouped_total ?? 0) > 0) {
      const u = await api.scanUngrouped(s.id).catch(() => null);
      if (u && u.members.length) all.push({ id: Math.max(0, ...all.map((g) => g.id)) + 1, method: "near", stage: "closest", similarity: 0, keep: u.members[0].path, members: u.members, name: "No match", auto: true, hidden: Math.max(0, u.total - u.members.length) });
    }
    if (token === alive.current) setGroups(all);
  }, []);

  // Forget results when the folder changes, then pick up an earlier or still-running scan of that folder.
  useEffect(() => {
    const token = ++alive.current;
    setScan(null); setGroups([]); setReadyFor(null);
    if (!folder) return;
    api.latestScan(folder).then(async (s) => {
      if (!s || token !== alive.current || s.folder !== folder) return;
      if (s.status === "done") await loadGroups(s, token).catch(() => {});       // groups first, so "done" never shows with an empty list
      if (token === alive.current) setScan(s);
    }).catch(() => {})
      .finally(() => { if (token === alive.current) setReadyFor(folder); });
  }, [folder, loadGroups]);

  // Poll while running.
  useEffect(() => {
    if (!scan || scan.status !== "running") return;
    const token = alive.current;
    let busy = false;                                                          // a slow group load must not be started twice
    const h = window.setInterval(async () => {
      if (busy) return;
      busy = true;
      try {
        const s = await api.scanStatus(scan.id);
        if (token !== alive.current) return;
        if (s.status === "done") await loadGroups(s, token);                  // load the groups before showing "done"
        if (token !== alive.current) return;
        setScan(s);
        if (s.status === "error") onError(s.message || "The scan failed");
      } catch (e) {
        window.clearInterval(h);
        if (e instanceof ApiError && e.status === 404) { setScan(null); onError("The website was restarted, so this scan stopped. Start it again."); }
        else onError(e instanceof Error ? e.message : String(e));
      }
      finally { busy = false; }
    }, 500);
    return () => window.clearInterval(h);
  }, [scan?.id, scan?.status, loadGroups, onError]); // eslint-disable-line react-hooks/exhaustive-deps

  const start = useCallback(async (recursive: boolean, sensitivity: Sensitivity, apart = false, force = false): Promise<ScanStatus | null> => {
    if (!folder) return null;
    try { setGroups([]); const sc = await api.startScan(folder, recursive, sensitivity, apart, force); setScan(sc); return sc; }
    catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      onError(m);
      return null;
    }
  }, [folder, onError]);

  // After pictures are moved elsewhere, take them out of the shown groups (a group left with one picture is no longer a duplicate).
  const drop = useCallback((paths: string[]) => {
    const gone = new Set(paths);
    setGroups((gs) => gs.map((g) => { const members = g.members.filter((m) => !gone.has(m.path)); return { ...g, members, keep: members.some((m) => m.path === g.keep) ? g.keep : members[0]?.path ?? g.keep }; }).filter((g) => g.members.length >= 2));
  }, []);
  const reload = useCallback(() => { if (scan?.status === "done") void loadGroups(scan, alive.current).catch(() => {}); }, [scan, loadGroups]);

  const cancel = useCallback(async () => { if (scan?.status === "running") { try { setScan(await api.cancelScan(scan.id)); }
    catch (e) { if (e instanceof ApiError && e.status === 404) setScan(null); else onError(e instanceof Error ? e.message : String(e)); } } }, [scan, onError]);

  const pause = useCallback(async () => { if (scan?.status === "running") setScan(await api.pauseScan(scan.id).catch(() => scan)); }, [scan]);
  const resume = useCallback(async () => { if (scan?.status === "running") setScan(await api.resumeScan(scan.id).catch(() => scan)); }, [scan]);

  return { scan, groups, drop, reload, ready: !!folder && readyFor === folder, start, cancel, pause, resume, running: scan?.status === "running" };
}
