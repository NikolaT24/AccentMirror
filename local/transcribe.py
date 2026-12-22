"""Offline English speech recognition and English to Bulgarian translation."""

from functools import lru_cache
import hashlib
from importlib.util import find_spec
import os
from pathlib import Path
import re
from shutil import copyfileobj
from tempfile import TemporaryDirectory
from urllib.request import Request, urlopen
from zipfile import ZipFile

from speech_errors import SpeechInputError


MODELS = Path(
    os.environ.get("ACCENTMIRROR_MODELS") or Path(__file__).resolve().parent / "models"
)
THREADS = min(os.cpu_count() or 1, 4)
# CPU-only inference does not need UCX's virtual diagnostics filesystem.
os.environ.setdefault("UCX_VFS_ENABLE", "n")
WHISPER = (
    "https://huggingface.co/Systran/faster-whisper-base.en/resolve/"
    "3d3d5dee26484f91867d81cb899cfcf72b96be6c/"
)
ARGOS = "https://argos-net.com/v1/translate-en_bg-1_9.argosmodel"
ARCHIVE_HASH = "28401fbb5f94e1ce8a54e3005beea9d5f08767d67e3e0900940e08722cfc275a"
SHA256 = {
    "asr/config.json": "f3bc3821e9fc76a27bae538e11ae5b677dcdd352b4600429ce7951d398569aeb",
    "asr/model.bin": "2a166925539a16005f14ff328359f9b9adb9dc4fb631bb3b227526862e93e2ef",
    "asr/tokenizer.json": "929c5252409436dce1b38a75d1abbcb5e132d170d8e324e4e04ed915fa2d22df",
    "asr/vocabulary.txt": "ff77588746d3a2595d32ab5b69ffd7b95ce2441ac57533cb66fc3eb575a115cf",
    "argos/model/config.json": "b28e3136fc7a103e29585c10c8124849fb01d649531f58e00cbe240111560cd7",
    "argos/model/model.bin": "a08e1b6aab7d313aa62b49875a67e2dbcf54a47bcbc904bd5fe9d31d02ff499a",
    "argos/model/shared_vocabulary.json": "0cfc087bf9578259c9b1e2b8b93ae81f984122641faf972491deaf45fe1eda59",
    "argos/sentencepiece.model": "51e135d125406df3634347bfd769ac5f3ab4716ed819068edc35c38802e008aa",
}


@lru_cache(maxsize=32)
def _digest(path, size, mtime_ns, inode):
    # Recheck large weights only after a file changes.
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def _verified(name):
    path = MODELS / name
    try:
        info = path.stat()
        return (
            _digest(path, info.st_size, info.st_mtime_ns, info.st_ino) == SHA256[name]
        )
    except OSError:
        return False


def installed() -> bool:
    libraries = (
        "faster_whisper",
        "ctranslate2",
        "sentencepiece",
        "av",
        "onnxruntime",
        "numpy",
    )
    return all(find_spec(name) for name in libraries) and all(map(_verified, SHA256))


def _fetch(url, path, digest):
    print(f"Downloading {path.name}", flush=True)
    request = Request(
        url, headers={"User-Agent": "AccentMirror/1.0 (local speech model installer)"}
    )
    with urlopen(request, timeout=120) as response, path.open("wb") as stream:
        while block := response.read(1024 * 1024):
            if stream.tell() + len(block) > 150_000_000:
                raise RuntimeError(f"Oversized download for {path.name}")
            stream.write(block)
    with path.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != digest:
            raise RuntimeError(f"Checksum mismatch for {path.name}. Retry setup.")


