"""Generate English examples with Piper TTS. Run from this file's directory."""
from pathlib import Path
import json
import wave
import numpy as np
import onnx
from piper_tts.patch_voice_with_alignment import add_alignment_output
import onnxruntime as ort
from piper_tts import PiperVoice, PiperConfig, SynthesisConfig

SENTENCES = (
    "Yesterday I went to the store to buy bread and milk.",
    "Tomorrow morning I will take the train to Sofia.",
    "My sister loves to read books in the park.",
    "Could you tell me what time it is?",
)
GROUPS = {
    "us": ("p294", "p311"),
    "uk": ("p225", "p232"),
    "au": ("p326", "p374"),
    "scot": ("p262", "p252"),
}

def load(model):
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    options.inter_op_num_threads = 1
    graph = onnx.load(f"{model}.onnx")
    if len(graph.graph.output) == 1:
        add_alignment_output(graph)
    return PiperVoice(
        session=ort.InferenceSession(graph.SerializeToString(), sess_options=options,
                                     providers=["CPUExecutionProvider"]),
        config=PiperConfig.from_dict(json.loads(Path(f"{model}.onnx.json").read_text())),
    )

def changes(phones, number):
    # Hand-authored demo pronunciations, with a different rhythm and
    # a few deliberately altered consonants or vowels per line.
    modified = [
        [("wɛnt", "vɛnt"), ("ðə", "də"), ("ɛd ", "ɛt "), ("ɪlk", "ilk")],
        [("wɪl", "vil"), ("ðə", "də")],
        [("vz", "vs"), ("iːd", "iːt"), ("ɪnðə", "ɪn də")],
        [("wɒt", "vɒt"), ("ɪt ", "it "), ("ɪz?", "ɪs?")],
    ]
    text = "".join(phones)
    for source, target in modified[number-1]:
        assert source in text
        text = text.replace(source, target)
    return list(text)


def boundaries(voice, phones, widths, audio_length, sentence):
    # Piper places BOS and PAD before the first sound. Each sound has its
    # own PAD, and the final token is EOS. Include any leading/trailing
    # silence in the first and last word respectively.
    mapping = voice.config.phoneme_id_map
    if sum(widths) != audio_length:
        raise ValueError(f"{sum(widths)} inferred samples for {audio_length} audio samples")
    cursor = len(mapping["^"]) + len(mapping["_"])
    offsets = [0]
    for i, phone in enumerate(phones):
        # The phonemizer joins the two words "in the" into ɪnðə.
        if i and phones[i - 1] == "n" and phone == "ð":
            offsets.append(int(sum(widths[:cursor])))
        elif phone == " ":
            # Split the inter-word interval at its midpoint, so that a
            # long space cannot displace the onset of the next word.
            end = cursor + len(mapping[phone]) + len(mapping["_"])
            offsets.append(int(sum(widths[:cursor]) + sum(widths[cursor:end]) / 2))
        cursor += len(mapping[phone]) + len(mapping["_"])
    offsets.append(audio_length)
    if cursor + len(mapping["$"]) != len(widths):
        raise ValueError("ID mapping does not match Piper alignment")
    if len(offsets) != len(sentence.split()) + 1:
        raise ValueError(f"Incorrect number of words for {sentence}")
    if any(start >= end for start, end in zip(offsets, offsets[1:])):
        raise ValueError(f"Zero or negative word duration for {sentence}")
    return [t / voice.config.sample_rate for t in offsets]


def make(voice, timings, out, speaker=None, demo=False):
    settings = SynthesisConfig(
        speaker_id=voice.config.speaker_id_map.get(speaker),
        noise_scale=0.36 if speaker else 0.53,
        noise_w_scale=0.37 if speaker else 0.47,
        length_scale=1.13 if demo else 1.0,
    )
    if speaker is not None:
        assert settings.speaker_id is not None
    target = Path(out)
    target.mkdir(parents=True, exist_ok=True)
    for index, sentence in enumerate(SENTENCES, start=1):
        phones, = voice.phonemize(sentence)
        if demo:
            phones = changes(phones, index)
        ids = voice.phonemes_to_ids(phones)
        signal, durations = voice.phoneme_ids_to_audio(ids, settings, include_alignments=True)
        timings[str(target / str(index))] = boundaries(voice, phones, durations, len(signal), sentence)
        assert np.isfinite(signal).all() and np.max(np.abs(signal)) > 1e-3
        signal -= signal.mean()
        rate = voice.config.sample_rate
        assert rate == 22050
        n = len(signal)
        fade = int(rate * 0.008)
        signal[:fade] *= np.linspace(0, 1, fade)
        signal[-fade:] *= np.linspace(1, 0, fade)
        signal *= min(0.9 / np.max(np.abs(signal)), 0.132 / np.sqrt(np.mean(signal**2)))
        assert 1.0 < n/rate < 7
        path = str(target / f"{index}.wav")
        with wave.open(path, "wb") as stream:
            stream.setparams((1, 2, rate, 0, "NONE", ""))
            stream.writeframes(np.rint(signal * 32767).astype("<i2").tobytes())
        print(f"{path:14s} {n/rate:.2f} s, rms {20*np.log10(np.std(signal)):.1f} dB")


if __name__ == "__main__":
    timings = {}
    ort.set_seed(6767)
    vctk = load("en_GB-vctk-medium")
    for group, speakers in GROUPS.items():
        for variant, name in zip("ab", speakers):
            make(vctk, timings, f"{group}/{variant}", speaker=name)
    lj = load("en_US-ljspeech-medium")
    make(lj, timings, ".")
    make(lj, timings, "demo", demo=True)
    Path("timing.json").write_text(json.dumps(timings, indent=2) + "\n")
