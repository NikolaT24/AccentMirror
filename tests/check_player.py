"""Optional UI check. Requires Python Playwright and its Chromium installation."""
from array import array
from contextlib import contextmanager
from http.server import ThreadingHTTPServer
from pathlib import Path
import sys
from shutil import which
from threading import Thread
import wave

from playwright.sync_api import sync_playwright

PROJECT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PROJECT / "local"))
from server import Handler


@contextmanager
def studio():
    """Serve the bundled studio on an ephemeral loopback port for this test."""
    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as httpd:
        worker = Thread(target=httpd.serve_forever, daemon=True)
        worker.start()
        try:
            yield f"http://127.0.0.1:{httpd.server_port}/"
        finally:
            httpd.shutdown()
            worker.join()


def pcm(path):
    with wave.open(str(path), "rb") as wav:
        assert (wav.getframerate(), wav.getnchannels(), wav.getsampwidth()) == (22050, 1, 2)
        samples = array("h", wav.readframes(wav.getnframes()))
        if sys.byteorder == "big":
            samples.byteswap()
        return samples


def check_page(page, url):
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(url)
    page.click("#sample")
    page.wait_for_selector('[data-level="4"][aria-pressed="true"]')
    page.click("#segments button:first-child")
    page.wait_for_selector("#pairAction", state="visible")
    assert page.inner_text("#pairAction") == "Stop"
    page.click("#comparePhrase")
    assert page.inner_text("#pairAction") == "Play all three"
    options = [
        ("4", "personal"),
        ("3", "rhythm"),
        ("2", "stronger"),
        ("1", "light"),
        ("4", "personal"),
        ("0", "plain"),
        ("en", "english"),
    ]
    for level, variant in options:
        attribute = "data-take" if level in ("0", "en") else "data-level"
        selector = f'[{attribute}="{level}"]'
        page.click(selector)
        page.wait_for_selector(selector + '[aria-pressed="true"]')
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        with page.expect_download() as download:
            page.click("#save")
        label = variant if level == "en" else variant + "-simulated-bg"
        assert download.value.suggested_filename == f"AccentMirror-sample-{label}.wav"
        original = "1.wav" if level == "en" else f"1-{level}.wav"
        actual = pcm(download.value.path())
        expected = pcm(PROJECT / "dist" / "audio" / "demo" / original)
        assert len(actual) == len(expected)
        assert max(abs(a - b) for a, b in zip(actual, expected)) <= 1

    page.click('[data-take="mirror"]')
    page.wait_for_selector('[data-level="4"][aria-pressed="true"]')
    page.click("#details")
    page.wait_for_selector("#scores")
    assert page.locator(".scoreline").count() == 9
    page.click("#reset")
    page.wait_for_selector("#start")
    if page.viewport_size["width"] == 1280:
        # Exercise the actual decoder and speech worker using only the packaged
        # synthetic voice. Keep the physical microphone and user files untouched.
        source = PROJECT / "dist" / "audio" / "demo" / "1.wav"
        page.set_input_files("#file", str(source))
        page.wait_for_selector('#listen:not([hidden]), #message:not([hidden])', timeout=120000)
        assert page.is_visible("#listen"), page.inner_text("#message")
        assert page.is_visible("#personal")
        assert page.locator("#segments button").count() == 6
        page.click('[data-level="3"]')
        page.wait_for_selector('[data-level="3"][aria-pressed="true"]')
        page.click("#reset")
    assert not errors, errors


if __name__ == "__main__":
    with studio() as url, sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=which("google-chrome"))
        for width in (320, 390, 1280):
            page = browser.new_page(viewport={"width": width, "height": 800})
            check_page(page, url)
            print(width, "passed")
            page.close()
        browser.close()
