import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { authorCategories, authorChallenge } from '@/test/fixtures';
import { mockApi, type MockRoute, renderApp, signedIn } from '@/test/utils';

vi.mock('sonner', () => ({
  Toaster: () => null,
  toast: Object.assign(vi.fn(), { error: vi.fn(), info: vi.fn(), success: vi.fn() }),
}));

beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.unstubAllGlobals());

const base = (challenge: unknown, extra: MockRoute[] = []): MockRoute[] => [
  ...signedIn({ role: 'ADMIN' }),
  { path: '/categories', body: authorCategories },
  { path: '/author/challenges/ac-1', body: challenge },
  { path: '/author/challenges/ac-1/checks', method: 'GET', body: [] },
  ...extra,
];

describe('Flags editor', () => {
  it('lists the flags, adds one and deletes one', async () => {
    const challenge = authorChallenge({
      flagType: 'DYNAMIC',
      flagSet: false,
      flags: [
        {
          id: 'fl-user',
          name: 'user',
          label: 'User',
          order: 0,
          type: 'DYNAMIC',
          valueSet: false,
          regex: null,
          envVar: 'FLAG_USER',
          scoringType: 'DYNAMIC',
          initialValue: 200,
          minimumValue: 50,
          decay: 20,
          solves: 4,
        },
        {
          id: 'fl-root',
          name: 'root',
          label: 'Root',
          order: 1,
          type: 'DYNAMIC',
          valueSet: false,
          regex: null,
          envVar: 'FLAG_ROOT',
          scoringType: 'DYNAMIC',
          initialValue: 400,
          minimumValue: 100,
          decay: 20,
          solves: 1,
        },
      ],
    });
    const m = mockApi(
      base(challenge, [
        { path: '/author/challenges/ac-1/flags', method: 'POST', body: {} },
        { path: /\/author\/challenges\/ac-1\/flags\/fl-root/, method: 'DELETE', status: 204 },
      ]),
    );
    const user = userEvent.setup();
    renderApp('/author/challenges/ac-1');

    const region = await screen.findByRole('region', { name: 'Flags' });
    const list = within(region).getByRole('list', { name: 'Flags' });
    expect(within(list).getByText('user')).toBeInTheDocument();
    expect(within(list).getByText('root')).toBeInTheDocument();

    // Add a flag.
    const addForm = within(region).getByRole('form', { name: 'Add flag' });
    await user.type(within(addForm).getByLabelText('Name'), 'web');
    await user.click(within(addForm).getByRole('button', { name: 'Add flag' }));
    await waitFor(() => expect(m.callsTo('POST', '/author/challenges/ac-1/flags')).toHaveLength(1));
    expect(m.callsTo('POST', '/author/challenges/ac-1/flags')[0]!.body).toMatchObject({
      name: 'web',
      type: 'DYNAMIC',
      envVar: 'FLAG_WEB',
    });

    // Delete the "root" flag.
    await user.click(within(list).getByRole('button', { name: 'Delete flag root' }));
    await waitFor(() =>
      expect(m.calls.some((c) => c.method === 'DELETE' && c.path.endsWith('/flags/fl-root'))).toBe(
        true,
      ),
    );
  });
});

describe('Deploy editor', () => {
  it('shows the normalized summary and PUTs a validated spec', async () => {
    const challenge = authorChallenge({
      deployKind: 'SINGLE',
      security: 'strict',
      deploy: {
        kind: 'single',
        security: 'strict',
        ttl: 1800,
        attackbox: false,
        networks: [],
        attackboxNetworks: [],
        hosts: [
          {
            name: 'main',
            image: 'flaghub/chal-ac:latest',
            networks: ['default'],
            entry: true,
            security: 'strict',
            readonlyRootfs: false,
            expose: [{ port: 80, protocol: 'http', label: 'Web' }],
          },
        ],
      },
    });
    const m = mockApi(
      base(challenge, [{ path: '/author/challenges/ac-1/deploy', method: 'PUT', body: challenge }]),
    );
    const user = userEvent.setup();
    renderApp('/author/challenges/ac-1');

    const region = await screen.findByRole('region', { name: 'Deployment' });
    expect(within(region).getByText('main')).toBeInTheDocument();
    await user.click(within(region).getByRole('button', { name: 'Save deployment' }));
    await waitFor(() => expect(m.callsTo('PUT', '/author/challenges/ac-1/deploy')).toHaveLength(1));
    const body = m.callsTo('PUT', '/author/challenges/ac-1/deploy')[0]!.body as Record<
      string,
      unknown
    >;
    expect(body).toMatchObject({ kind: 'single', security: 'strict' });
  });
});

describe('Checks panel', () => {
  it('runs a solvability check and lists the history', async () => {
    const challenge = authorChallenge({ hasChecker: true });
    const m = mockApi(
      base(challenge, [
        {
          path: '/author/challenges/ac-1/checks',
          method: 'GET',
          body: [
            {
              id: 'chk-1',
              challengeId: 'ac-1',
              status: 'PASSED',
              output: 'solved\n',
              exitCode: 0,
              durationMs: 4200,
              requestedBy: { id: 'u-1', username: 'alice' },
              createdAt: '2026-01-05T00:00:00.000Z',
              finishedAt: '2026-01-05T00:00:05.000Z',
            },
          ],
        },
        { path: '/author/challenges/ac-1/check', method: 'POST', body: { id: 'chk-2' } },
      ]),
    );
    const user = userEvent.setup();
    renderApp('/author/challenges/ac-1');

    const region = await screen.findByRole('region', { name: 'Solvability checks' });
    expect(await within(region).findByText('Passed')).toBeInTheDocument();
    await user.click(within(region).getByRole('button', { name: /run check/i }));
    await waitFor(() => expect(m.callsTo('POST', '/author/challenges/ac-1/check')).toHaveLength(1));
    expect(toast.success).toHaveBeenCalled();
  });

  it('warns when there is no checker', async () => {
    mockApi(base(authorChallenge({ hasChecker: false })));
    renderApp('/author/challenges/ac-1');
    const region = await screen.findByRole('region', { name: 'Solvability checks' });
    expect(within(region).getByText(/cannot be checked automatically/i)).toBeInTheDocument();
    expect(within(region).getByRole('button', { name: /run check/i })).toBeDisabled();
  });
});
