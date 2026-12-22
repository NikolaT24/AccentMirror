import hashlib, torch, json
from openvoice.models import SynthesizerTrn

with open("checkpoint.pth", "rb") as f:
    if (
        hashlib.file_digest(f, "sha256").hexdigest()
        != "9652c27e92b6b2a91632590ac9962ef7ae2b712e5c5b7f4c34ec55ee2b37ab9e"
    ):
        raise RuntimeError(
            "Unexpected checkpoint. Check the revision and download again."
        )
torch.set_num_threads(3)
config = json.load(open("config.json"))
model = SynthesizerTrn(0, 513, n_speakers=0, **config["model"])
print(
    model.load_state_dict(
        torch.load("checkpoint.pth", map_location="cpu", weights_only=True)["model"],
        strict=False,
    )
)
model.eval()
model.dec.remove_weight_norm()
for m in model.modules():
    try:
        torch.nn.utils.remove_weight_norm(m)
    except ValueError:
        pass
for n, m in model.named_children():
    print(n, sum(x.numel() for x in m.parameters()))
