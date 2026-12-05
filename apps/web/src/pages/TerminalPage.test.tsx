import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { attackbox, TEAM } from '@/test/fixtures';
import { mockApi, type MockRoute, renderApp, signedIn } from '@/test/utils';

vi.mock('sonner', () => ({
  Toaster: () => null,
  toast: Object.assign(vi.fn(), { error: vi.fn(), info: vi.fn(), success: vi.fn() }),
}));

const TICKET = { url: 'https://ctf.local:8443/terminal/abx-1/?t=jwt', expiresAt: 'soon' };

const base = (extra: MockRoute[], team: unknown = TEAM): MockRoute[] => [
  ...signedIn({ team }),
  {
    path: '/meta',
    body: { sandbox: { runtime: 'runsc', degraded: false }, attackbox: { enabled: true } },
  },
  ...extra,
];

function render(extra: MockRoute[], team?: unknown) {
  const m = mockApi(base(extra, team));
  renderApp('/terminal');
  return { m, user: userEvent.setup() };
}

describe('TerminalPage', () => {
  beforeEach(() => vi.clearAllMocks());

  it('auto-connects to a running box and frames the ticket URL', async () => {
    const { m } = render([
      { path: '/attackbox', method: 'GET', body: attackbox() },
      { path: '/attackbox/ticket', method: 'POST', body: TICKET },
    ]);
    const frame = await screen.findByTitle('Attackbox terminal');
    expect(frame).toHaveAttribute('src', TICKET.url);
    expect(m.callsTo('POST', '/attackbox/ticket')).toHaveLength(1);
  });

  it('reconnect spends a fresh ticket', async () => {
    const { m, user } = render([
      { path: '/attackbox', method: 'GET', body: attackbox() },
      { path: '/attackbox/ticket', method: 'POST', body: TICKET },
    ]);
    await screen.findByTitle('Attackbox terminal');
    await user.click(screen.getByRole('button', { name: /reconnect/i }));
    await waitFor(() => expect(m.callsTo('POST', '/attackbox/ticket')).toHaveLength(2));
  });

  it('offers to launch when no box is running', async () => {
    const { m, user } = render([
      { path: '/attackbox', method: 'GET', reply: () => [204] },
      { path: '/attackbox', method: 'POST', body: attackbox({ status: 'STARTING', ips: [] }) },
    ]);
    await user.click(await screen.findByRole('button', { name: /launch attackbox/i }));
    await waitFor(() => expect(m.callsTo('POST', '/attackbox')).toHaveLength(1));
    expect(screen.queryByTitle('Attackbox terminal')).toBeNull();
  });

  it('tells players without a team to join', async () => {
    render([{ path: '/attackbox', method: 'GET', reply: () => [204] }], null);
    expect(await screen.findByText(/join or create a team/i)).toBeInTheDocument();
    expect(screen.queryByTitle('Attackbox terminal')).toBeNull();
  });
});
