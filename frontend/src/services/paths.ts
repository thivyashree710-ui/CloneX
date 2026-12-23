/** Path helpers that work for both `/home/me/pics` and `C:\Users\me\Pictures`. The server sends paths in its own style; these never assume one. */
const win = (p: string) => /^[a-zA-Z]:[\\/]/.test(p) || p.startsWith("\\\\");
const key = (p: string) => { const n = p.replace(/\\/g, "/").replace(/\/+$/, ""); return win(p) ? n.toLowerCase() : n; };
export const sepOf = (p: string): "/" | "\\" => (p.includes("\\") && !p.includes("/") ? "\\" : "/");

/** True when `p` is `root` itself or lies inside it. */
export const isInside = (p: string, root: string): boolean => { const a = key(p), r = key(root); return a === r || a.startsWith(r + "/"); };

/** The folder that contains `p` (the same style as `p`). Returns "" when there is none. */
export const parentOf = (p: string): string => {
  const t = p.replace(/[\\/]+$/, ""), i = Math.max(t.lastIndexOf("/"), t.lastIndexOf("\\"));
  return i > 0 ? t.slice(0, i) : i === 0 ? t.slice(0, 1) : "";
};

/** The folder names between `root` and `folder`, in order. */
export const partsBelow = (folder: string, root: string): string[] => folder.slice(root.replace(/[\\/]+$/, "").length).split(/[\\/]/).filter(Boolean);
export const joinPath = (base: string, seg: string): string => base.replace(/[\\/]+$/, "") + sepOf(base) + seg;
