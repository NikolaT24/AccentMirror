"""Offline Bulgarian speech. Only the explicit --download step uses a network."""

import argparse
import hashlib
import io
import json
import os
import re
import tempfile
import threading
import unicodedata
import wave
from functools import lru_cache
from pathlib import Path
from urllib.request import urlopen

from speech_errors import SpeechInputError

RATE = 22050
# Keep in step with the maximum duration accepted by the browser converter.
MAX_SAMPLES = 28 * RATE
MODELS = Path(
    os.environ.get("ACCENTMIRROR_MODELS") or Path(__file__).resolve().parent / "models"
)
MODEL = MODELS / "bg_BG-dimitar-medium.onnx"
CONFIG = MODEL.with_suffix(".onnx.json")
SOURCE = (
    "https://huggingface.co/rhasspy/piper-voices/resolve/"
    "97f2183611472245675bc257b5849a85ad0e853e/bg/bg_BG/dimitar/medium/"
)
FILES = {
    MODEL: (
        63221984,
        "2305bc55def71c799fbfc866d15415f57a3465097b7bf9be41a14a26574ad6f3",
    ),
    CONFIG: (6107, "5e604812cfc68864643ae2b76bdfaea24142afb21f1830f099f2362a3280d514"),
}
_LOCK = threading.Lock()


@lru_cache(maxsize=4)
def _digest(path, mtime_ns, inode):
    # File metadata in the key avoids hashing 63 MB on every health check.
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def _valid(path):
    try:
        info = path.stat()
        size, digest = FILES[path]
        return (
            info.st_size == size
            and _digest(path, info.st_mtime_ns, info.st_ino) == digest
        )
    except OSError:
        return False


def download():
    """Fetch the exact two public model files, never a user's speech or text."""
    MODELS.mkdir(parents=True, exist_ok=True)
    for path, (size, sha256) in FILES.items():
        if _valid(path):
            continue
        with tempfile.TemporaryDirectory(dir=MODELS) as temp:
            part = Path(temp) / path.name
            with (
                urlopen(SOURCE + path.name, timeout=120) as response,
                part.open("wb") as stream,
            ):
                while data := response.read(1024 * 1024):
                    if stream.tell() + len(data) > size:
                        raise ValueError(f"Oversized download for {path.name}")
                    stream.write(data)
            with part.open("rb") as stream:
                if hashlib.file_digest(stream, "sha256").hexdigest() != sha256:
                    raise ValueError(f"Checksum mismatch for {path.name}")
            part.replace(path)


def installed() -> bool:
    """Check optional dependencies and voice files without contacting the network."""
    if not all(_valid(path) for path in FILES):
        return False
    try:
        import piper_tts
    except (ImportError, OSError):
        return False
    return all(
        hasattr(piper_tts, name)
        for name in ("PiperConfig", "PiperVoice", "SynthesisConfig")
    )


@lru_cache(maxsize=1)
def _voice():
    import onnxruntime as ort
    from piper_tts import PiperConfig, PiperVoice

    # Leave CPU cores available for recognition and translation.
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    session = ort.InferenceSession(
        str(MODEL), options, providers=["CPUExecutionProvider"]
    )
    config = PiperConfig.from_dict(json.loads(CONFIG.read_text(encoding="utf-8")))
    return PiperVoice(session, config)


def _respell(phones, strength):
    # Approximate English sounds in borrowed names using this voice's inventory.
    ipa = phones.translate(
        str.maketrans(
            {
                "ɹ": "r",
                "w": "v",
                "h": "x",
                "ɪ": "i",
                "ʊ": "u",
                "ʌ": "a",
                "ɒ": "o",
                "ɔ": "o",
                "æ": "a",
                "ɛ": "e",
                "θ": "t",
                "ð": "d",
            }
        )
    )
    # Common stress errors in the bundled Bulgarian grapheme-to-phoneme rules.
    for source, target in (
        ("sofˈijɐ", "sˈofijɐ"),
        ("zdrˈavej", "zdravˈej"),
        ("bˌəɫɡarˈiʲɐ", "bˈəɫɡarijɐ"),
        ("bɫˌɐɡodˈarʲɐ", "bɫɐɡodɐrʲˈə"),
        ("dˈobro", "dobrˈo"),
        ("strˈanɐ", "strɐnˈa"),
        ("sˈestrɐ", "sestrˈa"),
        ("kˈafe", "kɐfˈe"),
        ("xlˈab", "xlʲˈap"),
        ("mlˈako", "mlʲˈako"),
        ("tʃˌeteknˈiɡi", "tʃetˈe knˈiɡi"),
    ):
        ipa = ipa.replace(source, target)
    ipa = re.sub(r"\btˈovɐ\b", "tovˈa", ipa)
    ipa = re.sub(r"\bvˈodɐ\b", "vodˈa", ipa)
    # The definite singular часът carries stress on the article.
    ipa = re.sub(r"\btʃˈas[əɐ]t\b", "tʃɐsˈət", ipa)
    if strength == 0:
        return ipa

    # These are examples of pronunciation transfer, not listener predictions.
    ipa = ipa.replace("ɐ", "ə").replace("pʲ", "pj").replace("ɫ", "l")
    ipa = re.sub(r"ˈo(?![uj])", "ˈou", ipa)
    ipa = re.sub(r"([eo])(?=[ .,!?;:]|$)", lambda m: "ej" if m[1] == "e" else "ou", ipa)
    if strength == 2:
        ipa = re.sub(r"ˈe(?!j)", "ˈej", ipa)
        ipa = re.sub(r"ˈ[iu](?!ː)", r"\g<0>ː", ipa)
        ipa = re.sub(r"(?<!ˈ)o(?![uj])", "ou", ipa)
        ipa = re.sub(r"\b([vxm])(?=l)|\b(k)(?=n)|\b(z)(?=dr)", r"\g<0>ə", ipa)
        ipa = ipa.replace("ʃte", "ʃe").replace("ftʃ", "vətʃ")
        ipa = ipa.replace("sˈoufijə", "soufˈijə").replace("sestrˈa", "sˈestrə")
    return ipa


