# pwn-bof-basic — solution

`vuln()` reads up to 256 bytes into a 64-byte stack buffer, and there is no stack canary
(`-fno-stack-protector`). The program even leaks the address of `win()` at startup, so PIE does
not matter.

The buffer is `name[64]`, but at `-O0` the compiler reserves extra stack for `vuln()` (the
`say()` call and alignment), so the saved return address sits **88** bytes past the start of
`name`, not the naive 64 + 8 = 72. Send 88 bytes of padding followed by the leaked address in
little-endian:

```sh
./solution/solve.py <host> <port> 88
# Access granted: FLAG{...}
```

Running `solve.py` without an offset brute-forces 64..120 in steps of 8 and finds 88 on its own,
which is the realistic way a player pins down the exact distance.

`win()` uses only `write(2)`, so jumping into it with a misaligned stack (no extra `ret`
gadget) still works.
