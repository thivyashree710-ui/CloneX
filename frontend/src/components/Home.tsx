import { useEffect, useState } from "react";
import { Check, ChevronRight, Clock, FolderOpen, Hash, Images, Upload, X } from "lucide-react";
import { api } from "../services/api";
import { baseName } from "../services/format";
import type { Root } from "../types";
import hero1 from "../assets/hero-1.jpg";
import hero2 from "../assets/hero-2.jpg";
import hero3 from "../assets/hero-3.jpg";

interface Info { total: number | null; thumbs: string[]; groupPics: number | null; classed: number | null }

/** Real numbers only. A figure stays hidden until the app has really counted it. */
function useFolderInfo(folders: string[]) {
  const [info, setInfo] = useState<Record<string, Info>>({});
  const [exported, setExported] = useState<number | null>(null);
  const key = folders.join("|");
  useEffect(() => {
    let dead = false;
    folders.forEach((f) => {
      const q = { folder: f, recursive: true, sort: "name" as const, order: "asc" as const, ext: [], q: "" };
      Promise.all([api.images(q, 0, 4).catch(() => null), api.latestScan(f).catch(() => null), api.getWork(f).catch(() => null)]).then(([page, scan, work]) => {
        if (dead) return;
        const done = scan && scan.status === "done";
        const custom = (work?.data as { custom?: { members?: unknown[] }[] } | null)?.custom;
        setInfo((m) => ({ ...m, [f]: {
          total: page ? page.total : null,
          thumbs: page ? page.items.map((i) => api.thumbUrl(i.path, 160, i.mtime_ns)) : [],
          groupPics: done ? scan.exact_files + scan.near_files : null,
          classed: Array.isArray(custom) ? custom.reduce((t, g) => t + (g.members?.length ?? 0), 0) : null,
        } }));
      });
    });
    return () => { dead = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  useEffect(() => {
    let dead = false;
    api.ops().then((o) => { if (!dead) setExported(o.filter((x) => !x.undone && /_grouped$/.test(x.dest ?? "")).reduce((t, x) => t + x.count, 0)); }).catch(() => {});
    return () => { dead = true; };
  }, []);
  return { info, exported };
}

const isUpload = (f: string) => /[\\/]uploads[\\/][a-f0-9]{16}[\\/]/.test(f);
const n = (v: number) => v.toLocaleString();

export function HomePage({ section, search, onOpen, roots, recent, onPick, canAdd, onRemoveCopy, onRemoveRoot }:
  { section: "home" | "folders"; search: string; onRemoveCopy: (path: string) => void; onRemoveRoot: (r: Root) => void; onOpen: () => void; roots: Root[]; recent: string[]; onPick: (p: string) => void; canAdd: boolean | null }) {
  const seen = new Set<string>();
  const all = [...roots.map((r) => r.path), ...recent].filter((p) => (seen.has(p) ? false : (seen.add(p), true)));
  const remote = canAdd === false;
  const { info, exported } = useFolderInfo(all);
  const needle = search.trim().toLowerCase();
  const folders = needle ? all.filter((f) => baseName(f).toLowerCase().includes(needle) || f.toLowerCase().includes(needle)) : all;
  const known = all.filter((f) => info[f]);
  const sum = (pick: (i: Info) => number | null) => known.reduce((t, f) => t + (pick(info[f]) ?? 0), 0);
  const stats = [
    { icon: <Hash size={22} />, value: n(sum((i) => i.total)), label: "pictures in your folders", show: known.length > 0 },
    { icon: <Images size={22} />, value: n(sum((i) => i.groupPics)), label: "pictures in copy groups", show: known.some((f) => info[f].groupPics !== null) },
    { icon: <Check size={22} />, value: n(sum((i) => i.classed)), label: "already in a class", show: known.some((f) => info[f].classed !== null) },
    { icon: <Upload size={22} />, value: n(exported ?? 0), label: "pictures exported", show: exported !== null },
  ].filter((s) => s.show);
  const shown = section === "home" ? folders.slice(0, 3) : folders;

  const card = (f: string) => {
    const i = info[f];
    const root = roots.find((r) => r.path === f);
    return (
      <li key={f} className="group relative overflow-hidden rounded-xl border border-line bg-card">
        <button type="button" onClick={() => onPick(f)} title={f} className="t-colors block w-full p-[18px] text-left hover:bg-card-hi">
          <div className="grid h-[96px] grid-cols-4 gap-2.5">
            {(i?.thumbs.length ? i.thumbs : [null, null, null, null]).map((t, k) => t ? <img key={k} src={t} alt="" loading="lazy" className="h-full w-full rounded-md object-cover" /> : <span key={k} className="rounded-md bg-card-hi" />)}
          </div>
          <div className="mt-3.5 flex items-center gap-3">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[18px] font-medium">{baseName(f)}</span>
              <span className="block truncate text-[14px] text-ink-dim">{i?.total != null ? `${n(i.total)} pictures` : "Counting…"}{isUpload(f) ? " · copy sent from another computer" : ""}</span>
            </span>
            <ChevronRight size={20} aria-hidden="true" className="shrink-0 text-ink-dim" />
          </div>
        </button>
        {isUpload(f)
          ? <button type="button" onClick={() => onRemoveCopy(f)} title="Delete this copy from the main computer. Your own folder is not touched." className="t-colors absolute top-2 right-2 rounded-md bg-canvas/85 px-2 py-1 text-[12.5px] text-ink-dim hover:text-danger">Delete copy</button>
          : root && section === "folders" && !remote ? <button type="button" onClick={() => onRemoveRoot(root)} title="Take this folder off the list. The folder and its pictures are not touched." aria-label={`Remove ${baseName(f)} from the list`} className="t-colors absolute top-2 right-2 flex h-7 w-7 items-center justify-center rounded-md bg-canvas/85 text-ink-dim hover:text-danger"><X size={15} aria-hidden="true" /></button> : null}
      </li>
    );
  };

  return (
    <div id="workspace" className="flex-1 overflow-auto px-6 py-6">
      <div className="anim-pop mx-auto flex max-w-[1240px] flex-col gap-7">
        {section === "home" && (
          <section className="flex min-h-[262px] items-center justify-between gap-8 overflow-hidden rounded-xl border border-line bg-card px-10 py-8">
            <div className="max-w-[640px]">
              <h1 className="text-[44px] leading-[1.12] font-bold tracking-[-0.01em] whitespace-nowrap">Sort thousands of pictures<br />in minutes.</h1>
              <p className="mt-4 max-w-[540px] text-[18px] leading-[1.5] text-ink-dim">{remote ? `Choose a folder on your own computer. Its pictures are copied over the network to the main computer (${window.location.hostname}) and checked there. Your own files are not changed.` : "Pick a folder on this computer. We find the copies, you confirm the class, and everything stays on your PC."}</p>
              <div className="mt-6 flex flex-wrap gap-3">
                <button type="button" onClick={onOpen} className="t-colors t-press inline-flex h-11 items-center gap-2.5 rounded-lg bg-accent px-5 text-[17px] font-medium text-on-accent hover:opacity-90"><FolderOpen size={20} aria-hidden="true" />{remote ? "Choose a folder on this computer" : "Choose a folder"}</button>
                {all[0] && <button type="button" onClick={() => onPick(all[0])} className="t-colors inline-flex h-11 items-center gap-2.5 rounded-lg border border-line-strong px-5 text-[17px] font-medium hover:bg-card-hi"><Clock size={19} aria-hidden="true" />Continue last scan</button>}
              </div>
            </div>
            <div aria-hidden="true" className="pointer-events-none hidden shrink-0 grid-cols-3 gap-3.5 rounded-xl border border-line bg-canvas/60 p-3.5 xl:grid">
              {[{ img: hero1, name: "labelling_testing" }, { img: hero2, name: "tracktor_labelled" }, { img: hero3, name: "low_conf_crops" }].map((c) => {
                const mine = all.find((f) => baseName(f) === c.name);
                const total = mine ? info[mine]?.total : null;
                return (
                  <div key={c.name} className="w-[138px] rounded-xl border border-line bg-card p-2">
                    <img src={c.img} alt="" className="h-[122px] w-full rounded-lg object-cover" />
                    <div className="mt-2 truncate text-[11px] font-medium">{c.name}</div>
                    <div className="truncate text-[10px] text-ink-dim">{total != null ? `${n(total)} pictures` : "\u00a0"}</div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        <section aria-labelledby="recent-h">
          <div className="mb-3.5 flex items-center justify-between">
            <h2 id="recent-h" className="flex items-center gap-3 text-[22px] font-semibold"><span aria-hidden="true" className="h-6 w-[5px] rounded-full bg-ink" />{section === "home" ? "Recent folders" : "My folders"}</h2>
            {section === "home"
              ? <span className="text-[14.5px] text-ink-dim">Only folders you opened on this PC</span>
              : <button type="button" onClick={onOpen} className="t-colors t-press inline-flex h-10 items-center gap-2 rounded-lg bg-accent px-4 text-[15px] font-medium text-on-accent hover:opacity-90"><FolderOpen size={17} aria-hidden="true" />{remote ? "Choose a folder on this computer" : "Open a folder"}</button>}
          </div>
          {shown.length === 0 ? (
            <p className="rounded-xl border border-dashed border-line-strong p-5 text-[15px] text-ink-dim">{needle ? "No folder matches your search." : remote ? "No folders are on the main computer yet. Choose a folder on this computer." : "Folders you open will be listed here."}</p>
          ) : (
            <ul className="grid gap-5 [grid-template-columns:repeat(auto-fill,minmax(330px,1fr))]">{shown.map(card)}</ul>
          )}
        </section>

        {section === "home" && stats.length > 0 && (
          <section aria-label="Totals" className="grid gap-5 [grid-template-columns:repeat(auto-fit,minmax(240px,1fr))]">
            {stats.map((s) => (
              <div key={s.label} className="flex items-center gap-4 rounded-xl border border-line bg-card px-5 py-[18px]">
                <span aria-hidden="true" className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-card-hi text-ink-dim">{s.icon}</span>
                <span><span className="tabular block text-[28px] leading-none font-semibold">{s.value}</span><span className="mt-1.5 block text-[14.5px] text-ink-dim">{s.label}</span></span>
              </div>
            ))}
          </section>
        )}
      </div>
    </div>
  );
}