def _phrases(voice, text, strength):
    """Bound each inference including when eSpeak expands numbers or initials."""
    total = 0
    for sentence in voice.phonemize(text):
        ipa = _respell("".join(sentence), strength)
        total += len(ipa)
        if total > 1100:
            raise SpeechInputError(
                "Text expands into too much speech. Try a shorter sentence."
            )
        while ipa:
            split = len(ipa) if len(ipa) <= 190 else ipa.rfind(" ", 0, 190)
            if split <= 0:
                raise SpeechInputError("A word is too long to pronounce.")
            phrase, ipa = ipa[:split], ipa[split:].lstrip()
            if any(c.isalpha() for c in phrase):
                yield phrase


def level_pcm(samples):
    """Match speech levels, apply a 5 ms fade, and return PCM16 plus the trim offset."""
    import numpy as np

    if samples.size < 2:
        raise RuntimeError("Empty signal.")
    peak = np.max(np.abs(samples))
    if not np.isfinite(peak) or peak < 0.00001:
        raise RuntimeError("The voice produced no usable sound.")
    active = np.flatnonzero(np.abs(samples) > peak * 0.007)
    lo, hi = int(active[0]), int(active[-1]) + 1
    gain = min(0.08 / np.sqrt(np.mean(samples[lo:hi] ** 2)), 0.91 / peak)
    start = max(0, lo - int(RATE * 0.065))
    y = samples[start : hi + int(RATE * 0.085)] * gain
    ramp = np.linspace(0, 1, min(len(y) // 2, int(RATE * 0.005)))
    y[: len(ramp)] *= ramp
    y[-len(ramp) :] *= ramp[::-1]
    return np.rint(y * 32767).astype("<i2"), start


def render_text(bulgarian_text: str, strength: int) -> bytes:
    """Return a mono PCM16 WAV at 22,050 Hz. Strength 0, 1, or 2."""
    if type(strength) is not int or strength not in (0, 1, 2):
        raise SpeechInputError("Strength must be 0, 1, or 2.")
    if not isinstance(bulgarian_text, str) or len(bulgarian_text) > 512:
        raise SpeechInputError("Use up to 512 characters of Bulgarian.")
    # Keep translated text literal. Double brackets have special meaning to Piper.
    text = unicodedata.normalize("NFKC", bulgarian_text)
    text = re.sub(r"[^А-Яа-яѝЍA-Za-z0-9.,!?;:'’ -]", " ", text)
    text = " ".join(text.split())
    if not re.search(r"[А-Яа-яѝЍ]", text):
        raise SpeechInputError("No Bulgarian words to pronounce.")
    if not installed():
        raise RuntimeError(
            "Install the voice dependencies and run python render.py --download."
        )
    from piper_tts import SynthesisConfig

    cfg = SynthesisConfig(noise_scale=0.43, noise_w_scale=0.19, length_scale=1.15)
    buffer = io.BytesIO()
    # Piper's eSpeak phonemizer is shared across requests.
    with _LOCK, wave.open(buffer, "wb") as output:
        voice = _voice()
        output.setparams((1, 2, RATE, 0, "NONE", "not compressed"))
        phrases = list(_phrases(voice, text, strength))
        if not phrases:
            raise SpeechInputError("No Bulgarian words to pronounce.")
        for phrase in phrases:
            ids = voice.phonemes_to_ids(list(phrase))
            samples = voice.phoneme_ids_to_audio(ids, cfg)
            pcm, _ = level_pcm(samples)
            if output.tell() + len(pcm) > MAX_SAMPLES:
                raise SpeechInputError(
                    "The Bulgarian reading is too long. Try a shorter sentence."
                )
            output.writeframesraw(pcm.tobytes())
        if output.tell() < 1024:
            raise SpeechInputError("Please record a longer sentence.")
    return buffer.getvalue()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--download",
        action="store_true",
        required=True,
        help="Install Dimitar (63 MB).",
    )
    parser.parse_args()
    download()
    print("Verified Bulgarian voice files in", MODELS)
