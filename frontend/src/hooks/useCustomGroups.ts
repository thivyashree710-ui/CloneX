import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../services/api";
import type { DupGroup, DupMember } from "../types";

/** A group the person made and named. It only exists in the app: no file is moved until they export. */
interface Custom { id: number; name: string; members: DupMember[] }
type Into = Record<number, DupMember[]>;      // pictures moved into a group the scan made (kept until the next scan)
const KEY = (folder: string) => "dif.custom:" + folder;

/** Manual regrouping for the open folder: named groups of your own, and moving pictures between any groups. `shown` is what the list displays. */
export function useCustomGroups(folder: string | null, scanGroups: DupGroup[], scanSig: number | null, scanReady: boolean) {
  const [list, setList] = useState<Custom[]>([]);
  const [into, setInto] = useState<Into>({});
  const [done, setDone] = useState<Set<number>>(new Set());            // groups marked "done" (ids; yours are negative)
  const [steps, setSteps] = useState(0);
  const [hydrated, setHydrated] = useState<string | null>(null);
  const [applied, setApplied] = useState<string | null>(null);
  const history = useRef<{ list: Custom[]; into: Into }[]>([]);
  const loaded = useRef<string | null>(null);
  const saved = useRef<{ sig: number | null; into: Into; done: number[] } | null>(null);
  const latest = useRef<{ folder: string; data: unknown } | null>(null);

  // 1. Load what was saved for this folder (on the server, so it survives a restart and works from any computer).
  useEffect(() => {
    loaded.current = null; history.current = []; saved.current = null; latest.current = null;
    setSteps(0); setInto({}); setDone(new Set()); setHydrated(null); setApplied(null);
    if (!folder) { setList([]); return; }
    let dead = false;
    let local: Custom[] = [];
    try { const v = localStorage.getItem(KEY(folder)); local = v ? (JSON.parse(v) as Custom[]) : []; } catch { /* ignore */ }
    api.getWork(folder).then((r) => {
      if (dead) return;
      const d = r.data as { custom?: Custom[]; sig?: number | null; into?: Into; done?: number[] } | null;
      setList(d?.custom ?? local);
      saved.current = d ? { sig: d.sig ?? null, into: d.into ?? {}, done: d.done ?? [] } : null;
    }).catch(() => { if (!dead) setList(local); })
      .finally(() => { if (!dead) { loaded.current = folder; setHydrated(folder); } });
    return () => { dead = true; };
  }, [folder]);

  // 2. Once the scan is known: if it is the same scan the work was saved against, bring back the moves and "done" marks. A new scan numbers its groups again, so start clean.
  useEffect(() => {
    if (!folder || hydrated !== folder || !scanReady || scanSig === null) return;
    const key = `${folder}|${scanSig}`;
    if (applied === key) return;
    const s = saved.current;
    if (s && s.sig === scanSig) { setInto(s.into); setDone(new Set(s.done)); } else { setInto({}); setDone(new Set()); }
    history.current = []; setSteps(0); setApplied(key);
  }, [hydrated, folder, scanSig, scanReady, applied]);

  // 3. Save a moment after every change.
  const ready = !!folder && applied === `${folder}|${scanSig}`;
  useEffect(() => {
    if (!folder || !ready) return;
    const data = { custom: list, into, done: [...done], sig: scanSig };
    saved.current = { sig: scanSig, into, done: [...done] };
    latest.current = { folder, data };
    try { if (list.length) localStorage.setItem(KEY(folder), JSON.stringify(list)); else localStorage.removeItem(KEY(folder)); } catch { /* private mode or full */ }
    const h = window.setTimeout(() => { api.putWork(folder, data).catch(() => {}); latest.current = null; }, 100);
    return () => window.clearTimeout(h);
  }, [list, into, done, ready, folder, scanSig]);
  useEffect(() => {                                                    // closing the tab inside that moment must not lose the last change
    const flush = () => { const l = latest.current; if (l) { latest.current = null; api.putWork(l.folder, l.data, true).catch(() => {}); } };
    const vis = () => { if (document.visibilityState === "hidden") flush(); };
    window.addEventListener("pagehide", flush); document.addEventListener("visibilitychange", vis);
    return () => { window.removeEventListener("pagehide", flush); document.removeEventListener("visibilitychange", vis); };
  }, []);

  const shown = useMemo<DupGroup[]>(() => {
    const taken = new Set<string>();
    list.forEach((c) => c.members.forEach((m) => taken.add(m.path)));
    Object.values(into).forEach((ms) => ms.forEach((m) => taken.add(m.path)));
    const mine: DupGroup[] = list.map((c) => ({ id: c.id, name: c.name, method: "near", stage: "closest", similarity: 100, keep: c.members[0].path, members: c.members }));
    const rest = scanGroups.map((g) => {
      if (!taken.size) return g;
      const members = [...g.members.filter((m) => !taken.has(m.path)), ...(into[g.id] ?? [])];
      return { ...g, members, keep: members.some((m) => m.path === g.keep) ? g.keep : members[0]?.path ?? g.keep };
    }).filter((g) => g.members.length > 0);
    return [...mine, ...rest];
  }, [list, into, scanGroups]);

  const remember = useCallback(() => { history.current.push({ list, into }); if (history.current.length > 50) history.current.shift(); setSteps(history.current.length); }, [list, into]);
  const find = useCallback((paths: Set<string>) => { const found = new Map<string, DupMember>(); shown.forEach((g) => g.members.forEach((m) => { if (paths.has(m.path)) found.set(m.path, m); })); return found; }, [shown]);
  const strip = (ms: DupMember[], found: Map<string, DupMember>) => ms.filter((m) => !found.has(m.path));

  /** Move these pictures into the group with this name. A new name makes a new group. Returns how many moved. */
  const moveTo = useCallback((rawName: string, paths: Set<string>) => {
    const name = rawName.trim().replace(/\s+/g, " ");
    const found = find(paths);
    if (!name || !found.size) return 0;
    remember();
    const add = [...found.values()];
    setInto((cur) => Object.fromEntries(Object.entries(cur).map(([k, ms]) => [k, strip(ms, found)])));
    setList((cur) => {
      const left = cur.map((c) => ({ ...c, members: strip(c.members, found) }));
      const same = left.find((c) => c.name.toLowerCase() === name.toLowerCase());
      const next = same ? left.map((c) => (c === same ? { ...c, members: [...c.members, ...add] } : c))
        : [{ id: -(Math.max(0, ...cur.map((c) => -c.id)) + 1), name, members: add }, ...left];
      return next.filter((c) => c.members.length > 0);
    });
    return found.size;
  }, [find, remember]);

  /** Move these pictures into a group that already exists: one of yours, or one the scan made. Returns how many moved. */
  const moveInto = useCallback((targetId: number, paths: Set<string>) => {
    const target = shown.find((g) => g.id === targetId);
    if (!target) return 0;
    const here = new Set(target.members.map((m) => m.path));
    const found = find(new Set([...paths].filter((x) => !here.has(x))));
    if (!found.size) return 0;
    remember();
    const add = [...found.values()];
    setInto((cur) => {
      const n: Into = Object.fromEntries(Object.entries(cur).map(([k, ms]) => [k, strip(ms, found)]));
      if (targetId > 0) n[targetId] = [...(n[targetId] ?? []), ...add];
      return n;
    });
    setList((cur) => cur.map((c) => ({ ...c, members: targetId < 0 && c.id === targetId ? [...strip(c.members, found), ...add] : strip(c.members, found) })).filter((c) => c.members.length > 0));
    return found.size;
  }, [shown, find, remember]);

  /** Send pictures back to the groups the scan made (also used when files were moved or deleted, so they leave every list). */
  const putBack = useCallback((paths: Set<string>) => {
    const gone = new Map([...paths].map((x) => [x, null as unknown as DupMember]));
    setList((cur) => cur.map((c) => ({ ...c, members: strip(c.members, gone) })).filter((c) => c.members.length > 0));
    setInto((cur) => Object.fromEntries(Object.entries(cur).map(([k, ms]) => [k, strip(ms, gone)])));
  }, []);
  const remove = useCallback((id: number) => { remember(); setList((cur) => cur.filter((c) => c.id !== id)); }, [remember]);
  const rename = useCallback((id: number, raw: string) => { const name = raw.trim().replace(/\s+/g, " "); if (name) { remember(); setList((cur) => cur.map((c) => (c.id === id ? { ...c, name } : c))); } }, [remember]);
  const undo = useCallback(() => { const h = history.current.pop(); if (!h) return; setList(h.list); setInto(h.into); setSteps(history.current.length); }, []);
  const summary = useMemo(() => list.map((c) => ({ id: c.id, name: c.name, count: c.members.length })), [list]);

  const toggleDone = useCallback((id: number) => setDone((cur) => { const n = new Set(cur); if (n.has(id)) n.delete(id); else n.add(id); return n; }), []);

  return { done, toggleDone, shown, summary, moveTo, moveInto, putBack, remove, rename, undo, canUndo: steps > 0 };
}
