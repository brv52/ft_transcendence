#!/usr/bin/env python3
"""Deterministically generates files/capture.pcap (classic libpcap, Ethernet, IPv4).

Not imported: only paths listed in challenge.yml are. Re-run after editing: python3 src/gen_pcap.py
"""
import base64
import struct
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "files" / "capture.pcap"
FLAG = "FLAG{b4s1c_4uth_1s_jus7_b4s3_64}"

CLIENT_MAC, SERVER_MAC, DNS_MAC = bytes.fromhex("020000000001"), bytes.fromhex("020000000002"), bytes.fromhex("020000000003")
CLIENT, SERVER, DNS = "10.13.37.21", "10.13.37.80", "10.13.37.53"
T0 = 1767225600  # fixed timestamp => byte-identical output

packets: list[tuple[float, bytes]] = []
clock = [0.0]


def ip(a: str) -> bytes:
    return bytes(int(x) for x in a.split("."))


def csum(data: bytes) -> int:
    if len(data) % 2:
        data += b"\0"
    s = sum(struct.unpack(f"!{len(data) // 2}H", data))
    while s >> 16:
        s = (s & 0xFFFF) + (s >> 16)
    return ~s & 0xFFFF


def ipv4(src: str, dst: str, proto: int, payload: bytes, ident: int) -> bytes:
    hdr = struct.pack("!BBHHHBBH4s4s", 0x45, 0, 20 + len(payload), ident & 0xFFFF, 0x4000, 64, proto, 0, ip(src), ip(dst))
    return hdr[:10] + struct.pack("!H", csum(hdr)) + hdr[12:] + payload


def emit(src_mac: bytes, dst_mac: bytes, frame_ip: bytes, dt: float = 0.004) -> None:
    clock[0] += dt
    packets.append((clock[0], dst_mac + src_mac + b"\x08\x00" + frame_ip))


def udp(src, dst, sport, dport, payload, smac, dmac, ident):
    seg = struct.pack("!HHHH", sport, dport, 8 + len(payload), 0) + payload
    pseudo = ip(src) + ip(dst) + struct.pack("!BBH", 0, 17, len(seg))
    seg = seg[:6] + struct.pack("!H", csum(pseudo + seg) or 0xFFFF) + seg[8:]
    emit(smac, dmac, ipv4(src, dst, 17, seg, ident))


class Tcp:
    """Minimal TCP conversation: handshake, request/response, FIN."""

    def __init__(self, sport: int, ident: int):
        self.sport, self.ident = sport, ident
        self.cseq, self.sseq = 1000 + sport * 7, 50000 + sport * 13

    def seg(self, from_client: bool, flags: int, payload: bytes = b"") -> None:
        src, dst = (CLIENT, SERVER) if from_client else (SERVER, CLIENT)
        sport, dport = (self.sport, 80) if from_client else (80, self.sport)
        seq, ack = (self.cseq, self.sseq) if from_client else (self.sseq, self.cseq)
        hdr = struct.pack("!HHIIBBHHH", sport, dport, seq, ack if flags & 0x10 else 0, 5 << 4, flags, 64240, 0, 0)
        pseudo = ip(src) + ip(dst) + struct.pack("!BBH", 0, 6, len(hdr) + len(payload))
        hdr = hdr[:16] + struct.pack("!H", csum(pseudo + hdr + payload)) + hdr[18:]
        self.ident += 1
        smac, dmac = (CLIENT_MAC, SERVER_MAC) if from_client else (SERVER_MAC, CLIENT_MAC)
        emit(smac, dmac, ipv4(src, dst, 6, hdr + payload, self.ident))
        step = len(payload) + (1 if flags & 0x03 else 0)  # SYN/FIN consume one sequence number
        if from_client:
            self.cseq += step
        else:
            self.sseq += step

    def exchange(self, request: bytes, response: bytes) -> None:
        self.seg(True, 0x02)
        self.seg(False, 0x12)
        self.seg(True, 0x10)
        self.seg(True, 0x18, request)
        self.seg(False, 0x10)
        self.seg(False, 0x18, response)
        self.seg(True, 0x10)
        self.seg(True, 0x11)
        self.seg(False, 0x11)
        self.seg(True, 0x10)


def http_get(path: str, auth: str | None = None) -> bytes:
    lines = [f"GET {path} HTTP/1.1", "Host: intranet.corp", "User-Agent: curl/8.5.0", "Accept: */*"]
    if auth:
        lines.append("Authorization: Basic " + base64.b64encode(auth.encode()).decode())
    return ("\r\n".join(lines) + "\r\n\r\n").encode()


def http_resp(status: str, body: str, extra: str = "") -> bytes:
    head = f"HTTP/1.1 {status}\r\nServer: nginx\r\nContent-Type: text/html\r\nContent-Length: {len(body)}\r\n{extra}\r\n"
    return (head + body).encode()


UNAUTH = http_resp("401 Unauthorized", "<h1>401 Authorization Required</h1>", 'WWW-Authenticate: Basic realm="Ops Dashboard"\r\n')

# DNS lookup for intranet.corp
qname = b"".join(bytes([len(p)]) + p for p in b"intranet.corp".split(b".")) + b"\0"
query = struct.pack("!HHHHHH", 0x1337, 0x0100, 1, 0, 0, 0) + qname + struct.pack("!HH", 1, 1)
answer = struct.pack("!HHHHHH", 0x1337, 0x8180, 1, 1, 0, 0) + qname + struct.pack("!HH", 1, 1)
answer += struct.pack("!HHHIH", 0xC00C, 1, 1, 300, 4) + ip(SERVER)
udp(CLIENT, DNS, 53001, 53, query, CLIENT_MAC, DNS_MAC, 100)
udp(DNS, CLIENT, 53, 53001, answer, DNS_MAC, CLIENT_MAC, 200)

Tcp(41001, 300).exchange(http_get("/"), http_resp("200 OK", "<h1>Corp intranet</h1><a href='/ops'>Ops</a>"))
Tcp(41002, 400).exchange(http_get("/ops"), UNAUTH)
Tcp(41003, 500).exchange(http_get("/ops", "j.doe:Summer2024!"), UNAUTH)
Tcp(41004, 600).exchange(http_get("/ops", "ops:" + FLAG), http_resp("200 OK", "<h1>Ops Dashboard</h1><p>All systems nominal.</p>"))
Tcp(41005, 700).exchange(http_get("/favicon.ico"), http_resp("404 Not Found", "<h1>404</h1>"))

with OUT.open("wb") as f:
    f.write(struct.pack("<IHHiIII", 0xA1B2C3D4, 2, 4, 0, 0, 65535, 1))
    for t, frame in packets:
        sec = T0 + int(t)
        usec = int(round((t - int(t)) * 1e6))
        f.write(struct.pack("<IIII", sec, usec, len(frame), len(frame)) + frame)
print(f"wrote {OUT} ({len(packets)} packets)")
