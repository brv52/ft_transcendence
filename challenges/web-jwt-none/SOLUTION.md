# web-jwt-none — solution

1. Log in as a guest. The `session` cookie is a JWT with header `{"alg":"HS256","typ":"JWT"}`
   and payload `{"user":"guest","role":"user",…}`.
2. The verifier reads the algorithm from the token itself and accepts `alg: none`, which means
   no signature at all. That is the classic CVE-2015-9235 pattern.
3. Forge a token: base64url(`{"alg":"none","typ":"JWT"}`) + `.` + base64url(`{"user":"guest","role":"admin"}`) + `.`
   (the signature part is empty).
4. Send it as `Authorization: Bearer <token>` (or as the `session` cookie) to `/vault`:

```sh
./solution/solve.sh http://<host>:<port>
```

Fix: pin the expected algorithm on the server (`jwt.verify(t, key, { algorithms: ['HS256'] })`).
