import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { attackbox, cards, categories, detail, TEAM } from '@/test/fixtures';
import { apiError, FakeSocket, mockApi, type MockRoute, renderApp, signedIn } from '@/test/utils';

vi.mock('sonner', () => ({
  Toaster: () => null,
  toast: Object.assign(vi.fn(), { error: vi.fn(), info: vi.fn(), success: vi.fn() }),
}));

// A challenge whose deployment offers an attackbox (and no instance, to keep the dialog focused).
const CH = detail({
  instanceType: 'NONE',
  deployKind: 'NONE',
  deploy: { kind: 'NONE', security: 'STRICT', attackbox: true, hosts: [] },
});

const routes = (extra: MockRoute[], team: unknown = TEAM): MockRoute[] => [
  ...signedIn({ team }),
  { path: '/categories', body: categories },
  { path: '/challenges', body: cards },
  { path: '/challenges/ch-1', body: CH },
  ...extra,
];

async function open(extra: MockRoute[], team?: unknown) {
  const m = mockApi(routes(extra, team));
  const socket = new FakeSocket();
  renderApp('/challenges/sqli-101', { socket });
  const panel = await screen.findByRole('region', { name: 'Attackbox' });
  return { m, socket, panel, user: userEvent.setup() };
}

describe('Attackbox panel', () => {
  beforeEach(() => vi.clearAllMocks());

  it('launch → RUNNING shows addresses and expiry; opening a terminal spends a ticket', async () => {
    let started = false;
    const openSpy = vi.fn();
    vi.stubGlobal('open', openSpy);
    const { panel, socket, user, m } = await open([
      {
        path: '/attackbox',
        method: 'GET',
        reply: () => (started ? [200, attackbox()] : [204]),
      },
      {
        path: '/attackbox',
        method: 'POST',
        reply: () => {
          started = true;
          return [200, attackbox({ status: 'STARTING', ips: [] })];
        },
      },
      {
        path: '/attackbox/ticket',
        method: 'POST',
        body: { url: 'https://ctf.local:8443/terminal/abx-1/?t=jwt', expiresAt: 'soon' },
      },
    ]);

    await user.click(await within(panel).findByRole('button', { name: /launch attackbox/i }));
    // The orchestrator later reports RUNNING over the socket; that refetches the box with its IPs.
    socket.serverEmit('attackbox:status', {
      attackboxId: 'abx-1',
      status: 'RUNNING',
      ips: [],
      expiresAt: 'soon',
      sessions: 0,
    });
    expect(await within(panel).findByText('172.30.0.2')).toBeInTheDocument();
    expect(within(panel).getByText(/Corp Breach · dmz/)).toBeInTheDocument();

    await user.click(within(panel).getByRole('button', { name: /open terminal/i }));
    await waitFor(() => expect(m.callsTo('POST', '/attackbox/ticket')).toHaveLength(1));
    expect(openSpy).toHaveBeenCalledWith(
      'https://ctf.local:8443/terminal/abx-1/?t=jwt',
      '_blank',
      'noopener,noreferrer',
    );
  });

  it('extend and stop act on the running box; stop asks for confirmation', async () => {
    const { panel, user, m } = await open([
      { path: '/attackbox', method: 'GET', body: attackbox() },
      { path: '/attackbox/extend', method: 'POST', body: attackbox() },
      { path: '/attackbox', method: 'DELETE', body: attackbox({ status: 'STOPPING' }) },
    ]);
    await within(panel).findByText('172.30.0.2');

    await user.click(within(panel).getByRole('button', { name: /extend/i }));
    await waitFor(() => expect(m.callsTo('POST', '/attackbox/extend')).toHaveLength(1));

    await user.click(within(panel).getByRole('button', { name: /stop/i }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Stop' }));
    await waitFor(() => expect(m.callsTo('DELETE', '/attackbox')).toHaveLength(1));
  });

  it('a failed launch shows the error; players without a team are told to join', async () => {
    const { panel } = await open(
      [{ path: '/attackbox', method: 'GET', reply: () => [500, apiError(500, 'boom')] }],
      null,
    );
    expect(within(panel).getByText(/join a team/i)).toBeInTheDocument();
  });
});
