import type { NotificationPayload } from '@flaghub/shared';
import { describe, expect, it } from 'vitest';
import { describeNotification } from './describe';

const n = (type: string, payload: Record<string, unknown>) =>
  ({ id: 'x', type, payload, readAt: null, createdAt: '' }) as NotificationPayload;

describe('describeNotification', () => {
  it.each([
    ['SOLVE', { title: 'XSS', points: 90 }, 'Your team solved XSS (+90 pts)', '/challenges'],
    ['SOLVE', {}, 'Your team solved a challenge', '/challenges'],
    ['FIRST_BLOOD', { title: 'RSA' }, 'First blood on RSA!', '/scoreboard'],
    ['TEAM_INVITE', { teamName: 'pwners' }, 'You were invited to join pwners', '/team'],
    ['TEAM_JOIN', { username: 'bob' }, 'bob joined your team', '/team'],
    ['TEAM_KICK', { teamName: 'pwners' }, 'You were removed from pwners', '/team'],
    ['TEAM_KICK', { teamName: 'pwners', reason: 'deleted' }, 'Team pwners was deleted', '/team'],
    ['ACHIEVEMENT', { name: 'First Blood' }, 'Achievement unlocked: First Blood', undefined],
    ['ACHIEVEMENT', { code: 'X' }, 'Achievement unlocked: X', undefined],
    [
      'CHALLENGE_REVIEW',
      { title: 'Web 1', state: 'REVIEW', challengeId: 'c1' },
      'Web 1 was submitted for review',
      '/admin/challenges',
    ],
    [
      'CHALLENGE_REVIEW',
      { title: 'Web 1', state: 'PUBLISHED', challengeId: 'c1' },
      'Web 1 is now published',
      '/author/challenges/c1',
    ],
    ['CHALLENGE_REVIEW', { state: 'DRAFT' }, 'A challenge is now draft', '/author'],
    ['ANNOUNCEMENT', { title: 'Hi' }, 'Hi', undefined],
    ['INSTANCE', {}, 'Instance update', '/challenges'],
    ['SYSTEM', { message: 'Maintenance' }, 'Maintenance', undefined],
    ['SYSTEM', { message: 42 }, 'Notification', undefined],
  ])('%s %j', (type, payload, text, to) => {
    expect(describeNotification(n(type, payload))).toEqual({ text, ...(to ? { to } : {}) });
  });
});
