# Bulgarian speech

Dimitar provides the base readings in both modes. The browser then applies OpenVoice to approximate the speaker’s tone. This Python module alone renders the base voice.

## Run locally

Use Python 3.12. From the directory containing `render.py`, install the project dependencies and run these commands.

```sh
python render.py --download
python verify_voice.py -v
```

The download fetches the Dimitar voice and its configuration, about 63 MB in total. Both files are checked against SHA-256 digests before installation. The default destination is `models/` beside the script. Set `ACCENTMIRROR_MODELS` to change it. After setup the renderer works offline and keeps the text and WAV in memory.

```python
from render import render_text

wav = render_text("Здравейте, как сте днес?", strength=1)
```

The function accepts up to 512 characters including at least one Bulgarian Cyrillic letter. It returns mono 16-bit PCM in a 22,050 Hz WAV. Extra limits apply to very long words and large number expansions.

## How pronunciation changes

The renderer converts Bulgarian spelling to sounds using Piper's bundled eSpeak NG phonemizer. It corrects stress for a small set of common words, then changes selected sounds before neural speech synthesis.

| Setting | Example changes |
| --- | --- |
| 0 | Reference reading with the original vowel qualities |
| 1 | Glide after selected vowels, such as /o/ → /ou/. Centralize /ɐ/ toward /ə/ and lighten /ɫ/ to /l/. |
| 2 | Extend some stressed /i/ and /u/ sounds, break up selected clusters such as /kn/ → /kən/, and shift stress in a few words. |

These hand-written rules illustrate possible pronunciation changes. Some short phrases have few eligible sounds. The model can also mispronounce names, unfamiliar words and words with ambiguous stress. The settings have no calibrated relationship to perceived accent strength.

## Rebuild the guided samples

Four prompts use edited phoneme sequences in `render_fixtures.py` so their pronunciation and word boundaries can be inspected. Install the extra alignment dependency only if rebuilding the samples.

The time question uses final stress in [часъ̀т](https://beron.mon.bg/leksema/f3eb1a55fe1cbd044383af3ba4180579) throughout. The **Render Bulgarian examples** workflow produces synthetic WAV files and their word boundaries together. Download its artifact or run these commands inside `local`.

```sh
python -m pip install onnx==1.24.0
python render_fixtures.py
```

The script generates WAVs and `timing.json` in `out/`. The filename suffixes are empty for the reference, `a` for the first variation and `b` for the second variation. Each timing list starts at zero seconds, gives the estimated start of every subsequent word and ends at the file duration. Word boundaries come from the midpoint of each separator in the model's predicted phone durations. They are approximate because speech sounds can overlap. Keep the timings and recordings from the same run together. Hardware and library versions can affect synthesis.

## Sources and licenses

- [Dimitar medium voice and configuration](https://huggingface.co/rhasspy/piper-voices/tree/97f2183611472245675bc257b5849a85ad0e853e/bg/bg_BG/dimitar/medium) from the Piper voices repository, pinned to revision `97f2183611472245675bc257b5849a85ad0e853e`. The [voice card](https://huggingface.co/rhasspy/piper-voices/blob/97f2183611472245675bc257b5849a85ad0e853e/bg/bg_BG/dimitar/medium/MODEL_CARD) lists the Bulgarian dataset and the Flemish rdh base voice as CC0.
- [Piper TTS](https://pypi.org/project/piper-tts/1.9.2/) is installed separately under GPL-3.0-or-later. Piper includes eSpeak NG for phonemization.
- [ONNX Runtime](https://onnxruntime.ai/) performs local inference. The guided sample rebuild also uses [ONNX](https://onnx.ai/) to expose model timing data in memory.

The browser samples contain generated audio. The Piper runtime and model weights are separate downloads.
