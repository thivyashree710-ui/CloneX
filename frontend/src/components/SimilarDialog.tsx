import { useEffect, useMemo, useState } from "react";
import { api, type SimilarPair } from "../services/api";
import type { DupGroup } from "../types";
import { Btn, Modal } from "./ui";

export const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
const SECTIONS: { cat: SimilarPair["category"]; title: string; help: string }[] = [
  { cat: "exact", title: "Exact duplicates", help: "The files are identical." },
  { cat: "same", title: "Same vehicle candidates", help: "Re-ID, colour and fine details agree. Check, then approve." },
  { cat: "uncertain", title: "Uncertain matches", help: "Look alike, but the app could not prove it. Many are the same vehicle, some are another vehicle of the same kind." },
];

/** Find Similar Vehicles: the closest look-alikes of the pictures that matched nothing, side by side. Nothing is grouped until a person approves a pair. */
export function SimilarDialog(p: { groups: DupGroup[]; rejected: Set<string>; approved: Set<string>; onApprove: (a: string, b: string) => void; onApproveMany: (pairs: { a: string; b: string; reid: number }[]) => void; onAttach: (pairs: { a: string; b: string; reid: number }[]) => void; onReject: (a: string, b: string) => void; onClose: () => void }) {
  const [job, setJob] = useState<{ done: number; total: number; pairs: SimilarPair[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let dead = false, timer = 0;
    const queries = [...p.groups.filter((g) => g.auto).flatMap((g) => g.members.map((m) => m.path)), ...p.groups.filter((g) => !g.auto && !g.folder).map((g) => g.keep)];   // No match pictures and one picture of every real group, so look-alike groups are found too
    const pool = p.groups.flatMap((g) => g.members.map((m) => m.path));
    api.similarStart(queries, pool).then(({ id }) => {
      const poll = () => api.similarGet(id).then((j) => {
        if (dead) return;
        if (j.status === "error") { setErr(j.error ?? "The search failed."); return; }
        setJob({ done: j.done, total: j.total, pairs: j.status === "done" ? j.pairs : [] });
        if (j.status === "running") timer = window.setTimeout(poll, 1500);
      }).catch((e) => !dead && setErr(String(e.message ?? e)));
      poll();
    }).catch((e) => !dead && setErr(String(e.message ?? e)));
    return () => { dead = true; window.clearTimeout(timer); };
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  const where = useMemo(() => { const m = new Map<string, { label: string; auto: boolean; id: number; mtime: number }>(); p.groups.forEach((g) => g.members.forEach((x) => m.set(x.path, { label: g.auto ? "No match" : g.name ?? `Group ${g.id}`, auto: !!g.auto, id: g.id, mtime: x.mtime_ns }))); return m; }, [p.groups]);
  const shown = useMemo(() => (job?.pairs ?? []).filter((x) => {
    const A = where.get(x.a), B = where.get(x.b);
    if (!A || !B || p.rejected.has(pairKey(x.a, x.b)) || p.approved.has(pairKey(x.a, x.b))) return false;
    return A.auto || B.auto || A.id !== B.id;          // a pair already in one group needs no decision
  }), [job, where, p.rejected, p.approved]);
  const finished = !!job && job.pairs.length >= 0 && job.done >= job.total && !err;
  const Pic = ({ path }: { path: string }) => {
    const w = where.get(path);
    return <figure className="m-0 flex flex-col items-center gap-1"><img src={api.thumbUrl(path, 220, w?.mtime)} alt={path.split("/").pop() ?? ""} className="h-[170px] w-[170px] rounded-sm border border-line bg-canvas object-contain" /><figcaption className="text-[12px] text-ink-dim"><span title={path}>{path.split("/").pop()}</span> · {w?.label ?? "?"}</figcaption></figure>;
  };
  return (
    <Modal title="Find similar vehicles" onClose={p.onClose} width={760}>
      <div className="min-h-0 flex-1 overflow-y-auto p-4 text-[14px]">
        {err && <p role="alert" className="text-danger">The search could not finish: {err}</p>}
        {!err && !finished && <p>Searching… {job ? `${job.done.toLocaleString()} of ${job.total.toLocaleString()}` : "starting"}. The first search reads every picture once; later searches are quick.</p>}
        {finished && shown.length === 0 && <p>No more look-alikes to check. Pictures you rejected stay rejected.</p>}
        {finished && SECTIONS.map((s) => {
          const rows = shown.filter((x) => x.category === s.cat); if (!rows.length) return null;
          return <section key={s.cat} className="mb-5"><h3 className="text-[15px] font-semibold">{s.title} ({rows.length})</h3><p className="mb-2 text-ink-dim">{s.help}</p>
            {rows.map((x) => <div key={pairKey(x.a, x.b)} className="mb-3 rounded-md border border-line p-3">
              <div className="flex items-start justify-center gap-4"><Pic path={x.a} /><Pic path={x.b} /></div>
              <p className="mt-2 text-center text-[12px] text-ink-dim tabular">Re-ID {Math.round(x.reid * 100)}% · colour {Math.round(x.colour * 100)}% · {x.inliers} matching details{x.kind === "two-wheeler" ? " · two-wheeler rule (stricter)" : ""}{x.lineup > 0 ? ` · line-up ${Math.round(x.lineup * 100)}%` : ""}</p>
              <div className="mt-2 flex justify-center gap-2"><Btn size="sm" variant="primary" onClick={() => p.onApprove(x.a, x.b)}>Same vehicle ✓</Btn><Btn size="sm" variant="secondary" onClick={() => p.onReject(x.a, x.b)}>Not the same</Btn></div>
            </div>)}
          </section>;
        })}
      </div>
      <div className="flex items-center justify-between gap-3 border-t border-line p-3">
        {(() => { const att = shown.filter((x) => x.category !== "exact" && x.reid >= 0.65 && ((where.get(x.a)?.auto && !where.get(x.b)?.auto) || (where.get(x.b)?.auto && !where.get(x.a)?.auto)));
          return finished && att.length > 0 ? <Btn variant="secondary" title="Every No match picture joins the matched group it looks most like (same type of vehicle, Re-ID 65% or more). It is looser than Group all look-alikes, so check the groups after. Ctrl+Z undoes it." onClick={() => { p.onAttach(att.map((x) => ({ a: x.a, b: x.b, reid: x.reid }))); p.onClose(); }}>Match No match to groups ({att.length})</Btn> : null; })()}
        {(() => { const group = shown.filter((x) => x.category !== "exact" && x.reid >= 0.75);
          return finished && group.length > 0 ? <Btn variant="secondary" title="No match pictures join the group they look most like (Re-ID 75% or more), No match look-alikes make new Looks alike groups, and groups of the same-looking vehicle (80% or more) are merged. Ctrl+Z undoes it." onClick={() => { p.onApproveMany(group.map((x) => ({ a: x.a, b: x.b, reid: x.reid }))); p.onClose(); }}>Group all look-alikes ({group.length} pairs)</Btn> : <span />; })()}
        <Btn variant="ghost" onClick={p.onClose}>Close</Btn></div>
    </Modal>
  );
}
