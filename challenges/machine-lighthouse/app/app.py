"""Lighthouse maintenance panel.

Intentionally vulnerable CTF target: the diagnostics page passes user input to a shell
(OS command injection). This is the challenge's designed foothold, not a bug to fix.
"""
import html
import subprocess

from flask import Flask, request

app = Flask(__name__)

PAGE = """<!doctype html><html><head><meta charset="utf-8"><title>Lighthouse panel</title>
<style>body{{font-family:sans-serif;max-width:46rem;margin:2rem auto;background:#0b1320;color:#e6edf3}}
input,button{{padding:.4rem}}pre{{background:#111a2b;padding:1rem;white-space:pre-wrap}}a{{color:#7cc4ff}}</style>
</head><body><h1>Lighthouse panel</h1>
<p><a href="/">Status</a> &middot; <a href="/diagnostics">Network diagnostics</a></p>{body}</body></html>"""


@app.get("/")
def index():
    return PAGE.format(body="<p>Lamp: <b>ON</b> &middot; Rotation: 4 rpm &middot; Keeper on duty.</p>")


@app.route("/diagnostics", methods=["GET", "POST"])
def diagnostics():
    host = request.values.get("host", "")
    out = ""
    if host:
        # VULNERABLE BY DESIGN: user input reaches a shell command (the intended foothold).
        try:
            res = subprocess.run(
                f"ping -c 1 -W 1 {host}", shell=True, capture_output=True, text=True, timeout=8
            )
            out = res.stdout + res.stderr
        except subprocess.TimeoutExpired:
            out = "timeout"
    form = (
        '<form method="post"><input name="host" placeholder="beacon.local" '
        f'value="{html.escape(host)}"> <button>Ping</button></form>'
    )
    return PAGE.format(body=form + (f"<pre>{html.escape(out)}</pre>" if out else ""))


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=80)
