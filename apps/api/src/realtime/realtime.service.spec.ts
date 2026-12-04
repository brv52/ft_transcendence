import { WS_ROOMS } from '@flaghub/shared';
import { wsUser } from '../auth/user.mapper';
import { RealtimeService, type WsNamespace } from './realtime.service';

/** Records every operation the service performs on the Socket.IO namespace. */
function fakeNamespace() {
  const calls: { op: string; room?: string | string[]; args?: unknown[] }[] = [];
  const target = (room?: string | string[]) => ({
    emit: (...args: unknown[]) => (calls.push({ op: 'emit', room, args }), true),
    socketsJoin: async (r: string) => void calls.push({ op: 'join', room, args: [r] }),
    socketsLeave: async (r: string) => void calls.push({ op: 'leave', room, args: [r] }),
    disconnectSockets: async (close: boolean) =>
      void calls.push({ op: 'disconnect', room, args: [close] }),
  });
  const ns = {
    ...target(undefined),
    to: (room: string | string[]) => target(room),
    in: (room: string) => target(room),
  };
  return { ns: ns as unknown as WsNamespace, calls };
}

describe('RealtimeService', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('is a no-op until the gateway attaches', async () => {
    const rt = new RealtimeService();
    expect(rt.attached).toBe(false);
    rt.toUser('u', 'session:revoked', { reason: 'banned' });
    rt.toAll('announcement:new', { id: 'a', title: 't', body: 'b', createdAt: '' });
    rt.revokeSessions('u', 'banned');
    await rt.joinTeam('u', 't');
    expect(jest.getTimerCount()).toBe(0);
  });

  it('routes each helper to the right room', async () => {
    const { ns, calls } = fakeNamespace();
    const rt = new RealtimeService();
    rt.attach(ns);
    rt.toUser('u1', 'team:presence', { userId: 'x', online: true });
    rt.toUsers(['u1', 'u2'], 'team:presence', { userId: 'x', online: false });
    rt.toUsers([], 'team:presence', { userId: 'x', online: false });
    rt.toTeam('t1', 'team:solve', { challengeId: 'c', username: 'a', points: 1 });
    rt.toAdmins('admin:instance', {
      teamId: 't',
      challengeId: 'c',
      instanceId: 'i',
      status: 'RUNNING',
    });
    rt.toScoreboard('scoreboard:update', { top: [], frozen: false });
    rt.toAll('announcement:new', { id: 'a', title: 't', body: 'b', createdAt: '' });
    expect(calls.map((c) => [c.room, c.args![0]])).toEqual([
      [WS_ROOMS.user('u1'), 'team:presence'],
      [[WS_ROOMS.user('u1'), WS_ROOMS.user('u2')], 'team:presence'],
      [WS_ROOMS.team('t1'), 'team:solve'],
      [WS_ROOMS.admins, 'admin:instance'],
      [WS_ROOMS.scoreboard, 'scoreboard:update'],
      [undefined, 'announcement:new'],
    ]);
  });

  it('moves sockets between team rooms by user room', async () => {
    const { ns, calls } = fakeNamespace();
    const rt = new RealtimeService();
    rt.attach(ns);
    await rt.joinTeam('u1', 't1');
    await rt.leaveTeam('u1', 't1');
    await rt.disbandTeam('t1');
    expect(calls).toEqual([
      { op: 'join', room: 'user:u1', args: ['team:t1'] },
      { op: 'leave', room: 'user:u1', args: ['team:t1'] },
      { op: 'leave', room: 'team:t1', args: ['team:t1'] },
    ]);
  });

  it('revokeSessions tells the client why, then disconnects its sockets after a short grace', async () => {
    const { ns, calls } = fakeNamespace();
    const rt = new RealtimeService();
    rt.attach(ns);
    rt.revokeSessions('u1', 'banned');
    expect(calls).toEqual([
      { op: 'emit', room: 'user:u1', args: ['session:revoked', { reason: 'banned' }] },
    ]);
    jest.advanceTimersByTime(299);
    expect(calls).toHaveLength(1);
    jest.advanceTimersByTime(1);
    await Promise.resolve();
    expect(calls[1]).toEqual({ op: 'disconnect', room: 'user:u1', args: [true] });
  });

  it('shutdown cancels pending disconnects and detaches', () => {
    const { ns, calls } = fakeNamespace();
    const rt = new RealtimeService();
    rt.attach(ns);
    rt.revokeSessions('u1', 'role');
    rt.onModuleDestroy();
    jest.advanceTimersByTime(1000);
    expect(calls).toHaveLength(1);
    expect(rt.attached).toBe(false);
  });

  it('never throws into business logic when the adapter fails', async () => {
    const boom = () => {
      throw new Error('adapter down');
    };
    const ns = {
      to: () => ({ emit: boom }),
      in: () => ({ socketsJoin: () => Promise.reject(new Error('adapter down')) }),
    } as unknown as WsNamespace;
    const rt = new RealtimeService();
    rt.attach(ns);
    expect(() => rt.toUser('u', 'session:revoked', { reason: 'role' })).not.toThrow();
    await expect(rt.joinTeam('u', 't')).resolves.toBeUndefined();
  });

  it('wsUser maps the avatar file to a URL', () => {
    expect(wsUser({ id: 'u', username: 'a', avatarFileId: null })).toEqual({
      id: 'u',
      username: 'a',
      avatarUrl: null,
    });
    expect(wsUser({ id: 'u', username: 'a', avatarFileId: 'f' }).avatarUrl).toBe('/api/v1/files/f');
  });
});
