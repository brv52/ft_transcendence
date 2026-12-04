# Load test

Roadmap P9.4: 100 visitors browse while 20 teams submit flags at the same time. Target: p95 under
500 ms, no 5xx, no duplicate solves.

## Run it

```bash
RATE_LIMIT_ENABLED=false ./flaghub restart   # one machine is one IP; real players have many
k6 run tests/load/flaghub.k6.js              # BASE_URL=https://host:8443 to target another host
./flaghub restart                            # rate limits back on
```

The script ([`tests/load/flaghub.k6.js`](../tests/load/flaghub.k6.js)) goes through the WAF like a
browser:

- **setup:** registers 20 players through the public API, each with their own team.
- **browse:** 100 visitors arrive over 10 s. Each opens a random page (home, scoreboard,
  leaderboard, teams), fetches exactly what that page fetches, then reads for 2–5 s. The SPA shell
  is loaded on the first visit only.
- **submit:** 20 players, one per team, submit wrong guesses every 1–3 s. Around the same moment
  every team sends the correct flag three times in parallel (a double click, two tabs).
- **teardown:** every team must be on the scoreboard with exactly one solve and the same score.

The run fails on p95 ≥ 500 ms (overall, and per scenario), on any 5xx, or on any failed check.

## Results (2026-12-04)

Stack and k6 on the same laptop (6 cores, WSL2), production images (`./flaghub up`).

| Metric              | Result                                            |
| ------------------- | ------------------------------------------------- |
| Requests            | 4 613 in 70 s (~59 req/s)                         |
| p95, all requests   | **55 ms**                                         |
| p95 browse / submit | 45 ms / 122 ms                                    |
| 5xx                 | **0**                                             |
| Duplicate solves    | **0** (20 teams × 3 parallel correct submissions) |

### Capacity

`STRESS=1` makes every visitor fetch every endpoint back to back, which is far more than real use.
The edge saturates at **~265 req/s** on this machine (p95 1.1 s, still no 5xx and no duplicate
solves). The limit is ModSecurity: CRS v4 at paranoia level 2 costs about 8 ms of CPU per request.
`/healthz`, which bypasses the WAF, costs about 0.4 ms. The WAF stays at full strength. To scale,
add CPU to the `waf` service.

## What the load test found (fixed)

| Problem                                                                                                                 | Fix                                                                                                                                                              |
| ----------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /scoreboard/graph` recomputed from every solve on each request (p95 0.9 s at 200 req/s)                            | cached in Redis with the scoreboard and invalidated on every scoring change. Misses are single-flight, and a value computed across an invalidation is not stored |
| `GET /leaderboard/users` ran one `COUNT` per distinct XP on the page (p95 3.4 s)                                        | ranks come from one grouped query. Pages are cached for 3 s, single-flight                                                                                       |
| 20 teams solving the same challenge at once: a few `500`s (Postgres serialization failures outlasting 4 linear retries) | exponential backoff with full jitter, 10 attempts. Regression test: 25 teams × 4 parallel submissions in `submit.e2e-spec.ts`                                    |
