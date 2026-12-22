"""Loopback-only static site and optional speech endpoint for AccentMirror."""

from base64 import b64encode
import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import io
import json
import mimetypes
import os
from pathlib import Path
from shutil import copyfileobj
import struct
from threading import Lock
from urllib.parse import unquote
import wave

import transcribe
from speech_errors import SpeechInputError


DIST = Path(__file__).resolve().parents[1] / "dist"
RATE = 22_050
MAX_FRAMES = RATE * 15
MAX_BYTES = 2 * MAX_FRAMES + 4096
BUSY = Lock()


def ready():
    try:
        if not transcribe.installed():
            return False
        import render

        return render.installed()
    except (ImportError, OSError, RuntimeError, ValueError):
        return False


def clean_wav(data):
    """Validate the format and strip all non-audio chunks before inference."""
    try:
        with wave.open(io.BytesIO(data), "rb") as wav:
            size = wav.getnframes()
            fmt = wav.getnchannels(), wav.getsampwidth(), wav.getframerate()
            if fmt != (1, 2, RATE) or not RATE <= 4 * size <= 4 * MAX_FRAMES:
                raise ValueError
            pcm = wav.readframes(size)
            if len(pcm) != size * 2:
                raise ValueError
    except (wave.Error, EOFError, struct.error, ValueError, RuntimeError) as error:
        raise SpeechInputError(
            "Use a 0.25–15 second mono PCM16 WAV at 22050 Hz."
        ) from error
    stream = io.BytesIO()
    with wave.open(stream, "wb") as wav:
        wav.setparams((1, 2, RATE, 0, "NONE", ""))
        wav.writeframes(pcm)
    stream.seek(0)
    return stream


def reflect(stream):
    from render import render_text

    english = transcribe.transcribe_wav(stream)
    bulgarian = transcribe.translate(english)
    clips = [
        b64encode(render_text(bulgarian, level)).decode("ascii") for level in range(3)
    ]
    return {"english": english, "bulgarian": bulgarian, "clips": clips}


