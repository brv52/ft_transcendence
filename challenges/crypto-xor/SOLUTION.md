# crypto-xor — solution

The ciphertext is XORed with a single byte, so there are only 256 possible keys.
Try them all and keep the plaintext that contains `FLAG{`
(the key is `0x5a`):

```sh
python3 solution/solve.py files/ciphertext.txt
# FLAG{x0r_w1th_0n3_byt3_1s_n0t_3ncrypt10n}
```

CyberChef works too: _From Hex_ → _XOR Brute Force_ with crib `FLAG{`.
