"""Loopback tests. No models or microphone required. Run from local/."""

from http.client import HTTPConnection
from io import BytesIO
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from threading import Thread
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch
import wave

import render
import server
from speech_errors import SpeechInputError
import transcribe


def wav(frames=server.RATE, rate=server.RATE, channels=1):
    output = BytesIO()
    with wave.open(output, "wb") as stream:
        stream.setparams((channels, 2, rate, 0, "NONE", ""))
        stream.writeframes(bytes(frames * channels * 2))
    return output.getvalue()


class PronunciationTests(unittest.TestCase):
    def test_definite_hour_stress_and_word_boundaries(self):
        for strength in range(3):
            phones = render._respell("tʃˈasət? tʃˈasətɐ tʃˈas", strength)
            self.assertEqual(phones.split()[0], ("tʃɐsˈət?" if strength == 0 else "tʃəsˈət?"))
            self.assertIn("tʃˈasət", phones.split()[1])
            self.assertEqual(phones.split()[2], "tʃˈas")


class LocalServerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        temp = TemporaryDirectory()
        cls.addClassCleanup(temp.cleanup)
        dist = Path(temp.name) / "dist"
        dist.mkdir()
        (dist / "index.html").write_bytes(b"test")
        (dist.parent / "secret").write_bytes(b"private")
        for directory in ("engine", "audio"):
            (dist / directory).mkdir()
        root = patch.object(server, "DIST", dist)
        root.start()
        cls.addClassCleanup(root.stop)
        cls.app = server.ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        t = Thread(target=cls.app.serve_forever, daemon=True)
        t.start()
        cls.addClassCleanup(cls.app.server_close)
        cls.addClassCleanup(cls.app.shutdown)
        cls.host = f"127.0.0.1:{cls.app.server_port}"
        cls.origin = "http://" + cls.host

    def raw(self, method, path, data=None, **headers):
        conn = HTTPConnection(self.host, timeout=5)
        try:
            conn.request(method, path, body=data, headers=headers)
            response = conn.getresponse()
            body = response.read()
            self.assertIsNone(response.headers.get("Access-Control-Allow-Origin"))
            return response.status, response.headers, body
        finally:
            conn.close()

    def request(self, path, data=None, **headers):
        status, response, body = self.raw(
            "GET" if data is None else "POST", path, data, **headers
        )
        self.assertEqual(response.get("Cache-Control"), "no-store")
        self.assertNotIn("ETag", response)
        if response.get_content_type() == "application/json":
            body = json.loads(body)
        return status, body

    def post(self, data, **headers):
        defaults = {"Origin": self.origin, "Content-Type": "audio/wav"}
        return self.request("/api/reflect", data, **(defaults | headers))

    def test_static_scope(self):
        self.assertEqual(self.request("/"), (200, b"test"))
        for path in ("/../secret", "/%2E%2E/secret", "/%00", "/api/reflect"):
            self.assertEqual(self.request(path)[0], 404)

    def test_asset_revalidation(self):
        for name in ("engine/voice.onnx", "audio/reference.wav"):
            file = server.DIST / name
            path = "/" + name
            data = b"fixture" * 50_000
            file.write_bytes(data)
            code, headers, body = self.raw("GET", path)
            self.assertEqual((code, body), (200, data))
            self.assertEqual(headers["Cache-Control"], "private, no-cache")
            etag = headers["ETag"]
            self.assertTrue(etag)
            code, headers, body = self.raw("HEAD", path)
            self.assertEqual((code, body), (200, b""))
            self.assertEqual(int(headers["Content-Length"]), len(data))
            validator = {"If-None-Match": '"other", ' + etag}
            code, headers, body = self.raw("GET", path, **validator)
            self.assertEqual((code, body), (304, b""))
            self.assertEqual(headers["ETag"], etag)
            self.assertNotIn("Content-Length", headers)
            file.write_bytes(b"updated")
            code, headers, body = self.raw("GET", path, **validator)
            self.assertEqual((code, body), (200, b"updated"))
            self.assertNotEqual(headers["ETag"], etag)

    def test_host_and_origin(self):
        self.assertEqual(self.request("/", Host="not.local")[0], 403)
        self.assertEqual(self.request("/api/reflect", wav())[0], 403)
        self.assertEqual(self.post(wav(), Origin="null")[0], 403)
        self.assertEqual(self.post(wav(), Origin="https://elsewhere.test")[0], 403)
        self.assertEqual(self.post(wav(), **{"Sec-Fetch-Site": "cross-site"})[0], 403)

    def test_input_validation(self):
        for data in (
            b"",
            b"bad",
            wav()[:-2],
            wav(100),
            wav(server.RATE // 4),
            wav(rate=44100),
            wav(channels=2),
            wav(server.MAX_FRAMES + 1),
        ):
            self.assertEqual(self.post(data)[0], 422)
        self.assertEqual(self.post(bytes(server.MAX_BYTES + 1))[0], 413)
        self.assertEqual(self.post(wav(), **{"Content-Type": "text/plain"})[0], 415)
        self.assertEqual(self.post(wav(), **{"Content-Length": "-1"})[0], 400)

    @patch.object(server, "ready", return_value=False)
    def test_not_installed(self, ready):
        self.assertEqual(self.request("/api/health"), (200, {"free": False}))
        self.assertEqual(self.post(wav())[0], 503)

    @patch.object(server, "ready", return_value=True)
    def test_ready_and_busy(self, ready):
        self.assertEqual(self.request("/api/health"), (200, {"free": True}))
        with server.BUSY:
            self.assertEqual(self.post(wav(server.MAX_FRAMES))[0], 429)
        expected = {"english": "Hi", "bulgarian": "Здравей", "clips": ["a", "b", "c"]}
        with patch.object(server, "reflect", return_value=expected):
            self.assertEqual(self.post(wav(server.MAX_FRAMES)), (200, expected))

    @patch.object(server, "ready", return_value=True)
    def test_processing_error(self, ready):
        for failure in (RuntimeError, ValueError, TimeoutError):
            with patch.object(server, "reflect", side_effect=failure("private")):
                code, body = self.post(wav())
                self.assertEqual(code, 500)
                self.assertNotIn("private", body["error"])
            self.assertFalse(server.BUSY.locked())
        with patch.object(server, "reflect", side_effect=SpeechInputError("Try again.")):
            code, body = self.post(wav())
            self.assertEqual((code, body), (422, {"error": "Try again."}))
        self.assertFalse(server.BUSY.locked())

    def test_unavailable_optional_dependency(self):
        with patch.object(transcribe, "installed", side_effect=ValueError("broken")):
            self.assertEqual(self.request("/api/health"), (200, {"free": False}))
            self.assertEqual(self.request("/"), (200, b"test"))


class SpeechLimitsTests(unittest.TestCase):
    def test_setup_diagnostics(self):
        with patch.dict(sys.modules, {"av": None}):
            with self.assertRaisesRegex(SystemExit, "speech packages"):
                server.check_setup()
        modules = {
            name: Mock()
            for name in (
                "av", "numpy", "onnxruntime", "ctranslate2", "faster_whisper",
                "piper_tts", "sentencepiece",
            )
        }
        with (
            patch.dict(sys.modules, modules),
            patch.object(transcribe, "installed", return_value=False) as asr,
            patch.object(server, "ready", return_value=False) as ready,
        ):
            with self.assertRaisesRegex(SystemExit, "transcribe.py --download"):
                server.check_setup()
            asr.return_value = True
            with self.assertRaisesRegex(SystemExit, "render.py --download"):
                server.check_setup()
            ready.return_value = True
            server.check_setup()

    def test_incomplete_translation(self):
        model, tokenizer = Mock(), Mock()
        tokenizer.encode.return_value = ["▁Hello"]
        model.translate_batch.return_value = [
            SimpleNamespace(hypotheses=[["▁Здравейте"]])
        ]
        with patch.object(transcribe, "_translator", return_value=(model, tokenizer)):
            self.assertEqual(transcribe.translate("Hello."), "Здравейте")
            with self.assertRaises(SpeechInputError):
                transcribe.translate("Hello. Goodbye.")

    def test_render_respects_total_playable_duration(self):
        from array import array

        voice = Mock()
        voice.phonemize.return_value = ["zdravˈej"] * 3
        fake_piper = SimpleNamespace(SynthesisConfig=Mock())
        with (
            patch.dict(sys.modules, {"piper_tts": fake_piper}),
            patch.object(render, "installed", return_value=True),
            patch.object(render, "_voice", return_value=voice),
            patch.object(render, "level_pcm") as level,
        ):
            level.return_value = array("h", [1]) * (render.MAX_SAMPLES // 2 + 1), 0
            with self.assertRaisesRegex(SpeechInputError, "too long"):
                render.render_text("Здравей.", 1)
            self.assertEqual(level.call_count, 2)
            level.return_value = array("h", [1]) * 100, 0
            with self.assertRaisesRegex(SpeechInputError, "longer"):
                render.render_text("Здравей.", 1)
            level.return_value = array("h", [1]) * (render.MAX_SAMPLES // 3), 0
            with wave.open(BytesIO(render.render_text("Здравей.", 1))) as output:
                self.assertEqual(output.getnframes(), render.MAX_SAMPLES)


if __name__ == "__main__":
    unittest.main()
