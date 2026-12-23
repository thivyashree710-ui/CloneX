import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../services/api";
import type { DupGroup } from "../types";

export interface Suggestion { cls: string; conf: number; second: string; secondConf: number; folder?: boolean }
const keyOf = (g: DupGroup) => `${g.id}:${g.members.length}:${g.members[0]?.path ?? ""}`;
/** up to 3 pictures spread over the group */
const sample = (g: DupGroup) => { const n = g.members.length, k = Math.min(3, n); return Array.from({ length: k }, (_, i) => g.members[Math.floor((i * n) / k)].path); };

/** Asks the server which class each group looks like (the open group first, then all the others in order). It only suggests: you press Accept. */
const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, "");
/** The class named by the folder the pictures are already in (e.g. .../two_Wheeler/x.jpg), when every picture of the group is in a folder of the same class. */
const fromFolder = (g: DupGroup, classes: string[]): string | null => {
  let found: string | null = null;
  for (const m of g.members) {
    const dir = m.path.split(/[\\/]/).slice(-2, -1)[0] ?? "";
    const c = classes.find((x) => norm(x) === norm(dir));
    if (!c || (found && found !== c)) return null;
    found = c;
  }
  return found;
};

export function useSuggest(groups: DupGroup[], activeId: number | null, on: boolean, classes: string[]) {
  const [avail, setAvail] = useState(false);
  const [tick, setTick] = useState(0);
  const cache = useRef(new Map<string, Suggestion | null>());
  const busy = useRef(false);
  const latest = useRef({ groups, activeId, on, classes });
  latest.current = { groups, activeId, on, classes };
  useEffect(() => { if (on) api.suggestStatus().then((r) => setAvail(r.available)).catch(() => setAvail(false)); }, [on]);
  useEffect(() => {
    if (!on || busy.current) return;
    const go = async () => {
      busy.current = true;
      try {
        for (;;) {
          const { groups: gs, activeId: a, on: still } = latest.current;
          if (!still) break;                                  // left the Duplicates view: stop
          const at = Math.max(0, gs.findIndex((g) => g.id === a));
          const todo = (g: DupGroup) => !g.name && !g.auto && !g.folder && g.members.length > 0 && !cache.current.has(keyOf(g));
          let next: DupGroup | undefined;                      // the open group first, then on down the list, then back to the top
          for (let i = 0; i < gs.length && !next; i++) { const g = gs[(at + i) % gs.length]; if (todo(g)) next = g; }
          if (!next) break;
          const k = keyOf(next);
          const fc = fromFolder(next, latest.current.classes);
          if (fc) { cache.current.set(k, { cls: fc, conf: 1, second: "", secondConf: 0, folder: true }); setTick((t) => t + 1); continue; }   // the folder already says it: no guessing
          cache.current.set(k, null);
          try {
            if (!avail) continue;
            const r = await api.suggest(sample(next));
            if (r.class) cache.current.set(k, { cls: r.class, conf: r.conf ?? 0, second: r.second ?? "", secondConf: r.second_conf ?? 0 });
          } catch { /* leave it without a suggestion */ }
          setTick((t) => t + 1);
        }
      } finally { busy.current = false; }
    };
    void go();
  }, [on, avail, groups, activeId, tick, classes]);
  const map = useMemo(() => {
    const m = new Map<number, Suggestion>();
    for (const g of groups) { const s = cache.current.get(keyOf(g)); if (s) m.set(g.id, s); }
    return m;
  }, [groups, tick]);   // eslint-disable-line react-hooks/exhaustive-deps
  return { suggestions: map, available: avail };
}
