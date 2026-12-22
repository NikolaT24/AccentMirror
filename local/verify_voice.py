"""Check the local Bulgarian voice. Run after installing the model assets."""

import hashlib
import io
import tempfile
import unittest
import wave
from pathlib import Path
from unittest.mock import patch

import numpy as np

import render


class VoiceTests(unittest.TestCase):
    def test_requires_an_installed_voice(self):
        self.assertTrue(
            render.installed(),
            "Install dependencies and run python render.py --download.",
        )

    def test_bad_arguments(self):
        for text in ("", " ", "…", "Hello", "а" * 513, None):
            with self.subTest(text=text), self.assertRaises(ValueError):
                render.render_text(text, 0)
        for value in (True, -1, 3, 0.0, "0", None):
            with self.subTest(strength=value), self.assertRaises(ValueError):
                render.render_text("Добър ден.", value)

    def test_pronunciation(self):
        phones = "zdravˈejte, kˈak ste dnˈes? sˈofijɐ."
        readings = [render._respell(phones, strength) for strength in range(3)]
        self.assertEqual(len(set(readings)), 3)
        self.assertEqual(readings[0], phones)
        self.assertIn("sˈoufijə", readings[1])
        self.assertIn("soufˈijə", readings[2])
        self.assertEqual(render._respell("ɡotˈovɐ", 0), "ɡotˈovɐ")

    def test_multi_sentence_inference_without_network(self):
        text = "Здравейте, как сте днес? Утре ще отида в София."
        with patch(
            "render.urlopen", side_effect=AssertionError("unexpected network call")
        ):
            for strength in range(3):
                with self.subTest(strength=strength):
                    content = render.render_text(text, strength)
                    with wave.open(io.BytesIO(content)) as audio:
                        self.assertEqual(audio.getparams()[:3], (1, 2, 22050))
                        self.assertGreater(audio.getnframes(), 22050 * 2)
                        frames = audio.readframes(audio.getnframes())
                    samples = np.frombuffer(frames, dtype="<i2").astype(np.float32)
                    self.assertLess(float(np.max(np.abs(samples))), 30000)
                    self.assertGreater(float(np.std(samples)), 500)

    def test_invalid_signal(self):
        for signal in ([], [0.0] * 100, [np.nan, 0.01], [0.04, np.inf]):
            with self.subTest(signal=signal), self.assertRaises(RuntimeError):
                render.level_pcm(np.array(signal))

    def test_download_is_atomic_and_verified(self):
        with tempfile.TemporaryDirectory() as directory:
            models = Path(directory)
            path = models / "test.onnx"
            initial, valid = b"keep", b"pass"
            path.write_bytes(initial)
            digest = hashlib.sha256(valid).hexdigest()
            with (
                patch.object(render, "MODELS", models),
                patch.object(render, "FILES", {path: (4, digest)}),
            ):
                for invalid in (b"partial", b"bad!", b""):
                    with (
                        patch("render.urlopen", return_value=io.BytesIO(invalid)),
                        self.assertRaises(ValueError),
                    ):
                        render.download()
                    self.assertEqual(path.read_bytes(), initial)
                with patch("render.urlopen", return_value=io.BytesIO(valid)):
                    render.download()
                self.assertEqual(path.read_bytes(), valid)
                with patch(
                    "render.urlopen", side_effect=AssertionError("re-downloaded file")
                ):
                    render.download()


if __name__ == "__main__":
    unittest.main()
