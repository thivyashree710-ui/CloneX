"""Copies the labelled reference set and the saved class corrections into the app. Folder paths of this computer are removed (only class/file name is kept).
   python pack_ref.py <website data folder> <app data folder>"""
import shutil, sys
from pathlib import Path
import numpy as np

src, out = Path(sys.argv[1]), Path(sys.argv[2])
ref = src / "vehicle_ref"
if not (ref / "dinov2_base_224.xml").is_file():
    sys.exit(print("   NOTE: no reference set found, so this build has no By class scan"))
(out / "vehicle_ref").mkdir(parents=True, exist_ok=True)
for f in ref.glob("dinov2_base_224.*"):
    shutil.copy2(f, out / "vehicle_ref" / f.name)
for c in sorted(ref.glob("chunk_*.npz")):
    z = np.load(c, allow_pickle=False)
    names = [f"{Path(p).parent.name}/{Path(p).name}" for p in z["paths"].tolist()]
    np.savez(out / "vehicle_ref" / c.name, paths=np.array(names), emb=z["emb"])
own = src / "learned" / "learned.npz"
if own.is_file():
    z = np.load(own, allow_pickle=False); (out / "learned").mkdir(parents=True, exist_ok=True)
    names = [f"shipped{i}/{Path(p).name}" for i, p in enumerate(z["paths"].tolist())]
    np.savez(out / "learned" / "learned.npz", paths=np.array(names), labels=z["labels"], emb=z["emb"])
print("   reference set and corrections packed")
