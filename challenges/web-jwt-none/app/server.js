'use strict';
// JWT None: a deliberately vulnerable server. Its verifier trusts the token's own `alg` header.
const crypto = require('node:crypto');
const http = require('node:http');

const FLAG = process.env.FLAG || 'FLAG{local_test_flag}';
const SECRET = crypto.randomBytes(32); // unguessable: forging an HS256 signature is not the way
const PORT = 3000;

const b64url = (buf) => Buffer.from(buf).toString('base64url');
const sign = (data) => b64url(crypto.createHmac('sha256', SECRET).update(data).digest());

function issue(payload) {
  const head = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64url(JSON.stringify(payload));
  return `${head}.${body}.${sign(`${head}.${body}`)}`;
}

// VULNERABLE ON PURPOSE: honours alg "none" and then skips the signature check.
function verify(token) {
  const [head, body, sig = ''] = String(token).split('.');
  if (!head || !body) return null;
  try {
    const header = JSON.parse(Buffer.from(head, 'base64url').toString());
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString());
    if (String(header.alg).toLowerCase() === 'none') return payload;
    if (header.alg !== 'HS256') return null;
    const expected = Buffer.from(sign(`${head}.${body}`));
    const given = Buffer.from(sig);
    return expected.length === given.length && crypto.timingSafeEqual(expected, given)
      ? payload
      : null;
  } catch {
    return null;
  }
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const page = (body) => `<!doctype html><html><head><meta charset="utf-8"><title>Vault</title>
<style>body{font-family:system-ui;max-width:34rem;margin:4rem auto;padding:0 1rem}code{background:#eee;padding:.1rem .3rem;word-break:break-all}</style>
</head><body><h1>Secret vault</h1>${body}</body></html>`;

function token(req) {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) return auth.slice(7);
  const m = /(?:^|;\s*)session=([^;]+)/.exec(req.headers.cookie || '');
  return m ? m[1] : null;
}

const server = http.createServer((req, res) => {
  const send = (status, html, headers = {}) => {
    res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', ...headers });
    res.end(page(html));
  };
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/healthz') return res.end('ok');
  if (url.pathname === '/login' && req.method === 'POST') {
    const t = issue({ user: 'guest', role: 'user', iat: Math.floor(Date.now() / 1000) });
    return send(303, '', {
      Location: '/vault',
      'Set-Cookie': `session=${t}; HttpOnly; Path=/; SameSite=Lax`,
    });
  }
  if (url.pathname === '/vault') {
    const claims = token(req) && verify(token(req));
    if (!claims) return send(401, '<p>Not logged in. <a href="/">Back</a></p>');
    if (claims.role !== 'admin') {
      return send(
        403,
        `<p>Hello <b>${esc(claims.user)}</b> (role <code>${esc(claims.role)}</code>).</p>
<p>The vault only opens for <code>role: admin</code>.</p><p>Your session token:</p><code>${esc(token(req))}</code>`,
      );
    }
    return send(200, `<p>Welcome, administrator.</p><p>Flag: <code>${esc(FLAG)}</code></p>`);
  }
  if (url.pathname === '/') {
    return send(
      200,
      '<p>Guests welcome.</p><form method="post" action="/login"><button>Log in as guest</button></form>',
    );
  }
  return send(404, '<p>Not found</p>');
});

server.listen(PORT, '0.0.0.0', () => console.log(`listening on ${PORT}`));
process.on('SIGTERM', () => server.close(() => process.exit(0)));
