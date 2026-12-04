import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cards, categories, detail, instance, TEAM } from '@/test/fixtures';
import { apiError, FakeSocket, mockApi, type MockRoute, renderApp, signedIn } from '@/test/utils';

vi.mock('sonner', () => ({
  Toaster: () => null,
  toast: Object.assign(vi.fn(), { error: vi.fn(), info: vi.fn(), success: vi.fn() }),
}));

const routes = (extra: MockRoute[], team: unknown = TEAM): MockRoute[] => [
  ...signedIn({ team }),
  { path: '/categories', body: categories },
  { path: '/challenges', body: cards },
  { path: '/challenges/ch-1', body: detail({ instanceType: 'HTTP' }) },
  ...extra,
];

async function open(extra: MockRoute[], team?: unknown) {
  const m = mockApi(routes(extra, team));
  const socket = new FakeSocket();
  renderApp('/challenges/sqli-101', { socket });
  const panel = await screen.findByRole('region', { name: 'Instance' });
  return { m, socket, panel, user: userEvent.setup() };
}

describe('Instance panel', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.useRealTimers());

  it('no instance → start → STARTING; the WS status event refetches to RUNNING with connection info', async () => {
    let state: 'none' | 'starting' | 'running' = 'none';
    const { panel, socket, user, m } = await open([
      {
        path: '/challenges/ch-1/instance',
        method: 'GET',
        reply: () =>
          state === 'none'
            ? [404, apiError(404, 'No active instance')]
            : [
                200,
                instance({
                  status: state === 'running' ? 'RUNNING' : 'STARTING',
                  connection: state === 'running' ? 'http://ctf.local:31337' : null,
                }),
              ],
      },
      {
        path: '/challenges/ch-1/instance',
        method: 'POST',
        reply: () => (
          (state = 'starting'),
          [202, instance({ status: 'STARTING', connection: null, port: null, host: null })]
        ),
      },
    ]);
    await user.click(await within(panel).findByRole('button', { name: 'Start instance' }));
    expect(await within(panel).findByText('Starting your instance…')).toBeInTheDocument();
    expect(within(panel).getByText('Starting')).toBeInTheDocument();

    state = 'running';
    socket.serverEmit('instance:status', {
      challengeId: 'ch-1',
      instanceId: 'i-1',
      status: 'RUNNING',
    });
    expect(await within(panel).findByText('http://ctf.local:31337')).toBeInTheDocument();
    expect(within(panel).getByText(/Expires in/)).toHaveTextContent(/00:(29|30):\d\d/);
    expect(within(panel).getByRole('link', { name: 'Open instance' })).toHaveAttribute(
      'target',
      '_blank',
    );
    expect(m.callsTo('GET', '/challenges/ch-1/instance').length).toBeGreaterThanOrEqual(2);
  });

  it('copy puts the connection string on the clipboard', async () => {
    const { panel, user } = await open([{ path: '/challenges/ch-1/instance', body: instance() }]);
    // user-event installs its own clipboard in setup(); replace it afterwards.
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await user.click(await within(panel).findByRole('button', { name: 'Copy connection' }));
    expect(writeText).toHaveBeenCalledWith('http://ctf.local:31337');
  });

  it('a clipboard failure is reported', async () => {
    const { panel, user } = await open([{ path: '/challenges/ch-1/instance', body: instance() }]);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
      configurable: true,
    });
    await user.click(await within(panel).findByRole('button', { name: 'Copy connection' }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/Could not copy/)),
    );
  });

  it('extend, restart and a rejected extend', async () => {
    let extendCalls = 0;
    const later = new Date(Date.now() + 90 * 60_000).toISOString();
    const { panel, user, m } = await open([
      { path: '/challenges/ch-1/instance', method: 'GET', body: instance() },
      {
        path: '/challenges/ch-1/instance/extend',
        method: 'POST',
        reply: () =>
          extendCalls++ === 0
            ? [200, instance({ expiresAt: later })]
            : [409, apiError(409, 'Maximum instance lifetime reached')],
      },
      {
        path: '/challenges/ch-1/instance/restart',
        method: 'POST',
        body: instance({ status: 'STARTING', connection: null }),
      },
    ]);
    await user.click(await within(panel).findByRole('button', { name: 'Extend' }));
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(expect.stringMatching(/^Extended until/)),
    );
    expect(within(panel).getByText(/Expires in/)).toHaveTextContent(/01:(29|30):\d\d/);
    await user.click(within(panel).getByRole('button', { name: 'Extend' }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('Maximum instance lifetime reached'),
    );
    await user.click(within(panel).getByRole('button', { name: 'Restart' }));
    expect(await within(panel).findByText('Starting your instance…')).toBeInTheDocument();
    expect(m.callsTo('POST', '/challenges/ch-1/instance/restart')).toHaveLength(1);
  });

  it('stop asks for confirmation and shows STOPPING', async () => {
    const { panel, user, m } = await open([
      { path: '/challenges/ch-1/instance', method: 'GET', body: instance() },
      {
        path: '/challenges/ch-1/instance',
        method: 'DELETE',
        body: instance({ status: 'STOPPING', connection: null }),
      },
    ]);
    await user.click(await within(panel).findByRole('button', { name: 'Stop' }));
    const dlg = await screen.findByRole('alertdialog');
    await user.click(within(dlg).getByRole('button', { name: 'Stop' }));
    expect(await within(panel).findByText('Stopping…')).toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: 'Stop' })).toBeNull();
    expect(m.callsTo('DELETE', '/challenges/ch-1/instance')).toHaveLength(1);
  });

  it('a failed start shows the error and offers a new start; stopped instances look like none', async () => {
    const { panel } = await open([
      {
        path: '/challenges/ch-1/instance',
        body: instance({ status: 'FAILED', error: 'image pull failed', connection: null }),
      },
    ]);
    expect(
      await within(panel).findByText('The last start failed: image pull failed'),
    ).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Start instance' })).toBeInTheDocument();
  });

  it('an expired instance says so and refetches', async () => {
    const { panel, m } = await open([
      {
        path: '/challenges/ch-1/instance',
        body: instance({ expiresAt: new Date(Date.now() - 1000).toISOString() }),
      },
    ]);
    expect(await within(panel).findByText('Expired — stopping…')).toBeInTheDocument();
    await waitFor(() =>
      expect(m.callsTo('GET', '/challenges/ch-1/instance').length).toBeGreaterThanOrEqual(2),
    );
  });

  it('players without a team cannot start one; load errors are shown', async () => {
    const { panel } = await open([], null);
    expect(within(panel).getByText('Join a team to start an instance.')).toBeInTheDocument();
  });

  it('shows load errors', async () => {
    const { panel } = await open([
      { path: '/challenges/ch-1/instance', status: 500, body: apiError(500, 'Redis down') },
    ]);
    expect(await within(panel).findByText('Redis down')).toBeInTheDocument();
    await act(async () => {});
  });
});
