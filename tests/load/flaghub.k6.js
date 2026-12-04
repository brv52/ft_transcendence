// Load test (roadmap P9.4): 100 virtual users browse while 20 teams submit flags concurrently.
// Visitors open a random page (the API calls that page makes) and read it for 2-5 s.
//
//   RATE_LIMIT_ENABLED=false ./flaghub restart     # one machine = one IP; real players have many
//   k6 run tests/load/flaghub.k6.js                 # BASE_URL=https://host:8443 to override
//   ./flaghub restart                               # limits back on
//
// Pass criteria: p95 < 500 ms, no 5xx, and every team holds exactly one solve of the target
// (20 teams solve it around the same moment, each sending the flag 3x in parallel). The extreme
// race (25 teams x 4 parallel) is covered deterministically by apps/api/test/e2e/submit.e2e-spec.ts.
import http from 'k6/http';
import { check, fail, sleep } from 'k6';
import { Counter } from 'k6/metrics';
import exec from 'k6/execution';

const BASE = (__ENV.BASE_URL || 'https://localhost:8443').replace(/\/$/, '');
const API = `${BASE}/api/v1`;
const TEAMS = Number(__ENV.TEAMS || 20);
const TARGET = __ENV.TARGET_SLUG || 'misc-sanity';
const FLAG = __ENV.TARGET_FLAG || 'FLAG{w3lc0me_t0_fl4ghub}';
const PASSWORD = 'Load-Test-Passw0rd!';
const CSRF = { 'X-Requested-With': 'flaghub' };
const JSON_HEADERS = { 'Content-Type': 'application/json', ...CSRF };

const serverErrors = new Counter('server_errors');

export const options = {
  insecureSkipTLSVerify: true,
  setupTimeout: '120s',
  scenarios: {
    browse: {
      // Visitors arrive over 10 s (not all in the same millisecond), then 100 stay browsing.
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '10s', target: 100 },
        { duration: __ENV.DURATION || '60s', target: 100 },
      ],
      exec: 'browse',
    },
    submit: {
      executor: 'constant-vus',
      vus: TEAMS,
      startTime: '10s',
      duration: __ENV.DURATION || '60s',
      exec: 'submit',
    },
  },
  thresholds: {
    http_req_duration: ['p(95)<500'],
    'http_req_duration{scenario:browse}': ['p(95)<500'],
    'http_req_duration{scenario:submit}': ['p(95)<500'],
    server_errors: ['count==0'],
    checks: ['rate>0.99'],
  },
};

function track(res) {
  if (res.status >= 500) serverErrors.add(1, { url: res.request.url });
  return res;
}

function auth(token) {
  return { headers: { Authorization: `Bearer ${token}`, ...JSON_HEADERS } };
}

// One player + team per submitting VU, created through the public API.
export function setup() {
  const run = Date.now().toString(36);
  const teams = [];
  for (let i = 0; i < TEAMS; i++) {
    const username = `load${run}${i}`;
    const reg = http.post(
      `${API}/auth/register`,
      JSON.stringify({
        email: `${username}@load.test`,
        username,
        password: PASSWORD,
        acceptTerms: true,
      }),
      { headers: JSON_HEADERS },
    );
    if (reg.status !== 201) fail(`register ${username}: ${reg.status} ${reg.body}`);
    const login = http.post(
      `${API}/auth/login`,
      JSON.stringify({ login: username, password: PASSWORD }),
      {
        headers: JSON_HEADERS,
      },
    );
    if (login.status !== 200) fail(`login ${username}: ${login.status} ${login.body}`);
    const token = login.json('accessToken');
    const team = http.post(
      `${API}/teams`,
      JSON.stringify({ name: `Load ${run} ${i}` }),
      auth(token),
    );
    if (team.status !== 201) fail(`team ${username}: ${team.status} ${team.body}`);
    teams.push({ token, teamId: team.json('id'), name: team.json('name') });
  }
  const list = http.get(`${API}/challenges`, auth(teams[0].token));
  const items = list.json();
  const target = (Array.isArray(items) ? items : items.items || []).find((c) => c.slug === TARGET);
  if (!target) fail(`challenge ${TARGET} not found`);
  return { teams, challengeId: target.id };
}

// What each page of the SPA fetches when a visitor opens it (the shell itself is cached by the
// browser after the first visit).
const PAGES = {
  home: ['/ctf', '/scoreboard', '/announcements'],
  scoreboard: ['/ctf', '/scoreboard', '/scoreboard/graph?top=10'],
  leaderboard: ['/leaderboard/users?page=1&pageSize=25'],
  teams: ['/teams?page=1&pageSize=25'],
};
const PAGE_NAMES = Object.keys(PAGES);
// STRESS=1: every VU fetches every endpoint back to back (capacity test, not a user model).
const STRESS = __ENV.STRESS === '1';

export function browse() {
  if (exec.vu.iterationInScenario === 0 || STRESS) track(http.get(`${BASE}/`));
  const paths = STRESS
    ? [...new Set(Object.values(PAGES).flat())]
    : PAGES[PAGE_NAMES[Math.floor(Math.random() * PAGE_NAMES.length)]];
  const res = http.batch(paths.map((p) => ['GET', `${API}${p}`]));
  for (const r of res) {
    track(r);
    check(r, { 'browse 2xx': (x) => x.status >= 200 && x.status < 300 });
  }
  // Reading time between two pages.
  sleep(STRESS ? Math.random() * 2 + 0.5 : Math.random() * 3 + 2);
}

let myTeam = null;

export function submit(data) {
  // Each VU adopts one team on its first iteration (the 20 first iterations get distinct
  // scenario-wide indexes) and keeps it: VU ids alone are not tied to a scenario.
  if (myTeam === null) myTeam = exec.scenario.iterationInTest % data.teams.length;
  const me = data.teams[myTeam];
  const url = `${API}/challenges/${data.challengeId}/submit`;
  const it = exec.vu.iterationInScenario;
  if (it !== 4) {
    // A wrong guess (a team keeps trying other ideas before and after solving).
    const r = track(http.post(url, JSON.stringify({ flag: `FLAG{guess_${it}}` }), auth(me.token)));
    check(r, {
      'wrong flag → 200 correct:false': (x) => x.status === 200 && x.json('correct') === false,
    });
  } else {
    // The right flag, sent three times at once (double click, two teammates, two tabs).
    const race = http.batch(
      Array.from({ length: 3 }, () => [
        'POST',
        url,
        JSON.stringify({ flag: FLAG }),
        auth(me.token),
      ]),
    );
    let counted = 0;
    for (const r of race) {
      track(r);
      check(r, { 'correct flag → 200': (x) => x.status === 200 && x.json('correct') === true });
      if (r.status === 200 && r.json('alreadySolved') === false) counted += 1;
    }
    check(counted, { 'exactly one submission counted as the solve': (n) => n === 1 });
  }
  sleep(Math.random() * 2 + 1);
}

export function teardown(data) {
  const board = http.get(`${API}/scoreboard`).json();
  const rows = Array.isArray(board) ? board : [];
  const mine = new Set(data.teams.map((t) => t.teamId));
  const ours = rows.filter((r) => mine.has(r.team.id));
  check(ours, {
    'every load team is on the scoreboard': (o) => o.length === data.teams.length,
    'no duplicate solves (1 solve per team)': (o) => o.every((r) => r.solves === 1),
    'no double points (same score for all)': (o) => new Set(o.map((r) => r.score)).size <= 1,
  });
}
