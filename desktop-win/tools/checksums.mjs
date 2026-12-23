// Writes SHA256SUMS.txt for every release file in dist/ (installers, zip, AppImage, deb). Run: node tools/checksums.mjs
import { createHash } from "node:crypto";
import { createReadStream, readdirSync, writeFileSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
const dist = join(dirname(fileURLToPath(import.meta.url)), "..", "dist");
const keep = /^CloneX-.*\.(exe|zip|AppImage|deb|tar\.gz)$/;
const sha = (f) => new Promise((res, rej) => { const h = createHash("sha256"); createReadStream(f).on("data", (d) => h.update(d)).on("end", () => res(h.digest("hex"))).on("error", rej); });
const files = readdirSync(dist).filter((n) => keep.test(n) && statSync(join(dist, n)).isFile()).sort();
if (!files.length) { console.error("No release files in dist/"); process.exit(1); }
let out = "";
for (const n of files) out += `${await sha(join(dist, n))}  ${n}\n`;
writeFileSync(join(dist, "SHA256SUMS.txt"), out);
console.log(out.trim());
