#!/usr/bin/env python3
"""Extracts HTTP Basic credentials from a classic pcap without dependencies; usage: solve.py capture.pcap"""
import base64
import re
import sys

raw = open(sys.argv[1], "rb").read()
creds = [base64.b64decode(m).decode() for m in re.findall(rb"Authorization: Basic ([A-Za-z0-9+/=]+)", raw)]
for c in creds:
    print("credentials:", c, file=sys.stderr)
flags = [c.split(":", 1)[1] for c in creds if c.split(":", 1)[1].startswith("FLAG{")]
if not flags:
    sys.exit("flag not found")
print(flags[0])