class Handler(BaseHTTPRequestHandler):
    timeout = 15

    def log_message(self, *_):
        # Do not log request paths, recordings, transcripts or translations.
        pass

    def _reply(self, status, data, mime="application/json; charset=utf-8", *, asset=None):
        if asset is None:
            data = json.dumps(data, ensure_ascii=False).encode("utf-8")
            length = len(data)
            etag = None
        else:
            info = os.fstat(data.fileno())
            length = info.st_size
            etag = None
            # Only bundled engine files and synthetic reference audio can be
            # revalidated. Never cache requests with a user's voice or text.
            if asset in {"engine", "audio"}:
                etag = f'W/"{info.st_mtime_ns:x}-{length:x}-{info.st_ino:x}"'
                tags = self.headers.get("If-None-Match", "").split(",")
                if any(tag.strip() in {"*", etag, etag[2:]} for tag in tags):
                    status = 304
        try:
            self.send_response(status)
            if status != 304:
                self.send_header("Content-Type", mime)
                self.send_header("Content-Length", str(length))
            if etag:
                self.send_header("Cache-Control", "private, no-cache")
                self.send_header("ETag", etag)
            else:
                self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Cross-Origin-Resource-Policy", "same-origin")
            self.send_header(
                "Content-Security-Policy", "frame-ancestors 'none'; object-src 'none'"
            )
            self.send_header("Referrer-Policy", "no-referrer")
            self.end_headers()
            if self.command == "HEAD" or status == 304:
                return
            if asset is None:
                self.wfile.write(data)
            else:
                copyfileobj(data, self.wfile, length=128 * 1024)
        except OSError:
            pass

    def _error(self, status, message):
        self._reply(status, {"error": message})

    def _local(self):
        port = self.server.server_port
        host = self.headers.get("Host", "")
        origins = self.headers.get_all("Origin", [])
        return (
            self.headers.get_all("Host") == [host]
            and host in {f"127.0.0.1:{port}", f"localhost:{port}"}
            and self.headers.get("Sec-Fetch-Site", "none") in {"same-origin", "none"}
            and (
                origins == [f"http://{host}"]
                or (not origins and self.command in {"GET", "HEAD"})
            )
        )

    def do_GET(self):
        if not self._local():
            return self._error(403, "Use the local AccentMirror address.")
        path = self.path.partition("?")[0]
        if path == "/api/health":
            return self._reply(200, {"free": ready()})
        try:
            name = unquote(path).lstrip("/") or "index.html"
            root = DIST.resolve()
            file = (root / name).resolve()
            if not file.is_relative_to(root) or not file.is_file():
                raise FileNotFoundError
            stream = file.open("rb")
        except (OSError, ValueError, RuntimeError):
            return self._error(404, "File not found.")
        mime = {
            ".mjs": "text/javascript",
            ".css": "text/css",
            ".wasm": "application/wasm",
            ".woff2": "font/woff2",
            ".svg": "image/svg+xml",
            ".wav": "audio/wav",
        }.get(
            file.suffix,
            mimetypes.guess_type(file.name)[0] or "application/octet-stream",
        )
        with stream:
            self._reply(200, stream, mime, asset=file.relative_to(root).parts[0])

    do_HEAD = do_GET

    def _reject_body(self, length, status, message):
        # Release the error response immediately. Give an in-flight loopback
        # upload a short, bounded drain so the caller can still read the status.
        self._error(status, message)
        self.close_connection = True
        remaining = min(length, 2 * MAX_BYTES)
        try:
            self.connection.settimeout(0.25)
            while remaining:
                chunk = self.rfile.read(min(remaining, 65536))
                if not chunk:
                    break
                remaining -= len(chunk)
        except OSError:
            pass

    def do_POST(self):
        if not self._local():
            return self._error(403, "Open the app on this computer to record.")
        if self.path != "/api/reflect":
            return self._error(404, "Unknown endpoint.")
        if self.headers.get_content_type() not in {
            "audio/wav",
            "audio/x-wav",
            "application/octet-stream",
        }:
            return self._error(415, "Send a WAV recording.")
        lengths = self.headers.get_all("Content-Length", [])
        if (
            "Transfer-Encoding" in self.headers
            or len(lengths) != 1
            or len(lengths[0]) > 12
            or not lengths[0].isascii()
            or not lengths[0].isdigit()
        ):
            return self._error(400, "Invalid recording length.")
        length = int(lengths[0])
        if length > MAX_BYTES:
            return self._reject_body(length, 413, "Record up to 15 seconds.")
        if not BUSY.acquire(blocking=False):
            return self._reject_body(
                length, 429, "Another recording is processing. Try again shortly."
            )
        try:
            status, body = self._process(length)
        finally:
            # Release before a client can receive a response and immediately retry.
            BUSY.release()
        self._reply(status, body)

    def _process(self, length):
        try:
            data = self.rfile.read(length)
        except TimeoutError:
            return 408, {"error": "The recording took too long to arrive."}
        except OSError:
            return 400, {"error": "The recording was interrupted."}
        try:
            if len(data) != length:
                return 400, {"error": "The recording was incomplete."}
            stream = clean_wav(data)
            if not ready():
                return 503, {
                    "error": "Finish installing the local speech models and restart the app."
                }
            return 200, reflect(stream)
        except SpeechInputError as error:
            return 422, {"error": str(error)}
        except Exception:
            return 500, {
                "error": "Local speech processing failed. Try again or check the installation."
            }


def check_setup():
    """Verify local dependencies without installing, downloading or recording."""
    try:
        import av
        import numpy
        import onnxruntime
        from ctranslate2 import Translator
        from faster_whisper import WhisperModel
        from piper_tts import PiperConfig, PiperVoice, SynthesisConfig
        from sentencepiece import SentencePieceProcessor
    except Exception as exc:
        raise SystemExit(
            "The speech packages could not load. Use Python 3.12 in the project "
            "virtual environment and reinstall both requirements files.\n"
            f"{type(exc).__name__}: {exc}"
        ) from None
    if not transcribe.installed():
        raise SystemExit(
            "Recognition or translation files are missing or damaged. "
            "Run local/transcribe.py --download in the project environment."
        )
    if not ready():
        raise SystemExit(
            "The Bulgarian voice is missing or damaged. "
            "Run local/render.py --download in the project environment."
        )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--check",
        action="store_true",
        help="Verify free speech dependencies and model files offline, then exit.",
    )
    args = parser.parse_args()
    if not (DIST / "index.html").is_file():
        raise SystemExit("Build the app first. Missing dist/index.html.")
    if args.check:
        check_setup()
        print("Free speech packages loaded and model files verified.")
        return
    try:
        app = ThreadingHTTPServer(("127.0.0.1", 8765), Handler)
    except OSError as exc:
        raise SystemExit(
            "Could not open 127.0.0.1:8765. Close any other running copy "
            f"of AccentMirror and try again.\n{exc}"
        ) from None
    with app as server:
        print(
            "Open http://127.0.0.1:8765/ in your browser. Press Ctrl+C to stop.",
            flush=True,
        )
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
