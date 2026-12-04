"""Login Bypass: a deliberately vulnerable Flask app (SQL injection in the login query)."""
import os
import secrets
import sqlite3

from flask import Flask, render_template_string, request

app = Flask(__name__)
FLAG = os.environ.get("FLAG", "FLAG{local_test_flag}")
ADMIN_PASSWORD = secrets.token_hex(24)  # unguessable: the only way in is the injection

PAGE = """<!doctype html>
<html><head><meta charset="utf-8"><title>Admin panel</title>
<style>body{font-family:system-ui;max-width:28rem;margin:4rem auto;padding:0 1rem}
input,button{display:block;width:100%;margin:.4rem 0;padding:.5rem}.err{color:#b91c1c}
code{background:#eee;padding:.1rem .3rem}</style></head><body>
<h1>Admin panel</h1>
{% if user %}
  <p>Welcome back, <b>{{ user }}</b>.</p>
  {% if user == 'admin' %}<p>Your flag: <code>{{ flag }}</code></p>
  {% else %}<p>Only <b>admin</b> can see the secret.</p>{% endif %}
{% else %}
  <form method="post" action="/login">
    <input name="username" placeholder="username" autocomplete="off">
    <input name="password" type="password" placeholder="password">
    <button>Log in</button>
  </form>
  {% if error %}<p class="err">{{ error }}</p>{% endif %}
{% endif %}
</body></html>"""


def db() -> sqlite3.Connection:
    # In-memory per request: works with a read-only root filesystem, nothing to corrupt.
    conn = sqlite3.connect(":memory:")
    conn.executescript(
        "CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT, password TEXT);"
        "INSERT INTO users (username, password) VALUES ('guest', 'guest');"
    )
    conn.execute("INSERT INTO users (username, password) VALUES ('admin', ?)", (ADMIN_PASSWORD,))
    return conn


@app.get("/")
def index():
    return render_template_string(PAGE, user=None, error=None)


@app.post("/login")
def login():
    username = request.form.get("username", "")
    password = request.form.get("password", "")
    # VULNERABLE ON PURPOSE: string concatenation instead of bound parameters.
    query = f"SELECT username FROM users WHERE username = '{username}' AND password = '{password}'"
    try:
        row = db().execute(query).fetchone()
    except sqlite3.Error as e:
        return render_template_string(PAGE, user=None, error=f"Database error: {e}"), 500
    if not row:
        return render_template_string(PAGE, user=None, error="Invalid credentials"), 401
    return render_template_string(PAGE, user=row[0], flag=FLAG, error=None)


@app.get("/healthz")
def healthz():
    return "ok"


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5000, threaded=True)
