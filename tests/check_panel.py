"""Exercise the two exported HTML files with disposable synthetic responses."""
import json
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory

from playwright.sync_api import expect

PROJECT = Path(__file__).resolve().parents[1]


def download_json(page, selector):
    with page.expect_download() as download:
        page.click(selector)
    assert download.value.suggested_filename.endswith(".json")
    return json.loads(download.value.path().read_bytes())


def check_layout(page):
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")


def check_panel(browser):
    with TemporaryDirectory() as temp, browser.new_context(
        offline=True, viewport={"width": 360, "height": 800}
    ) as context:
        root = Path(temp).resolve()
        subprocess.run(["node", "scripts/build-panel.mjs", "--out", str(root)],
                       cwd=PROJECT, check=True)
        page = context.new_page()
        errors, requests = [], []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("request", lambda r: requests.append(r.url.split(":", 1)[0]))
        # Speed up actual audio decoding and playback. Only the browser's own
        # ended event can unlock a response.
        page.add_init_script("""(() => {
            window.completedClips = 0
            const play = HTMLMediaElement.prototype.play
            HTMLMediaElement.prototype.play = function (...args) {
                this.playbackRate = 4
                this.addEventListener("ended", () => window.completedClips++, {once: true})
                return play.apply(this, args)
            }
        })()""")
        page.goto((root / "AccentMirror-Listen.html").as_uri())
        check_layout(page)
        page.click("#lang")
        assert page.locator("html").get_attribute("lang") == "bg"
        check_layout(page)
        assert page.is_disabled("#start")
        page.check("#eligible")
        assert page.is_disabled("#start")
        page.check("#blind")
        page.click("#start")
        page.click("#all")
        page.click("#all")
        assert page.is_disabled("#tie")
        page.click("#english")
        page.locator("#english.heard").wait_for()
        assert page.evaluate("window.completedClips") == 1
        for _ in range(5):
            check_layout(page)
            assert page.is_disabled("#tie")
            assert "personal" not in page.inner_text("body").lower()
            page.click("#all")
            page.wait_for_selector("#tie:enabled", timeout=20000)
            page.click("#tie")
        response = download_json(page, "#save")
        assert response == download_json(page, "#save")
        assert re.fullmatch("demo-[a-f0-9]{16}", response["studyId"])
        assert response["language"] == "bg"
        assert len(response["trials"]) == 5
        assert all(t["vote"] == "tie" for t in response["trials"])

        page.goto((root / "AccentMirror-Results.html").as_uri())
        assert page.inner_text("#count") == "0"
        check_layout(page)
        page.click("#lang")
        assert page.locator("html").get_attribute("lang") == "bg"
        mixed = [response, response, dict(response, studyId="voice-" + "0" * 16)]
        files = [json.dumps(report).encode() for report in mixed] + [b"{"]
        page.set_input_files("#files", [
            {"name": f"test-{n}.json", "mimeType": "application/json", "buffer": data}
            for n, data in enumerate(files)
        ])
        expect(page.locator("#count")).to_have_text("1")
        check_layout(page)
        page.set_viewport_size({"width": 1280, "height": 800})
        check_layout(page)
        result = download_json(page, "#export")
        assert result["accepted"] == 1 and result["rejected"] == 3
        for reason in ("malformed", "otherStudy", "duplicates"):
            assert result["exclusions"][reason] == 1
        assert result["controls"]["tie"] == 1
        assert result["overall"]["votes"]["tie"] == 4
        assert result["overall"]["pValue"] is None
        assert response["session"] not in json.dumps(result)
        page.click("#clear")
        assert page.inner_text("#count") == "0"
        assert not errors, errors
        assert set(requests) <= {"file", "data", "blob"}, requests
        print("Offline bilingual listening, response export and panel analysis passed")
