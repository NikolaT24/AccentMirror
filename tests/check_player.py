"""Optional UI check with Python Playwright and a system or managed browser."""
from array import array
from contextlib import contextmanager
from http.server import ThreadingHTTPServer
from pathlib import Path
import json
import sys
from shutil import which
from tempfile import TemporaryDirectory
from threading import Thread
import wave

from playwright.sync_api import sync_playwright
from check_panel import check_panel

PROJECT = Path(__file__).resolve().parents[1]
DEMO = PROJECT / "dist" / "audio" / "demo"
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


def check_sample_download(page, level, variant):
    with page.expect_download() as download:
        page.click("#save")
    label = variant if level == "en" else variant + "-simulated-bg"
    assert download.value.suggested_filename == f"AccentMirror-sample-{label}.wav"
    original = "1.wav" if level == "en" else f"1-{level}.wav"
    actual, expected = pcm(download.value.path()), pcm(DEMO / original)
    assert len(actual) == len(expected)
    assert max(abs(a - b) for a, b in zip(actual, expected)) <= 1


def microphone_fixture(path):
    """Pad the demo so device startup and a late stop cannot cut or repeat speech."""
    with wave.open(str(DEMO / "1.wav"), "rb") as source, wave.open(str(path), "wb") as target:
        target.setparams(source.getparams())
        second = source.getframerate() * source.getsampwidth() * source.getnchannels()
        target.writeframes(bytes(second // 2))
        target.writeframes(source.readframes(source.getnframes()))
        target.writeframes(bytes(second * 12))


def wait_for_take(page):
    page.wait_for_selector('#listen:not([hidden]), #message:not([hidden])', timeout=120000)
    assert page.is_visible("#listen"), page.inner_text("#message")


def check_microphone(page, url):
    # Chrome's fake device is the only input. Observe its real track lifecycle
    # without replacing the stream or bypassing the AudioWorklet.
    page.context.grant_permissions(["microphone"], origin=url.rstrip("/"))
    page.evaluate("""() => {
        const devices = navigator.mediaDevices
        const open = devices.getUserMedia.bind(devices)
        window.testTracks = []
        devices.getUserMedia = async constraints => {
            const stream = await open(constraints)
            window.testTracks.push(...stream.getAudioTracks())
            return stream
        }
    }""")
    page.click("#mic")
    page.wait_for_selector('#mic.record, #message:not([hidden])')
    assert page.is_visible("#cancel"), page.inner_text("#message")
    assert page.evaluate("testTracks[0].readyState") == "live"
    # Use the studio's audio clock. The padded sentence ends before five seconds.
    page.wait_for_function("""() => {
        const stamp = document.querySelector('#time').textContent
        return stamp.startsWith('0:') && stamp >= '0:05'
    }""")
    with page.expect_worker(lambda w: w.url.endswith("/voice-worker.mjs")):
        page.click("#mic")
    assert page.evaluate("testTracks[0].readyState") == "ended"
    wait_for_take(page)
    assert page.is_visible('#personal[aria-pressed="true"]')
    assert page.is_visible("#regional") and "Your recording" in page.inner_text("#regionalTitle")
    page.click('[data-take="en"]')
    with page.expect_download() as download:
        page.click("#save")
    captured = pcm(download.value.path())
    assert len(captured) > 4 * 22050 and max(captured) > 1000
    page.click("#reset")

    page.click("#mic")
    page.wait_for_selector("#mic.record")
    assert page.evaluate("testTracks[1].readyState") == "live"
    page.click("#cancel")
    assert page.evaluate("testTracks[1].readyState") == "ended"
    assert page.is_enabled("#mic") and page.is_visible("#actions")
    assert page.is_hidden("#busy") and page.is_hidden("#message")
    print("Synthetic microphone capture, worker, export and cancellation passed")


def check_blind(page):
    page.check("#blindFirst")
    assert page.is_disabled("#startMode")
    page.click("#sample")
    page.wait_for_selector("#blind[open]")
    assert page.is_hidden("#pitchOption")
    assert page.is_hidden("#regional")
    assert page.inner_text("#roundName") == "Full sentence"
    assert page.is_disabled('[data-answer="a"]')
    assert page.evaluate("document.querySelector('#blind').scrollWidth <= document.querySelector('#blind').clientWidth")
    page.click("#trialAll")
    page.wait_for_selector('#trialAll[aria-pressed="true"]')
    page.click("#trialAll")
    assert page.is_disabled('[data-answer="a"]')
    page.keyboard.press("Escape")
    page.wait_for_selector("#blind", state="hidden")
    page.click("#reset")
    if page.viewport_size["width"] == 390:
        page.click("#sample")
        page.wait_for_selector("#blind[open]")
        rounds = int(page.inner_text("#roundNumber").split()[-1])
        for i in range(rounds):
            assert page.is_disabled('[data-answer="tie"]')
            assert "Personal" not in page.inner_text("#blind")
            assert "Rhythm only" not in page.inner_text("#blind")
            page.click("#trialAll")
            page.wait_for_selector('[data-answer="tie"]:enabled', timeout=20000)
            page.click('[data-answer="tie"]')
        assert page.inner_text("#sentenceResult") == "No clear difference"
        with page.expect_download() as download:
            page.click("#saveVotes")
        result = json.loads(download.value.path().read_text())
        assert result["source"] == "demo" and result["blindFirst"]
        assert len(result["trials"]) == rounds
        assert sum(t["type"] == "control" for t in result["trials"]) == 1
        assert sum(r["count"] for r in result["phrases"]) == rounds - 2
        page.keyboard.press("Escape")
        page.wait_for_selector("#blind", state="hidden")
        page.click("#reset")
        print("Blind comparison, cancellation and response export passed")
    page.uncheck("#blindFirst")
    assert page.is_enabled("#startMode")


def check_start_mode(page):
    mode = page.locator("#startMode")
    assert mode.input_value() == "auto"
    mode.select_option("light")
    assert page.evaluate("localStorage.getItem('accentmirror.startMode')") == "light"
    page.reload()
    assert mode.input_value() == "light"
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")

    # Blind playback must still present the regular comparisons without
    # replacing the mode chosen for the next labelled take.
    check_blind(page)
    assert mode.input_value() == "light"
    page.click("#sample")
    page.wait_for_selector('[data-level="1"][aria-pressed="true"]')
    assert page.is_visible("#personal")
    assert page.is_visible("#followPitch") and not page.is_checked("#followPitch")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    check_sample_download(page, "1", "light")
    page.check("#followPitch")
    assert "Following the English pitch" in page.inner_text("#pitchStatus")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    with page.expect_download() as download:
        page.click("#save")
    assert download.value.suggested_filename == "AccentMirror-sample-light-intonation-simulated-bg.wav"
    actual, original = pcm(download.value.path()), pcm(DEMO / "1-1.wav")
    assert len(actual) == len(original)
    assert max(abs(a - b) for a, b in zip(actual, original)) > 1
    page.uncheck("#followPitch")
    check_sample_download(page, "1", "light")
    page.check("#followPitch")
    page.click("#personal")
    page.wait_for_selector('#personal[aria-pressed="true"]')
    assert page.is_hidden("#pitchOption")
    check_sample_download(page, "4", "personal")
    page.wait_for_selector("#segments button:first-child")
    assert page.locator("#segments button").count() == 6
    page.click("#reset")
    assert mode.input_value() == "light"
    mode.select_option("auto")
    assert page.evaluate("localStorage.getItem('accentmirror.startMode')") is None
    page.reload()
    assert mode.input_value() == "auto"
    assert not page.is_checked("#followPitch")
    print("Guided start mode, blind override, Light intonation and Personal playback passed")


def check_page(page, url):
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(url)
    check_start_mode(page)
    page.click("#sample")
    page.wait_for_selector('[data-level="4"][aria-pressed="true"]')
    page.wait_for_selector("#regional")
    assert page.inner_text("#usScore") == "46%" and page.inner_text("#ukScore") == "49%"
    assert page.get_by_role("meter", name="American English").evaluate("el => el.value") == 46
    assert page.get_by_role("meter", name="British English").evaluate("el => el.value") == 49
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
        check_sample_download(page, level, variant)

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
        page.set_input_files("#file", str(DEMO / "1.wav"))
        wait_for_take(page)
        assert page.is_visible("#personal")
        assert page.locator("#segments button").count() == 6
        page.click('[data-level="3"]')
        page.wait_for_selector('[data-level="3"][aria-pressed="true"]')
        page.click('[data-level="1"]')
        page.wait_for_selector("#followPitch", timeout=120000)
        page.check("#followPitch")
        assert "Following the English pitch" in page.inner_text("#pitchStatus")
        with page.expect_download() as download:
            page.click("#save")
        assert download.value.suggested_filename == "AccentMirror-light-intonation-simulated-bg.wav"
        page.click("#reset")

        # Prompt one is still selected. A different script must suppress both
        # the previous phrase comparison and unsupported similarity scores.
        page.select_option("#startMode", "light")
        page.set_input_files("#file", str(DEMO / "4.wav"))
        wait_for_take(page)
        assert page.is_visible('[data-level="3"][aria-pressed="true"]')
        assert page.is_hidden("#personal") and page.is_hidden("#pairs")
        assert page.is_hidden("#regional") and page.is_visible("#regionalHint")
        page.click("#details")
        assert page.is_visible("#scores") and "%" not in page.inner_text("#scores")
        assert page.locator(".scoreline").count() == 0
        page.click('[data-level="1"]')
        page.wait_for_selector('[data-level="1"][aria-pressed="true"]', timeout=120000)
        assert page.is_hidden("#pitchOption")
        with page.expect_download() as download:
            page.click("#save")
        assert download.value.suggested_filename == "AccentMirror-light-simulated-bg.wav"
        page.click("#reset")
        page.select_option("#startMode", "auto")
        print("Mismatched guided input passed")
        check_microphone(page, url)
    assert not errors, errors


if __name__ == "__main__":
    with studio() as url, sync_playwright() as pw, TemporaryDirectory() as temp:
        fixture = Path(temp).resolve() / "synthetic.wav"
        microphone_fixture(fixture)
        browser = pw.chromium.launch(
            executable_path=(
                which("google-chrome") or which("chromium") or which("chromium-browser")
            ),
            args=[
                "--use-fake-device-for-media-stream",
                f"--use-file-for-fake-audio-capture={fixture}",
            ],
        )
        check_panel(browser)
        for width in (320, 390, 1280):
            page = browser.new_page(viewport={"width": width, "height": 800})
            check_page(page, url)
            print(width, "passed")
            page.close()
        browser.close()
