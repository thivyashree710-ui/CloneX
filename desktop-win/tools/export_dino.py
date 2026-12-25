"""One-off, on a computer that has PyTorch and the DINOv2 files: turns the small DINOv2 model into OpenVINO files so the Windows/Linux apps can run it without PyTorch.
   python export_dino.py <output folder>      writes dinov2_vits14_224.xml/.bin and dinov2_vits14_168.xml/.bin (weights stored as 16-bit: about 45 MB each)."""
import sys, tempfile
from pathlib import Path
import numpy as np, torch, openvino as ov

REPO = Path.home() / ".cache/torch/hub/facebookresearch_dinov2_main"; CKPT = Path.home() / ".cache/torch/hub/checkpoints/dinov2_vits14_pretrain.pth"
out = Path(sys.argv[1]); out.mkdir(parents=True, exist_ok=True)
m = torch.hub.load(str(REPO), "dinov2_vits14", source="local", pretrained=False, trust_repo=True)
m.load_state_dict(torch.load(CKPT, map_location="cpu", weights_only=True)); m.eval()
class One(torch.nn.Module):     # the picture is the only input (DINOv2's own forward also takes an optional mask)
    def __init__(self, m): super().__init__(); self.m = m
    def forward(self, x): return self.m(x)
w = One(m).eval()
for res in (224, 168):          # 224: every scan; 168: the quicker look used by Normal mode
    x = torch.randn(2, 3, res, res)
    with tempfile.TemporaryDirectory() as t:
        f = Path(t) / "d.onnx"
        torch.onnx.export(w, x, str(f), input_names=["x"], output_names=["f"], dynamic_axes={"x": {0: "n"}, "f": {0: "n"}}, opset_version=17, dynamo=False)
        ov.save_model(ov.convert_model(str(f)), str(out / f"dinov2_vits14_{res}.xml"), compress_to_fp16=True)
    # the check that matters: same numbers as PyTorch
    c = ov.Core().compile_model(str(out / f"dinov2_vits14_{res}.xml"), "CPU"); y = torch.randn(3, 3, res, res)
    a = m(y).detach().numpy(); b = c(y.numpy())[0]
    cos = (a * b).sum(1) / (np.linalg.norm(a, axis=1) * np.linalg.norm(b, axis=1))
    print(res, "cosine vs PyTorch:", cos.min()); assert cos.min() > 0.999
