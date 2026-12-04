# web-sqli-login — solution

The login query is built by string concatenation:

```sql
SELECT username FROM users WHERE username = '<username>' AND password = '<password>'
```

Log in with username `admin' --`. The `--` comments out the password check, so the query
returns the admin row. The page then shows the team's flag:

```sh
./solution/solve.sh http://<host>:<port>
```

`' OR '1'='1` in both fields also logs in, but as the first row (`guest`), so it shows no flag.
That is intentional: players have to target `admin`.

The admin password is random per container, and the database is in memory per request,
so players cannot break the instance for themselves.
