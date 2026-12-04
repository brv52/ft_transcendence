#!/usr/bin/env python3
"""Brute-forces the single-byte XOR key; usage: solve.py ciphertext.txt"""
import re
import sys

data = bytes.fromhex(open(sys.argv[1]).read().strip())
for key in range(256):
    plain = bytes(b ^ key for b in data)
    m = re.search(rb"FLAG\{[^}]+\}", plain)
    if m:
        print(m.group().decode())
        sys.exit(0)
sys.exit("flag not found")
