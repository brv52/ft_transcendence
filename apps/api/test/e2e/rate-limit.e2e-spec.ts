import { createTestApp, CSRF, type TestApp } from '../helpers/app';
import { seedChallenge } from '../helpers/challenges';
import { actor, login, PASSWORD, seedUser, teamActor } from '../helpers/users';

describe('Rate limiting (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp({ RATE_LIMIT_ENABLED: 'true' });
  });
  beforeEach(() => t.reset());
  afterAll(() => t.close());

  it('limits credential endpoints to 10/min per IP with RATE_LIMITED + Retry-After', async () => {
    await seedUser(t, 'alice');
    for (let i = 0; i < 10; i++) {
      const r = await t.http().post('/api/v1/auth/register').send({});
      expect(r.status).toBe(400);
    }
    const res = await t
      .http()
      .post('/api/v1/auth/login')
      .send({ login: 'alice', password: PASSWORD })
      .expect(429);
    expect(res.body).toMatchObject({ code: 'RATE_LIMITED', details: { limit: 'auth' } });
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    expect(res.headers['x-ratelimit-limit']).toBe('10');
  });

  it('does not count /auth/me against the credential limit', async () => {
    for (let i = 0; i < 15; i++) await t.http().get('/api/v1/auth/me').expect(401);
  });

  it('applies the global 300/min per-IP limit', async () => {
    let last = 0;
    for (let i = 0; i < 301; i++) last = (await t.http().get('/api/v1/auth/me')).status;
    expect(last).toBe(429);
  });

  it('never limits health probes', async () => {
    for (let i = 0; i < 320; i++) await t.http().get('/api/v1/health');
    await t.http().get('/api/v1/health').expect(200);
  });

  it('limits flag submissions to 10/min per team and challenge, shared by teammates', async () => {
    const cap = await teamActor(t, 'cap');
    const mate = await actor(t, 'mate');
    await t
      .http()
      .post('/api/v1/teams/join')
      .set(mate.auth)
      .send({ inviteCode: cap.inviteCode })
      .expect(200);
    const [a, b] = [await seedChallenge(t), await seedChallenge(t)];
    const submit = (auth: Record<string, string>, id: string) =>
      t.http().post(`/api/v1/challenges/${id}/submit`).set(auth).send({ flag: 'FLAG{no}' });
    for (let i = 0; i < 10; i++) await submit(i % 2 ? cap.auth : mate.auth, a.id).expect(200);
    const res = await submit(cap.auth, a.id).expect(429);
    expect(res.body).toMatchObject({ code: 'RATE_LIMITED', details: { limit: 'submit' } });
    await submit(mate.auth, a.id).expect(429);
    // Other challenges and other teams keep their own budget.
    await submit(cap.auth, b.id).expect(200);
    const other = await teamActor(t, 'other');
    await submit(other.auth, a.id).expect(200);
    expect(await t.prisma.submission.count()).toBe(12);
  });

  it('cookieless refreshes (guests) do not spend the per-IP refresh budget', async () => {
    await seedUser(t, 'erin');
    for (let i = 0; i < 35; i++) await t.http().post('/api/v1/auth/refresh').set(CSRF).expect(204);
    const { refresh } = await login(t, 'erin');
    await t
      .http()
      .post('/api/v1/auth/refresh')
      .set(CSRF)
      .set('Cookie', `fh_rt=${refresh}`)
      .expect(200);
  });
});
