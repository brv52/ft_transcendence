import type { Role } from '@prisma/client';
import { PasswordService } from '../../src/auth/password.service';
import type { TestApp } from './app';
import { refreshCookieFrom } from './app';

export const PASSWORD = 'Sup3rSecret!';
const passwords = new PasswordService();
let cachedHash: Promise<string> | null = null;

/** Inserts a user directly (fast path; hashing PASSWORD once per run). */
export async function seedUser(
  t: TestApp,
  username: string,
  opts: { role?: Role; bannedAt?: Date } = {},
) {
  cachedHash ??= passwords.hash(PASSWORD);
  return t.prisma.user.create({
    data: {
      email: `${username.toLowerCase()}@test.io`,
      username,
      passwordHash: await cachedHash,
      role: opts.role ?? 'PLAYER',
      bannedAt: opts.bannedAt,
      acceptedTermsAt: new Date(),
    },
  });
}

/** Logs in through the API and returns the access token and refresh cookie. */
export async function login(t: TestApp, loginName: string, password = PASSWORD) {
  const res = await t.http().post('/api/v1/auth/login').send({ login: loginName, password });
  if (res.status !== 200)
    throw new Error(`login failed: ${res.status} ${JSON.stringify(res.body)}`);
  return {
    accessToken: res.body.accessToken as string,
    refresh: refreshCookieFrom(res)!,
    body: res.body,
  };
}

/** Seeds a user and logs in; returns the row, its token and ready-to-use auth headers. */
export async function actor(t: TestApp, username: string, opts: { role?: Role } = {}) {
  const user = await seedUser(t, username, opts);
  const { accessToken } = await login(t, username);
  return { user, token: accessToken, auth: { Authorization: `Bearer ${accessToken}` } };
}
export type Actor = Awaited<ReturnType<typeof actor>>;

/** Seeds a captain with a team; returns the actor plus team id. */
export async function teamActor(t: TestApp, username: string, teamName = `${username}-team`) {
  const a = await actor(t, username);
  const res = await t.http().post('/api/v1/teams').set(a.auth).send({ name: teamName });
  if (res.status !== 201) throw new Error(`team creation failed: ${res.status}`);
  return { ...a, teamId: res.body.id as string, inviteCode: res.body.inviteCode as string };
}
