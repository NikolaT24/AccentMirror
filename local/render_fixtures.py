"""Generate the three Bulgarian readings of each practice sentence offline."""

import json
import wave
from pathlib import Path

import numpy as np
import onnxruntime as ort
from piper_tts import PiperVoice, SynthesisConfig

from render import MODEL, installed, level_pcm

ROOT = Path(__file__).resolve().parent
OUT = ROOT / "out"

# Each row contains the original text, reference pronunciation, and two
# hand-edited examples. Spaces mark word boundaries, even for clitics.
READINGS = [
    (
        "Вчера отидох до магазина да купя хляб и мляко.",
        "ftʃˈerɐ otˈidox dˌo mɐɡazˈinɐ dɐ kˈupʲɐ xlʲˈap i mlʲˈako.",
        "ftʃˈerə otˈidox dˌou məɡəzˈinɐ də kˈupjɐ xlʲˈab i mlʲˈakou.",
        "vətʃˈejrə outˈidouk dˌou mˈaɡəzˌinə də kˈupjə xəlˈab i məlʲˈakou.",
    ),
    (
        "Утре сутрин ще пътувам с влак до София.",
        "ˈutre sˈutrin ʃte pɐtˈuvɐm s vɫˈak dˌo sˈofijɐ.",
        "ˈutrej sˈutrən ʃte pətˈuvəm s vlˈak dˌou sˈoufijə.",
        "ˈutrej sˈutrən ʃej pˈatjuvəm s vəlˈak dˌou soufˈijə.",
    ),
    (
        "Сестра ми обича да чете книги в парка.",
        "sestrˈa mi obˈitʃɐ dɐ tʃetˈe knˈiɡi f pˈarkɐ.",
        "sestrˈa mi oubˈitʃə də tʃetˈej knˈiɡi v pˈarkə.",
        "sˈestrə mi ˈoubˌitʃə də tʃˈetej kənˈiɡi və pˈarkə.",
    ),
    (
        "Може ли да ми кажете колко е часът?",
        "mˈoʒe li dɐ mi kˈaʒete kˈoɫko e tʃˈasət?",
        "mˈouʒe li də mi kˈaʒetej kˈoɫkou e tʃˈasət?",
        "mˈouʒej li də mi kəʒˈetej kˈoulkou ej tʃˈasat?",
    ),
]


def load_voice():
    if not installed():
        raise RuntimeError("Run python render.py --download first.")
    ort.set_seed(42)
    return PiperVoice.load(MODEL, include_alignments=True)


def render(voice, text, ipa, stem):
    cfg = SynthesisConfig(noise_scale=0.43, noise_w_scale=0.19, length_scale=1.15)
    (chunk,) = voice.synthesize(f"[[{ipa}]]", syn_config=cfg, include_alignments=True)
    samples = chunk.audio_float_array
    sr = chunk.sample_rate
    if not np.all(np.isfinite(samples)) or np.max(np.abs(samples)) < 0.01:
        raise ValueError(f"Invalid signal in {stem}")
    if not chunk.phoneme_alignments or "".join(chunk.phonemes) != ipa:
        raise ValueError(f"Missing alignment or unknown phoneme in {stem}")

    # The midpoint of a word separator is an approximate transition, not a
    # silence detector. Include the whole leading and trailing context.
    edges = [0]
    offset = 0
    for phone in chunk.phoneme_alignments:
        n = int(phone.num_samples)
        if phone.phoneme == " ":
            edges.append(offset + n // 2)
        offset += n
    edges.append(len(samples))
    if offset != len(samples) or len(edges) != len(text.split()) + 1:
        raise ValueError(f"Inconsistent word timing in {stem}")
    if min(np.diff(edges)) <= 0:
        raise ValueError(f"Empty word in {stem}")

    pcm, start = level_pcm(samples)
    edges = [0, *(edge - start for edge in edges[1:-1]), len(pcm)]
    if min(np.diff(edges)) <= 0:
        raise ValueError(f"Trimming removed a word in {stem}")
    with wave.open(str(OUT / f"{stem}.wav"), "wb") as wav:
        wav.setparams((1, 2, sr, len(pcm), "NONE", "not compressed"))
        wav.writeframes(pcm.tobytes())
    print(
        f"{stem}: {len(pcm) / sr:.2f} sec, RMS {np.sqrt(np.mean((pcm / 32768) ** 2)):.3f}"
    )
    return [round(edge / sr, 6) for edge in edges]


def main():
    voice = load_voice()
    OUT.mkdir(exist_ok=True)
    timing = {}
    for number, (text, *variants) in enumerate(READINGS, 1):
        for suffix, ipa in zip(("", "a", "b"), variants, strict=True):
            stem = f"{number}{suffix}"
            timing[stem] = render(voice, text, ipa, stem)
    (OUT / "timing.json").write_text(json.dumps(timing, indent=2) + "\n")


if __name__ == "__main__":
    main()
