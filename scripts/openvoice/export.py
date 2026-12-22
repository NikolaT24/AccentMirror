from init import model, torch
from pathlib import Path
import numpy as np, onnx
from onnx import numpy_helper, helper
import wave
from torch import nn

out = Path("out")
out.mkdir(exist_ok=True)


def spec(path):
    with wave.open(str(path)) as w:
        x = torch.tensor(
            np.frombuffer(w.readframes(w.getnframes()), dtype="<i2").astype("float32")
            / 32768
        )[None, :]
    x = nn.functional.pad(x.unsqueeze(1), (384, 384), mode="reflect").squeeze(1)
    s = torch.stft(
        x, 1024, 256, 1024, torch.hann_window(1024), center=False, return_complex=True
    )
    return (s.abs().square() + 1e-6).sqrt().transpose(1, 2)


class Convert(nn.Module):
    def __init__(self):
        super().__init__()
        self.enc = model.enc_q
        self.flow = model.flow

    def forward(self, sample, src, tgt):
        s = sample.transpose(1, 2)
        lens = torch._shape_as_tensor(s)[2:3]
        z, _, _, mask = self.enc(s, lens, g=torch.zeros_like(src), tau=0.25)
        z_p = self.flow(z, mask, g=src)
        return self.flow(z_p, mask, g=tgt, reverse=True) * mask


def quantize(name):
    net = onnx.load(name + ".onnx")
    # Per-channel storage compression only. Kernels run in floating point.
    dq = []
    for init in list(net.graph.initializer):
        x = numpy_helper.to_array(init)
        if x.ndim < 2 or x.size < 2048 or x.dtype != np.float32:
            continue
        axis = int(x.shape[0] == 1)
        scale = np.maximum(
            1e-9,
            np.abs(x).max(
                axis=tuple(d for d in range(x.ndim) if d != axis), keepdims=True
            )
            / 127,
        )
        quant = np.round(x / scale).astype("int8")
        key = init.name
        net.graph.initializer.remove(init)
        scale = scale.reshape(-1)
        net.graph.initializer.extend(
            [
                numpy_helper.from_array(quant, key + ".w"),
                numpy_helper.from_array(scale, key + ".s"),
                numpy_helper.from_array(np.zeros(scale.size, np.int8), key + ".z"),
            ]
        )
        dq.append(
            helper.make_node(
                "DequantizeLinear",
                [key + ".w", key + ".s", key + ".z"],
                [key],
                axis=axis,
            )
        )
    for n in dq:
        net.graph.node.insert(0, n)
    onnx.checker.check_model(net)
    path = out / (name + ".onnx")
    if name == "speaker":
        onnx.save(net, str(path))
    else:
        raw = net.SerializeToString()
        cut = 10_000_000
        (out / (name + ".onnx.part0")).write_bytes(raw[:cut])
        (out / (name + ".onnx.part1")).write_bytes(raw[cut:])


def save(nn_, args, names, axes, name):
    nn_.eval()
    torch.onnx.export(
        nn_,
        args,
        name + ".onnx",
        opset_version=17,
        dynamo=False,
        input_names=names,
        output_names=["result"],
        dynamic_axes=axes,
    )
    quantize(name)


if __name__ == "__main__":
    with torch.no_grad():
        torch.manual_seed(1)
        s = spec("../../dist/audio/bg/1a.wav")
        source = model.ref_enc(s).unsqueeze(-1)
        target = model.ref_enc(spec("../../dist/audio/demo/1.wav")).unsqueeze(-1)
        convert = Convert().eval()
        latent = convert(s, source, target)
        save(model.ref_enc, (s,), ["sample"], {"sample": {1: "frames"}}, "speaker")
        save(
            convert,
            (s, source, target),
            ["sample", "src", "tgt"],
            {"sample": {1: "frames"}, "result": {2: "frames"}},
            "convert",
        )
        model.dec.conv_pre.bias.add_(model.dec.cond.bias)
        save(
            model.dec,
            (latent,),
            ["code"],
            {"code": {2: "frames"}, "result": {2: "samples"}},
            "decode",
        )
