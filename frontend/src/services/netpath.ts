/** The file path to copy for a picture.
 *  - On the computer that runs the app: the real path on its disk.
 *  - From another computer, for a folder you opened from your own computer: the path of that folder on YOUR computer
 *    (a browser cannot read it, so you type it once when you open the folder; without it you get the path inside the folder).
 *  - From another computer, for a folder that lives on the server: its network path, if one is set in Settings.
 */
export interface NetMap { local: string; network: string }
const UPLOAD = /^(.*?[\\/])uploads[\\/]([a-f0-9]{16})[\\/]([^\\/]+)[\\/](.+)$/;
export const uploadBaseKey = (id: string) => `dif.upbase.${id}`;

const sepOf = (p: string) => (p.includes("\\") && !p.includes("/") ? "\\" : p.startsWith("\\\\") ? "\\" : "/");
const join = (base: string, rest: string) => { const sep = sepOf(base); return base.replace(/[\\/]+$/, "") + sep + rest.split(/[\\/]/).join(sep); };

export function pathToCopy(path: string, host: boolean, maps: NetMap[]): { text: string; note?: string } {
  if (host) return { text: path };
  const up = UPLOAD.exec(path);
  if (up) {
    let base = ""; try { base = localStorage.getItem(uploadBaseKey(up[2])) ?? ""; } catch { /* private mode */ }
    if (base) return { text: join(base, up[4]) };
    return { text: `${up[3]}/${up[4]}`, note: "That is the path inside the folder you opened. Next time type where the folder is on your computer, and the full path is copied." };
  }
  const hit = [...maps].sort((a, b) => b.local.length - a.local.length).find((m) => path === m.local || path.startsWith(m.local.replace(/\/+$/, "") + "/"));
  if (hit) return { text: join(hit.network, path.slice(hit.local.replace(/\/+$/, "").length).replace(/^\//, "")) };
  return { text: path, note: "No network path is set for this folder, so this is the path on the server. The person who runs the app can add one in Settings." };
}
