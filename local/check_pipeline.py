"""Exercise the optional offline pipeline through the loopback HTTP endpoint."""

import argparse
import json
from base64 import b64decode
from http.client import HTTPConnection
from pathlib import Path
from threading import Thread
import subprocess
import io
import wave

import server


def check(clip):
    with server.ThreadingHTTPServer(("127.0.0.1", 0), server.Handler) as app:
        worker = Thread(target=app.serve_forever, daemon=True)
        worker.start()
        host = f"127.0.0.1:{app.server_port}"
        client = HTTPConnection(host, timeout=120)
        try:
            client.request(
                "POST",
                "/api/reflect",
                clip.read_bytes(),
                {"Content-Type": "audio/wav", "Origin": "http://" + host},
            )
            r = client.getresponse()
            result = json.loads(r.read())
            if r.status != 200:
                raise RuntimeError(result["error"])
        finally:
            client.close()
            app.shutdown()
    assert result["english"] and result["bulgarian"]
    assert len(set(result["clips"])) == 3
    for b64 in result["clips"]:
        with wave.open(io.BytesIO(b64decode(b64, validate=True)), "rb") as audio:
            assert audio.getparams()[:3] == (1, 2, 22050)
            assert audio.getnframes() > 512
    print(result["english"], result["bulgarian"])
    # The test accepts synthetic fixture audio only. Pipe the result directly to
    # Node so the speech server never has to write user data to a file.
    subprocess.run(
        ["node", "tests/free.mjs", str(clip.resolve())],
        input=json.dumps(result).encode(),
        cwd=server.DIST.parent,
        check=True,
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "fixture", type=Path, nargs="?", default=server.DIST / "audio" / "2.wav"
    )
    check(parser.parse_args().fixture)
