import type { NotificationPayload } from '@flaghub/shared';

export interface NotificationText {
  text: string;
  /** In-app link for the notification, when there is something to open. */
  to?: string;
}

const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback);
const num = (v: unknown): number | null => (typeof v === 'number' ? v : null);

/** Human text for each notification type; payloads are server-written but never trusted as HTML. */
export function describeNotification(n: NotificationPayload): NotificationText {
  const p = n.payload;
  switch (n.type) {
    case 'SOLVE': {
      const pts = num(p.points);
      return {
        text: `Your team solved ${str(p.title, 'a challenge')}${pts ? ` (+${pts} pts)` : ''}`,
        to: '/challenges',
      };
    }
    case 'FIRST_BLOOD':
      return { text: `First blood on ${str(p.title, 'a challenge')}!`, to: '/scoreboard' };
    case 'TEAM_INVITE':
      return { text: `You were invited to join ${str(p.teamName, 'a team')}`, to: '/team' };
    case 'TEAM_JOIN':
      return { text: `${str(p.username, 'Someone')} joined your team`, to: '/team' };
    case 'TEAM_KICK':
      return p.reason === 'deleted'
        ? { text: `Team ${str(p.teamName)} was deleted`, to: '/team' }
        : { text: `You were removed from ${str(p.teamName, 'your team')}`, to: '/team' };
    case 'ACHIEVEMENT':
      return { text: `Achievement unlocked: ${str(p.name, str(p.code))}` };
    case 'CHALLENGE_REVIEW': {
      const title = str(p.title, 'A challenge');
      const id = str(p.challengeId);
      if (p.state === 'REVIEW')
        return { text: `${title} was submitted for review`, to: '/admin/challenges' };
      return {
        text: `${title} is now ${str(p.state).toLowerCase()}`,
        to: id ? `/author/challenges/${id}` : '/author',
      };
    }
    case 'ANNOUNCEMENT':
      return { text: str(p.title, 'New announcement') };
    case 'INSTANCE':
      return { text: str(p.message, 'Instance update'), to: '/challenges' };
    default:
      return { text: str(p.message, 'Notification') };
  }
}
