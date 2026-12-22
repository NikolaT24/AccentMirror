# English example voices

Piper generated all 40 clips locally from four scripts. Each WAV contains one
sentence at 22,050 Hz in mono, 16-bit PCM. The audio generator removes DC offset,
applies a short fade at each end and limits peak level to 90% of full scale.

## Examples by region

These eight synthetic voices use the [Piper VCTK medium model](https://huggingface.co/rhasspy/piper-voices/blob/97f2183611472245675bc257b5849a85ad0e853e/en/en_GB/vctk/medium/MODEL_CARD).
Labels come from [VCTK speaker metadata](https://storage.googleapis.com/tfds-data/dataset_info/vctk/mic1/1.0.1/metadata.json).
The model uses a common English pronunciation dictionary. Its voices may differ
in pitch, timbre and cadence as well as vowel and consonant sounds. Comparing
with these examples cannot establish someone's nationality, place of origin
or regional accent. The Australian examples use the two available male speakers,
which may bias the comparison.

| Folder | Speaker A | Speaker B |
| --- | --- | --- |
| us | p294, San Francisco | p311, Iowa |
| uk | p225, Southern England | p232, Southern England |
| au | p326, Sydney | p374, Australia |
| scot | p262, Edinburgh | p252, Edinburgh |

Junichi Yamagishi, Christophe Veaux and Kirsten MacDonald (2019).
[CSTR VCTK Corpus, version 0.92](https://doi.org/10.7488/ds/2645).
Centre for Speech Technology Research, University of Edinburgh.
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
Piper trained this voice on VCTK microphone 1 recordings using the Hi-Fi TTS
reader 92 base model. The clips contain newly synthesized sentences.

## Paired pronunciation demos

The files 1.wav through 4.wav use the
[Piper LJ Speech medium model](https://huggingface.co/rhasspy/piper-voices/blob/97f2183611472245675bc257b5849a85ad0e853e/en/en_US/ljspeech/medium/MODEL_CARD),
trained on the public domain [LJ Speech dataset](https://keithito.com/LJ-Speech-Dataset/).
The corresponding demo files use the same voice with edited speech sounds
and a slower pace. The edits illustrate contrasts such as /w/ versus /v/
and /ð/ versus /d/. Individual speakers vary.

## Reproduce the clips

Use a fresh directory on Linux with Python 3.12, curl and GNU sha256sum.
Copy the generator, shell script, requirements and checksums into that directory.
The generator overwrites previously generated WAVs there.

```sh
python3.12 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
bash get.sh
.venv/bin/python generate.py
```

The setup downloads two pinned Piper models and their configuration files.
Synthesis then runs offline on the CPU. Numerical results may vary across
machines. The regional outputs use folders such as us/a and uk/b. The paired
examples are at the top level and in demo.

The generator also writes timing.json. Each entry uses the WAV's relative path
without its extension and stores word boundaries in seconds. The first entry
is zero. Internal boundaries use Piper's predicted phoneme durations.
The last entry equals the exact duration of the clip. Leading and trailing
silence are included in the first and last word respectively. Boundaries
are estimates, and adjacent words often share sounds.
