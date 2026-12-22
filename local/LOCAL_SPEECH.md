# Local free speech

Speak a short English sentence and hear a synthetic Bulgarian translation at three pronunciation settings. Whisper recognizes English, an OPUS-MT model translates the transcript, and Piper reads the Bulgarian text. The readings are illustrations. None of these models predicts what an individual listener hears or measures a person's accent.

## Setup

Start in the project root with a built `dist/index.html`. This setup was tested on Linux x86-64 with Python 3.12 and CPU inference. No GPU or API key is required. The initial setup uses the internet for Python packages and about 283 MB of model downloads. The local server can then run offline.

On macOS or Linux, run these commands in a terminal.

```sh
python3.12 -m venv .venv
.venv/bin/python -m pip install -r local/requirements-asr.txt -r local/requirements-voice.txt
.venv/bin/python local/transcribe.py --download
.venv/bin/python local/render.py --download
.venv/bin/python local/server.py --check
.venv/bin/python local/server.py
```

On Windows with Python 3.12 installed, double-click `local/run_windows.cmd` to install dependencies and start the local server. To install and run manually, use these PowerShell commands instead.

```powershell
py -3.12 -m venv .venv
.venv\Scripts\python.exe -m pip install -r local/requirements-asr.txt -r local/requirements-voice.txt
.venv\Scripts\python.exe local/transcribe.py --download
.venv\Scripts\python.exe local/render.py --download
.venv\Scripts\python.exe local/server.py --check
.venv\Scripts\python.exe local/server.py
```

Open [the local app](http://127.0.0.1:8765/) and allow microphone access when prompted. Keep the terminal open. Press Ctrl+C to stop the server. Next time, only run the server command.

The optional `--check` command verifies package imports and model files offline. It exits before starting a server or using the microphone. The Windows launcher runs this check on every start. If setup fails, follow the printed repair instructions. Guided mode remains available by running `python local/server.py` from the project root without the check.

Both download commands verify SHA-256 digests and can be run again to repair missing or damaged files. The default destination is `local/models/`. To use another directory, set `ACCENTMIRROR_MODELS` to the same absolute path for both downloads and the server. Keep the models and virtual environment out of version control.

## Privacy and limitations

The server listens only on 127.0.0.1. It serves the contents of `dist/`, accepts recordings from the same origin, processes one request at a time in memory and writes no audio or transcript files. It does not send recordings to external services. Use it on your own computer. Do not expose this development server through a public proxy.

The browser can reuse bundled engine files and synthetic reference recordings after checking that they are unchanged. The server marks every API response as `no-store`, including generated speech and transcripts.

Record up to 15 seconds of speech in a quiet room. The first request loads the models. Silence, unreadable audio, very long text and translations with no Bulgarian words can be rejected. Check both texts before judging the sound. Names, tense, gender, numbers and short words can be wrong, especially in noisy recordings.

## Checks

From `local/`, run `python -m unittest -v test_server` for HTTP and input validation tests. They use the standard library and need no weights. To check a recording independently, use the virtual environment's Python interpreter to run `local/transcribe.py path/to/sample.wav` from the project root. This command prints both texts in the terminal.

The [health endpoint](http://127.0.0.1:8765/api/health) returns `{"free":true}` once the required packages and model files are present. If it returns false, use the same virtual environment for both downloads and the server, check the selected models directory and restart the server.

The browser sends a raw mono PCM16 WAV at 22,050 Hz to `POST /api/reflect`. A successful response contains `english`, `bulgarian` and three base64 WAV strings in `clips`. The levels run from 0 to 2. Rhythm only reuses level 0. If a translated reading expands beyond 28 seconds, the server asks for a shorter sentence. Invalid requests receive an HTTP error and an `error` message.

## Model sources

- [Systran faster-whisper-base.en](https://huggingface.co/Systran/faster-whisper-base.en/tree/3d3d5dee26484f91867d81cb899cfcf72b96be6c) is a CTranslate2 conversion of OpenAI's English Whisper Base model. The model card lists the MIT license.
- [Argos Translate English to Bulgarian 1.9](https://argos-net.com/v1/translate-en_bg-1_9.argosmodel) supplies the tokenizer and translation weights. Its README credits Jörg Tiedemann and Santhosh Thottingal, “OPUS-MT — Building open translation services for the World”, EAMT 2020, and identifies the original OPUS model as [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The installer extracts the supplied CTranslate2 model files and SentencePiece tokenizer unchanged.
- [Dimitar, Bulgarian medium](https://huggingface.co/rhasspy/piper-voices/tree/97f2183611472245675bc257b5849a85ad0e853e/bg/bg_BG/dimitar/medium) supplies the synthetic voice. The Python package `piper-tts` lists GPL-3.0-or-later. Model assets have their own terms.

The project does not bundle these weights. `requirements-asr.txt` pins the direct runtime dependencies, including PyAV 16.1.0 because the decoder in faster-whisper 1.2.1 requires its `metadata_errors` argument.
