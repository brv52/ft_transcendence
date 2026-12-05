"""Corp portal.

Intentionally vulnerable CTF target (designed foothold host for the lab):
  - /download?file=  path traversal / LFI
  - /status?url=     SSRF to internal hosts
  - /dev/render?tpl= Jinja2 SSTI -> RCE as www-data
These weaknesses are the challenge, not defects to fix.
"""
import os
import urllib.request

from flask import Flask, Response, request
from jinja2 import Template

app = Flask(__name__)
APP_ROOT = "/app"

PAGE = """<!doctype html><html><head><meta charset="utf-8"><title>Corp portal</title>
<style>body{{font-family:sans-serif;max-width:48rem;margin:2rem auto;background:#0b1320;color:#e6edf3}}
a{{color:#7cc4ff}}pre{{background:#111a2b;padding:1rem;white-space:pre-wrap;overflow:auto}}</style>
</head><body><h1>Corp portal</h1>
<p>Internal tools: <a href="/download?file=README.txt">documents</a> &middot;
<a href="/status?url=http://web/">status checker</a></p>{body}</body></html>"""


@app.get("/")
def index():
    return PAGE.format(body="<p>Welcome to the Corp employee portal.</p>")


@app.get("/download")
def download():
    # VULNERABLE BY DESIGN: no path sanitisation (LFI / traversal).
    name = request.args.get("file", "")
    path = os.path.join(APP_ROOT, name)
    try:
        with open(path, "rb") as fh:
            return Response(fh.read(), mimetype="text/plain")
    except OSError as e:
        return Response(f"error: {e}", mimetype="text/plain", status=404)


@app.get("/status")
def status():
    # VULNERABLE BY DESIGN: server-side request forgery (reaches internal hosts).
    url = request.args.get("url", "")
    if not url:
        return PAGE.format(body="<p>Pass ?url= to probe a service.</p>")
    try:
        with urllib.request.urlopen(url, timeout=5) as r:  # noqa: S310
            body = r.read(65536).decode(errors="replace")
        return Response(body, mimetype="text/plain")
    except Exception as e:  # noqa: BLE001
        return Response(f"error: {e}", mimetype="text/plain", status=502)


@app.get("/dev/render")
def render():
    # VULNERABLE BY DESIGN: user-controlled Jinja2 template (SSTI -> RCE).
    tpl = request.args.get("tpl", "")
    if not tpl:
        return PAGE.format(body="<p>Internal preview tool. Pass ?tpl= to render a template.</p>")
    try:
        return Response(Template(tpl).render(), mimetype="text/plain")
    except Exception as e:  # noqa: BLE001
        return Response(f"error: {e}", mimetype="text/plain", status=500)


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=80)
