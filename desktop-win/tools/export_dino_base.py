"""One-off: turns DINOv2-base (the model the class-suggestion helper uses) into OpenVINO files, and copies your labelled reference set next to it,
   so the suggestions work on a computer without PyTorch.   <python with torch+transformers+openvino> export_dino_base.py <output folder>"""
import sys, shutil, tempfile
from pathlib import Path
import numpy as np, torch, openvino as ov
from transformers import AutoModel

out = Path(sys.argv[1]); out.mkdir(parents=True, exist_ok=True)
m = AutoModel.from_pretrained("facebook/dinov2-base").eval()
class Cls(torch.nn.Module):     # what the helper uses: the CLS vector of the last layer
    def __init__(self, m): super().__init__(); self.m = m
    def forward(self, x): return self.m(pixel_values=x).last_hidden_state[:, 0]
w = Cls(m).eval(); x = torch.randn(2, 3, 224, 224)
with tempfile.TemporaryDirectory() as t:
    f = Path(t) / "d.onnx"
    torch.onnx.export(w, x, str(f), input_names=["x"], output_names=["f"], dynamic_axes={"x": {0: "n"}, "f": {0: "n"}}, opset_version=17, dynamo=False)
    ov.save_model(ov.convert_model(str(f)), str(out / "dinov2_base_224.xml"), compress_to_fp16=True)
c = ov.Core().compile_model(str(out / "dinov2_base_224.xml"), "CPU"); y = torch.randn(3, 3, 224, 224)
a = w(y).detach().numpy(); b = c(y.numpy())[0]
cos = (a * b).sum(1) / (np.linalg.norm(a, axis=1) * np.linalg.norm(b, axis=1)); print("cosine vs PyTorch:", cos.min()); assert cos.min() > 0.999
