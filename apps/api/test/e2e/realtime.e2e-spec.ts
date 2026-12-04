import type { AddressInfo } from 'node:net';
import {
  type ClientToServerEvents,
  type ServerToClientEvents,
  WS_NAMESPACE,
  type WsAck,
} from '@flaghub/shared';
import { io, type Socket } from 'socket.io-client';
import { SessionVersionService } from '../../src/auth/session-version.service';
import { TokenService } from '../../src/auth/token.service';
import { InstanceEventsService } from '../../src/instances/instance-events.service';
import { presenceKey } from '../../src/realtime/presence.service';
import { RealtimeGateway } from '../../src/realtime/realtime.gateway';
import { createTestApp, type TestApp } from '../helpers/app';
import { seedChallenge } from '../helpers/challenges';
import { actor, type Actor, teamActor } from '../helpers/users';

type Client = Socket<ServerToClientEvents, ClientToServerEvents>;
type Ev = keyof ServerToClientEvents;
type Payload<E extends Ev> = Parameters<ServerToClientEvents[E]>[0];

describe('Realtime / WebSocket (e2e)', () => {
  let t: TestApp;
  let url: string;
  const open: Client[] = [];

  beforeAll(async () => {
    t = await createTestApp();
    await t.app.listen(0, '127.0.0.1');
    url = `http://127.0.0.1:${(t.app.getHttpServer().address() as AddressInfo).port}${WS_NAMESPACE}`;
  });
  beforeEach(() => t.reset());
  afterEach(async () => {
    for (const s of open.splice(0)) s.disconnect();
    await new Promise((r) => setTimeout(r, 50));
  });
  afterAll(() => t.close());

  /** Connects and resolves once the server accepted the handshake. */
  function connect(token?: string): Promise<Client> {
    const s: Client = io(url, {
      transports: ['websocket'],
      auth: token ? { token } : {},
      reconnection: false,
      forceNew: true,
    });
    open.push(s);
    return new Promise((resolve, reject) => {
      s.once('connect', () => resolve(s));
      s.once('connect_error', (err) => reject(err));
    });
  }

  /** Records every payload of `event` from now on. */
  function record<E extends Ev>(s: Client, event: E): Payload<E>[] {
    const got: Payload<E>[] = [];
    (s.on as (e: string, fn: (p: Payload<E>) => void) => void)(event, (p) => got.push(p));
    return got;
  }

  function next<E extends Ev>(s: Client, event: E, timeoutMs = 3000): Promise<Payload<E>> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`no ${event} within ${timeoutMs} ms`)),
        timeoutMs,
      );
      (s.once as (e: string, fn: (p: Payload<E>) => void) => void)(event, (p) => {
        clearTimeout(timer);
        resolve(p);
      });
    });
  }

  /** Next payload of `event` satisfying `pred` (others are skipped). */
  function nextWhere<E extends Ev>(
    s: Client,
    event: E,
    pred: (p: Payload<E>) => boolean,
    timeoutMs = 3000,
  ): Promise<Payload<E>> {
    return new Promise((resolve, reject) => {
      const on = s.on.bind(s) as (e: string, fn: (p: Payload<E>) => void) => void;
      const off = s.off.bind(s) as (e: string, fn: (p: Payload<E>) => void) => void;
      const timer = setTimeout(
        () => (off(event, handler), reject(new Error(`no matching ${event}`))),
        timeoutMs,
      );
      const handler = (p: Payload<E>) => {
        if (!pred(p)) return;
        clearTimeout(timer);
        off(event, handler);
        resolve(p);
      };
      on(event, handler);
    });
  }

  const emitAck = (s: Client, event: keyof ClientToServerEvents) =>
    new Promise<WsAck>((resolve) =>
      (s.emit as (e: string, p: object, ack: (r: WsAck) => void) => void)(event, {}, resolve),
    );

  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  const submit = (a: Actor, challengeId: string, flag = 'FLAG{test}') =>
    t.http().post(`/api/v1/challenges/${challengeId}/submit`).set(a.auth).send({ flag });

  describe('handshake', () => {
    it('guests connect anonymously and may only use the scoreboard', async () => {
      await seedChallenge(t);
      const g = await connect();
      const board = next(g, 'scoreboard:update');
      expect(await emitAck(g, 'scoreboard:subscribe')).toEqual({ ok: true });
      expect(await board).toEqual({ top: [], frozen: false });
      expect(await emitAck(g, 'presence:ping')).toEqual({ ok: false, error: 'UNAUTHORIZED' });
      expect(await emitAck(g, 'scoreboard:unsubscribe')).toEqual({ ok: true });
    });

    it('refuses invalid, non-string and revoked tokens with "unauthorized"', async () => {
      await expect(connect('not-a-jwt')).rejects.toThrow('unauthorized');
      const s: Client = io(url, {
        transports: ['websocket'],
        auth: { token: 42 },
        reconnection: false,
        forceNew: true,
      });
      open.push(s);
      await expect(new Promise((_, reject) => s.once('connect_error', reject))).rejects.toThrow(
        'unauthorized',
      );

      const a = await actor(t, 'alice');
      await t.app.get(SessionVersionService).bump(a.user.id, 'security');
      await expect(connect(a.token)).rejects.toThrow('unauthorized');
    });

    it('disconnects a socket when its access token expires', async () => {
      const a = await actor(t, 'alice');
      const sv = (await t.app.get(SessionVersionService).get(a.user.id))!;
      const short = await t.app
        .get(TokenService)
        .signAccess({ sub: a.user.id, role: 'PLAYER', tid: null, sv }, 2);
      const s = await connect(short);
      const reason = await new Promise<string>((resolve) => s.once('disconnect', resolve));
      expect(reason).toBe('io server disconnect');
    });
  });

  describe('rooms and instance events', () => {
    it('instance status reaches only the owning team; admins get admin:instance', async () => {
      const alice = await teamActor(t, 'alice');
      const bob = await teamActor(t, 'bob');
      const root = await actor(t, 'root', { role: 'ADMIN' });
      const [sa, sb, sr] = await Promise.all([
        connect(alice.token),
        connect(bob.token),
        connect(root.token),
      ]);
      const bobGot = record(sb, 'instance:status');

      const status = {
        challengeId: 'c1',
        instanceId: 'i1',
        status: 'RUNNING' as const,
        host: 'localhost',
        port: 40001,
      };
      const got = next(sa, 'instance:status');
      const admin = next(sr, 'admin:instance');
      t.app.get(InstanceEventsService).emitStatus({ teamId: alice.teamId, ...status });
      expect(await got).toEqual(status);
      expect(await admin).toEqual({ ...status, teamId: alice.teamId });
      await sleep(200);
      expect(bobGot).toEqual([]);
    });
  });

  describe('solves', () => {
    it('a solve pushes team:solve, xp:gained, notification:new, solve:new and one debounced scoreboard:update', async () => {
      const alice = await teamActor(t, 'alice');
      const mate = await actor(t, 'mate');
      await t
        .http()
        .post('/api/v1/teams/join')
        .set(mate.auth)
        .send({ inviteCode: alice.inviteCode })
        .expect(200);
      const ch1 = await seedChallenge(t, { title: 'First' });
      const ch2 = await seedChallenge(t, { title: 'Second' });
      const [sa, sm, guest] = await Promise.all([
        connect(alice.token),
        connect(mate.token),
        connect(),
      ]);
      await emitAck(guest, 'scoreboard:subscribe');
      await sleep(100);
      const updates = record(guest, 'scoreboard:update');
      const solves = record(guest, 'solve:new');
      const teamSolve = next(sm, 'team:solve');
      const notif = next(sm, 'notification:new');
      const xp = next(sa, 'xp:gained');

      const r1 = await submit(alice, ch1.id).expect(200);
      expect(await teamSolve).toEqual({
        challengeId: ch1.id,
        username: 'alice',
        points: r1.body.points,
        flagName: 'flag',
      });
      expect(await notif).toMatchObject({
        type: 'SOLVE',
        readAt: null,
        payload: { challengeId: ch1.id },
      });
      const x = await xp;
      expect(x).toMatchObject({ reason: 'FIRST_BLOOD', levelUp: expect.any(Boolean) });
      expect(x.xp).toBe(x.amount);
      const r2 = await submit(alice, ch2.id).expect(200);

      await sleep(1600);
      expect(solves.map((s) => [s.challengeTitle, s.teamName, s.username, s.firstBlood])).toEqual([
        ['First', 'alice-team', 'alice', true],
        ['Second', 'alice-team', 'alice', true],
      ]);
      // Two solves within the window collapse into a single update carrying both.
      expect(updates).toHaveLength(1);
      expect(updates[0]!.top[0]).toMatchObject({
        rank: 1,
        team: { name: 'alice-team' },
        solves: 2,
        score: r1.body.points + r2.body.points,
      });
      expect(updates[0]!.frozen).toBe(false);
    });

    it('while the scoreboard is frozen, solve:new is suppressed and updates say frozen', async () => {
      await t.prisma.ctfConfig.create({
        data: {
          name: 'CTF',
          startsAt: new Date(Date.now() - 3600_000),
          freezeAt: new Date(Date.now() - 60_000),
        },
      });
      const alice = await teamActor(t, 'alice');
      const ch = await seedChallenge(t);
      const guest = await connect();
      const first = next(guest, 'scoreboard:update');
      await emitAck(guest, 'scoreboard:subscribe');
      expect((await first).frozen).toBe(true);
      const solves = record(guest, 'solve:new');
      const update = next(guest, 'scoreboard:update');
      await submit(alice, ch.id).expect(200);
      // The frozen board does not move: the team is listed without the new solve.
      const u = await update;
      expect(u.frozen).toBe(true);
      expect(u.top[0]).toMatchObject({ team: { name: 'alice-team' }, score: 0, solves: 0 });
      expect(solves).toEqual([]);
    });
  });

  describe('team membership', () => {
    it('joined / kicked / captain events, and room membership follows the team', async () => {
      const cap = await teamActor(t, 'cap');
      const bob = await actor(t, 'bob');
      const [sc, sbob] = await Promise.all([connect(cap.token), connect(bob.token)]);
      const joined = next(sc, 'team:member');
      await t
        .http()
        .post('/api/v1/teams/join')
        .set(bob.auth)
        .send({ inviteCode: cap.inviteCode })
        .expect(200);
      expect(await joined).toMatchObject({
        event: 'joined',
        user: { id: bob.user.id, username: 'bob', avatarUrl: null },
      });

      // bob's already-open socket now receives team events.
      const bobStatus = next(sbob, 'instance:status');
      t.app
        .get(InstanceEventsService)
        .emitStatus({ teamId: cap.teamId, challengeId: 'c', instanceId: 'i', status: 'STARTING' });
      await bobStatus;

      const captain = next(sbob, 'team:member');
      await t
        .http()
        .patch(`/api/v1/teams/${cap.teamId}/members/${bob.user.id}`)
        .set(cap.auth)
        .send({ role: 'CAPTAIN' })
        .expect(204);
      expect(await captain).toMatchObject({ event: 'captain', user: { id: bob.user.id } });

      const kicked = next(sc, 'team:member');
      await t
        .http()
        .delete(`/api/v1/teams/${cap.teamId}/members/${cap.user.id}`)
        .set(bob.auth)
        .expect(204);
      expect(await kicked).toMatchObject({ event: 'kicked', user: { id: cap.user.id } });
      // cap's socket left the team room.
      const capGot = record(sc, 'instance:status');
      t.app
        .get(InstanceEventsService)
        .emitStatus({ teamId: cap.teamId, challengeId: 'c', instanceId: 'i', status: 'RUNNING' });
      await sleep(200);
      expect(capGot).toEqual([]);
    });

    it('a departing captain hands over captaincy (left + captain events); creating a team joins its room', async () => {
      const cap = await teamActor(t, 'cap');
      const bob = await actor(t, 'bob');
      await t
        .http()
        .post('/api/v1/teams/join')
        .set(bob.auth)
        .send({ inviteCode: cap.inviteCode })
        .expect(200);
      const loner = await actor(t, 'loner');
      const [sbob, sl] = await Promise.all([connect(bob.token), connect(loner.token)]);

      const events = record(sbob, 'team:member');
      await t.prisma.teamMember.update({
        where: { userId: bob.user.id },
        data: { joinedAt: new Date(0) },
      });
      // Admin removes the captain: captaincy passes to bob.
      const root = await actor(t, 'root', { role: 'ADMIN' });
      await t.http().delete(`/api/v1/admin/users/${cap.user.id}`).set(root.auth).expect(204);
      await sleep(300);
      expect(events.map((e) => [e.event, e.user.username])).toEqual([
        ['kicked', 'cap'],
        ['captain', 'bob'],
      ]);

      const created = await t
        .http()
        .post('/api/v1/teams')
        .set(loner.auth)
        .send({ name: 'solo' })
        .expect(201);
      const got = next(sl, 'instance:status');
      t.app.get(InstanceEventsService).emitStatus({
        teamId: created.body.id,
        challengeId: 'c',
        instanceId: 'i',
        status: 'RUNNING',
      });
      await got;
    });
  });

  describe('presence', () => {
    it('teammates see each other come online and go offline; extra tabs keep a user online', async () => {
      const alice = await teamActor(t, 'alice');
      const bob = await actor(t, 'bob');
      await t
        .http()
        .post('/api/v1/teams/join')
        .set(bob.auth)
        .send({ inviteCode: alice.inviteCode })
        .expect(200);
      const sa = await connect(alice.token);
      const online = nextWhere(sa, 'team:presence', (p) => p.userId === bob.user.id && p.online);
      const sb1 = await connect(bob.token);
      expect(await online).toEqual({ userId: bob.user.id, online: true });
      expect(await t.redis.ttl(presenceKey(bob.user.id))).toBeGreaterThan(50);

      // Second tab: closing one keeps bob online.
      const sb2 = await connect(bob.token);
      const seen = record(sa, 'team:presence');
      sb1.disconnect();
      await sleep(300);
      expect(seen).toEqual([]);
      expect(await emitAck(sb2, 'presence:ping')).toEqual({ ok: true });

      const offline = next(sa, 'team:presence');
      sb2.disconnect();
      expect(await offline).toEqual({ userId: bob.user.id, online: false });
      expect(await t.redis.exists(presenceKey(bob.user.id))).toBe(0);
    });

    it('a fresh socket gets a snapshot of the team; lapsed heartbeats are swept as offline', async () => {
      const alice = await teamActor(t, 'alice');
      const bob = await actor(t, 'bob');
      await t
        .http()
        .post('/api/v1/teams/join')
        .set(bob.auth)
        .send({ inviteCode: alice.inviteCode })
        .expect(200);
      await connect(bob.token);
      await sleep(100);

      const s: Client = io(url, {
        transports: ['websocket'],
        auth: { token: alice.token },
        reconnection: false,
        forceNew: true,
      });
      open.push(s);
      const snapshot = record(s, 'team:presence');
      await new Promise<void>((r) => s.once('connect', () => r()));
      await sleep(200);
      expect(snapshot).toEqual(
        expect.arrayContaining([
          { userId: bob.user.id, online: true },
          { userId: alice.user.id, online: true },
        ]),
      );

      // bob's client froze (no heartbeat): his key expires and the sweep announces it once.
      await t.redis.del(presenceKey(bob.user.id));
      const offline = next(s, 'team:presence');
      const gateway = t.app.get(RealtimeGateway);
      await Promise.all([gateway.sweepPresence(), gateway.sweepPresence()]);
      expect(await offline).toEqual({ userId: bob.user.id, online: false });
    });

    it('client events are rate limited per socket', async () => {
      const a = await actor(t, 'alice');
      const s = await connect(a.token);
      const acks = [];
      for (let i = 0; i < 31; i++) acks.push(await emitAck(s, 'presence:ping'));
      expect(acks.slice(0, 30).every((r) => r.ok)).toBe(true);
      expect(acks[30]).toEqual({ ok: false, error: 'RATE_LIMITED' });
    });
  });

  describe('session revocation and admin alerts', () => {
    it('a ban sends session:revoked and disconnects the user within 2 s', async () => {
      const root = await actor(t, 'root', { role: 'ADMIN' });
      const victim = await actor(t, 'victim');
      const s = await connect(victim.token);
      const revoked = next(s, 'session:revoked');
      const gone = new Promise<number>((resolve) =>
        s.once('disconnect', () => resolve(Date.now())),
      );
      const startedAt = Date.now();
      await t
        .http()
        .patch(`/api/v1/admin/users/${victim.user.id}`)
        .set(root.auth)
        .send({ banned: { reason: 'cheating' } })
        .expect(200);
      expect(await revoked).toEqual({ reason: 'banned' });
      expect((await gone) - startedAt).toBeLessThan(2000);
      await expect(connect(victim.token)).rejects.toThrow('unauthorized');
    });

    it('a password change revokes with reason "password"', async () => {
      const a = await actor(t, 'alice');
      const s = await connect(a.token);
      const revoked = next(s, 'session:revoked');
      await t
        .http()
        .post('/api/v1/auth/password')
        .set(a.auth)
        .set('X-Requested-With', 'flaghub')
        .send({ currentPassword: 'Sup3rSecret!', newPassword: 'An0therSecret!' });
      expect(await revoked).toEqual({ reason: 'password' });
    });

    it('admins receive admin:flag-share when a team submits another team’s dynamic flag', async () => {
      const root = await actor(t, 'root', { role: 'ADMIN' });
      const alice = await teamActor(t, 'alice');
      const bob = await teamActor(t, 'bob');
      const ch = await seedChallenge(t, {
        flagType: 'DYNAMIC',
        instanceType: 'HTTP',
        imageName: 'flaghub/chal-x:latest',
        internalPort: 80,
      });
      await t.prisma.instance.create({
        data: {
          challengeId: ch.id,
          teamId: alice.teamId,
          startedById: alice.user.id,
          status: 'STOPPED',
          expiresAt: new Date(),
        },
      });
      const { FlagService } = await import('../../src/challenges/flag.service');
      const aliceFlag = t.app.get(FlagService).dynamicFlag(ch, 'flag', alice.teamId);
      const sr = await connect(root.token);
      const alert = next(sr, 'admin:flag-share');
      await submit(bob, ch.id, aliceFlag).expect(200);
      expect(await alert).toMatchObject({
        challenge: { id: ch.id },
        ownerTeam: { id: alice.teamId },
        submitterTeam: { id: bob.teamId },
        submitter: { username: 'bob' },
      });
    });
  });
});
