import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cards, categories, detail, TEAM } from '@/test/fixtures';
import { FakeSocket, mockApi, type MockRoute, renderApp, signedIn } from '@/test/utils';

vi.mock('sonner', () => ({
  Toaster: () => null,
  toast: Object.assign(vi.fn(), { error: vi.fn(), info: vi.fn(), success: vi.fn() }),
}));

const MULTI = detail({
  flags: [
    { name: 'user', label: 'User', value: 200, solves: 5, solvedByMyTeam: true },
    { name: 'root', label: 'Root', value: 300, solves: 2, solvedByMyTeam: false },
  ],
  completedByMyTeam: false,
});

const routes = (extra: MockRoute[] = []): MockRoute[] => [
  ...signedIn({ team: TEAM }),
  { path: '/categories', body: categories },
  { path: '/challenges', body: cards },
  { path: '/challenges/ch-1', body: MULTI },
  ...extra,
];

async function open(extra: MockRoute[] = []) {
  const m = mockApi(routes(extra));
  renderApp('/challenges/sqli-101', { socket: new FakeSocket() });
  await screen.findByRole('region', { name: 'Flags' });
  return { m, user: userEvent.setup() };
}

describe('Multi-flag progress', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.clearAllMocks());

  it('shows per-flag progress with a captured count, and keeps the form open until complete', async () => {
    await open();
    const region = screen.getByRole('region', { name: 'Flags' });
    expect(within(region).getByText('1 / 2 captured')).toBeInTheDocument();
    expect(within(region).getByText('User')).toBeInTheDocument();
    expect(within(region).getByText('Root')).toBeInTheDocument();
    // Not fully solved, so the submit form is still shown.
    expect(screen.getByRole('form', { name: 'Submit flag' })).toBeInTheDocument();
  });

  it('a correct non-final flag names the flag; completing the set announces the full pwn', async () => {
    const { user } = await open([
      {
        path: '/challenges/ch-1/submit',
        method: 'POST',
        body: {
          correct: true,
          alreadySolved: false,
          flagName: 'root',
          flagLabel: 'Root',
          points: 300,
          firstBlood: false,
          challengeCompleted: true,
          completionFirstBlood: true,
        },
      },
    ]);
    const form = screen.getByRole('form', { name: 'Submit flag' });
    await user.type(within(form).getByRole('textbox'), 'FLAG{root}');
    await user.click(within(form).getByRole('button', { name: /submit/i }));
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('(Root)')),
    );
    expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('first team to capture'));
  });
});