def download():
    """Fetch only pinned assets. Keep incomplete files out of the model paths."""
    MODELS.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=MODELS) as temp:
        archive = Path(temp) / "translate-en_bg-1_9.argosmodel"
        for name, digest in SHA256.items():
            if _verified(name):
                continue
            folder, relative = name.split("/", 1)
            destination = MODELS / name
            destination.parent.mkdir(parents=True, exist_ok=True)
            part = Path(temp) / destination.name
            if folder == "asr":
                _fetch(WHISPER + relative, part, digest)
            else:
                if not archive.exists():
                    _fetch(ARGOS, archive, ARCHIVE_HASH)
                # Select only the CTranslate2 files and SentencePiece tokenizer.
                with ZipFile(archive) as package, part.open("wb") as target:
                    with package.open("translate-en_bg-1_9/" + relative) as source:
                        copyfileobj(source, target)
                with part.open("rb") as stream:
                    if hashlib.file_digest(stream, "sha256").hexdigest() != digest:
                        raise RuntimeError(
                            f"Checksum mismatch for {name}. Retry setup."
                        )
            part.replace(destination)
    print("English recognition and Bulgarian translation models verified.")


@lru_cache(maxsize=1)
def _recognizer():
    if not installed():
        raise RuntimeError(
            "Install the local dependencies and run transcribe.py --download."
        )
    from faster_whisper import WhisperModel

    return WhisperModel(
        str(MODELS / "asr"),
        device="cpu",
        compute_type="int8",
        cpu_threads=THREADS,
        local_files_only=True,
    )


def transcribe_wav(stream) -> str:
    """Read a local, seekable WAV stream without retaining a recording."""
    segments, _ = _recognizer().transcribe(
        stream,
        language="en",
        beam_size=5,
        vad_filter=True,
        vad_parameters={"min_silence_duration_ms": 400, "min_speech_duration_ms": 150},
        condition_on_previous_text=False,
        temperature=0.0,
    )
    text = " ".join(segment.text.strip() for segment in segments).strip()
    if not text or not any(c.isalnum() for c in text):
        raise SpeechInputError(
            "No clear speech detected. Try speaking closer to the microphone."
        )
    return text


def transcribe(path: str) -> str:
    with Path(path).open("rb") as stream:
        return transcribe_wav(stream)


@lru_cache(maxsize=1)
def _translator():
    if not installed():
        raise RuntimeError(
            "Install the local dependencies and run transcribe.py --download."
        )
    from ctranslate2 import Translator
    from sentencepiece import SentencePieceProcessor

    root = MODELS / "argos"
    return (
        Translator(
            str(root / "model"),
            device="cpu",
            compute_type="int8",
            intra_threads=THREADS,
        ),
        SentencePieceProcessor(model_file=str(root / "sentencepiece.model")),
    )


def translate(text: str) -> str:
    """Translate a short English utterance, preserving separate sentences."""
    text = " ".join(text.split())
    if not text or not any(c.isalnum() for c in text):
        raise SpeechInputError("Try recording a complete sentence in English.")
    parts = re.split(r"(?<=[.!?])\s+(?=[A-Z])", text)
    if len(text) > 512 or len(parts) > 12:
        raise SpeechInputError("Try a shorter sentence.")
    model, source = _translator()
    tokens = [source.encode(part, out_type=str) for part in parts]
    if any(len(row) > 256 for row in tokens):
        raise SpeechInputError("Try a shorter sentence.")
    predictions = model.translate_batch(
        tokens,
        beam_size=4,
        max_decoding_length=256,
        no_repeat_ngram_size=4,
    )
    # The source tokenizer lacks Bulgarian output pieces. Detokenize by word boundary.
    sentences = [
        "".join(p.hypotheses[0]).replace("▁", " ").strip() for p in predictions
    ]
    result = " ".join(sentences)
    if len(sentences) != len(parts) or not all(sentences) or len(result) > 512:
        raise SpeechInputError("Could not translate this recording. Try a shorter sentence.")
    return result


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description=__doc__)
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument(
        "--download", action="store_true", help="Download and verify the models"
    )
    action.add_argument("wav", nargs="?", help="Local English WAV file")
    args = parser.parse_args()
    if args.download:
        download()
    else:
        english = transcribe(args.wav)
        print(english)
        print(translate(english))
