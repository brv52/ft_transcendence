import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanChallenge, formDefaults, slugify } from '@/lib/author';
import { authorCategories, authorChallenge, CAT_CRYPTO, CAT_WEB } from '@/test/fixtures';
import { apiError, mockApi, type MockRoute, renderApp, signedIn } from '@/test/utils';
import { installFakeXhr } from '@/test/xhr';

vi.mock('sonner', () => ({
  Toaster: () => null,
  toast: Object.assign(vi.fn(), { error: vi.fn(), info: vi.fn(), success: vi.fn() }),
}));

const author = (extra: MockRoute[] = [], role = 'AUTHOR'): MockRoute[] => [
  ...signedIn({ role }),
  { path: '/categories', body: authorCategories },
  ...extra,
];

beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.unstubAllGlobals());

describe('author helpers', () => {
  it('slugify', () => {
    expect(slugify('  Héllo, World!! 2 ')).toBe('hello-world-2');
    expect(slugify('x'.repeat(80))).toHaveLength(64);
  });

  it('cleanChallenge drops unset and inapplicable fields', () => {
    const base = {
      ...formDefaults(),
      title: ' T ',
      slug: 'ttt',
      categoryId: CAT_WEB,
      flag: 'FLAG{x}',
      flagRegex: 'r',
      imageName: 'img',
      internalPort: 80,
    };
    const out = cleanChallenge(base);
    expect(out).toMatchObject({ title: 'T', flag: 'FLAG{x}' });
    expect(out).not.toHaveProperty('flagRegex');
    expect(out).not.toHaveProperty('imageName');
    expect(out).not.toHaveProperty('instanceTtlSec');
    const regex = cleanChallenge({ ...base, flagType: 'REGEX', instanceType: 'HTTP' });
    expect(regex).toMatchObject({ flagRegex: 'r', imageName: 'img', internalPort: 80 });
    expect(regex).not.toHaveProperty('flag');
    expect(regex).not.toHaveProperty('instanceTtlSec');
  });

  it('formDefaults mirror an existing challenge but never the flag', () => {
    const d = formDefaults(
      authorChallenge({
        instanceType: 'HTTP',
        imageName: 'flaghub/chal-x:1',
        internalPort: 8080,
        instanceTtlSec: 900,
      }) as never,
    );
    expect(d).toMatchObject({
      title: 'SQLi 101',
      categoryId: CAT_WEB,
      flag: '',
      imageName: 'flaghub/chal-x:1',
      internalPort: 8080,
      instanceTtlSec: 900,
    });
  });
});

describe('Author list', () => {
  it('lists my challenges with state filter and counts', async () => {
    mockApi(
      author([
        {
          path: '/author/challenges',
          body: [
            authorChallenge(),
            authorChallenge({
              id: 'ac-2',
              title: 'RSA',
              state: 'REVIEW',
              category: { id: CAT_CRYPTO, slug: 'crypto', name: 'Crypto' },
            }),
          ],
        },
      ]),
    );
    const { router } = renderApp('/author');
    expect(await screen.findByRole('heading', { name: 'My challenges' })).toBeInTheDocument();
    const list = await screen.findByRole('list', { name: 'Challenges' });
    expect(within(list).getByRole('link', { name: /SQLi 101/ })).toHaveAttribute(
      'href',
      '/author/challenges/ac-1',
    );
    expect(within(list).getByText('In review')).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'In review (1)' }));
    expect(router.location.search).toBe('?state=REVIEW');
    expect(within(list).queryByText('SQLi 101')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Archived (0)' }));
    expect(await screen.findByText('Nothing in this state.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'All' }));
    expect(router.location.search).toBe('');
  });

  it('admins see everything with authors; empty and error states', async () => {
    mockApi(
      author(
        [
          {
            path: '/author/challenges',
            body: [authorChallenge({ author: { id: 'u9', username: 'zed' } })],
          },
        ],
        'ADMIN',
      ),
    );
    renderApp('/author');
    expect(await screen.findByRole('heading', { name: 'All challenges' })).toBeInTheDocument();
    expect(await screen.findByText(/by zed/)).toBeInTheDocument();
  });

  it('empty list', async () => {
    mockApi(author([{ path: '/author/challenges', body: [] }]));
    renderApp('/author?state=bogus');
    expect(
      await screen.findByText('No challenges yet. Create your first one!'),
    ).toBeInTheDocument();
  });

  it('errors', async () => {
    mockApi(author([{ path: '/author/challenges', status: 500, body: apiError(500, 'Down') }]));
    renderApp('/author');
    expect(await screen.findByText('Down')).toBeInTheDocument();
  });

  it('players get 404', async () => {
    mockApi(author([], 'PLAYER'));
    renderApp('/author');
    expect(await screen.findByText('Page not found')).toBeInTheDocument();
  });
});

describe('New challenge', () => {
  it('validates with the shared rules, suggests a slug and creates a draft', async () => {
    const created = authorChallenge({
      id: 'ac-9',
      title: 'Pwn me',
      slug: 'pwn-me',
      hints: [],
      files: [],
    });
    const m = mockApi(
      author([
        {
          method: 'POST',
          path: '/author/challenges',
          reply: (c) =>
            (c.body as { slug: string }).slug === 'taken'
              ? [
                  409,
                  apiError(409, 'This slug is already used', {
                    details: [{ path: ['slug'], message: 'Already used' }],
                  }),
                ]
              : [201, created],
        },
        { path: '/author/challenges/ac-9', body: created },
      ]),
    );
    const { router } = renderApp('/author/challenges/new');
    const user = userEvent.setup();
    const form = await screen.findByRole('form', { name: 'Challenge editor' });
    await screen.findByRole('option', { name: 'Web' });

    await user.click(within(form).getByRole('button', { name: 'Create draft' }));
    expect(await within(form).findAllByRole('alert')).not.toHaveLength(0);
    expect(m.callsTo('POST', '/author/challenges')).toHaveLength(0);

    await user.type(within(form).getByLabelText('Title'), 'Pwn me');
    await user.tab();
    expect(within(form).getByLabelText('Slug')).toHaveValue('pwn-me');
    await user.selectOptions(within(form).getByLabelText('Category'), 'Crypto');
    await user.clear(within(form).getByLabelText('Minimum value'));
    await user.type(within(form).getByLabelText('Minimum value'), '900');
    await user.click(within(form).getByRole('button', { name: 'Create draft' }));
    expect(await within(form).findByText('Must be ≤ initialValue')).toBeInTheDocument();
    expect(within(form).getByText('Required for STATIC flags')).toBeInTheDocument();
    await user.type(within(form).getByLabelText('Flag'), 'FLAG{{pwn}');
    await user.clear(within(form).getByLabelText('Minimum value'));
    await user.type(within(form).getByLabelText('Minimum value'), '100');

    // Regex flags need a valid pattern; dynamic flags need an instance with image and port.
    await user.selectOptions(within(form).getByLabelText('Flag type'), 'REGEX');
    expect(within(form).queryByLabelText('Flag')).toBeNull();
    await user.type(within(form).getByLabelText('Pattern'), 'FLAG\\{{[[a-z+');
    await user.click(within(form).getByRole('button', { name: 'Create draft' }));
    expect(await within(form).findByText('Invalid regular expression')).toBeInTheDocument();
    await user.selectOptions(within(form).getByLabelText('Flag type'), 'DYNAMIC');
    await user.click(within(form).getByRole('button', { name: 'Create draft' }));
    expect(await within(form).findByText('DYNAMIC flags need an instance')).toBeInTheDocument();
    await user.selectOptions(within(form).getByLabelText('Instance type'), 'HTTP');
    await user.click(within(form).getByRole('button', { name: 'Create draft' }));
    expect(await within(form).findAllByText('Required for instances')).toHaveLength(2);
    await user.type(within(form).getByLabelText('Image'), 'flaghub/chal-pwn:1');
    await user.type(within(form).getByLabelText('Internal port'), '8080');

    await user.clear(within(form).getByLabelText('Slug'));
    await user.type(within(form).getByLabelText('Slug'), 'taken');
    await user.click(within(form).getByRole('button', { name: 'Create draft' }));
    expect(await within(form).findByText('Already used')).toBeInTheDocument();
    await user.clear(within(form).getByLabelText('Slug'));
    await user.type(within(form).getByLabelText('Slug'), 'pwn-me');
    await user.click(within(form).getByRole('button', { name: 'Create draft' }));
    await waitFor(() => expect(router.location.pathname).toBe('/author/challenges/ac-9'));
    expect(m.callsTo('POST', '/author/challenges').at(-1)!.body).toEqual({
      title: 'Pwn me',
      slug: 'pwn-me',
      description: '',
      categoryId: CAT_CRYPTO,
      difficulty: 'EASY',
      scoringType: 'DYNAMIC',
      initialValue: 500,
      minimumValue: 100,
      decay: 30,
      flagType: 'DYNAMIC',
      flagPrefix: 'FLAG',
      instanceType: 'HTTP',
      imageName: 'flaghub/chal-pwn:1',
      internalPort: 8080,
    });
    expect(toast.success).toHaveBeenCalledWith('Draft created');
  });

  it('markdown preview and static scoring', async () => {
    mockApi(author());
    renderApp('/author/challenges/new');
    const user = userEvent.setup();
    const form = await screen.findByRole('form', { name: 'Challenge editor' });
    await user.click(within(form).getByRole('tab', { name: 'Preview' }));
    expect(within(form).getByText('Nothing to preview.')).toBeInTheDocument();
    await user.click(within(form).getByRole('tab', { name: 'Write' }));
    await user.type(within(form).getByLabelText('Description'), '## Hello **world**');
    expect(within(form).getByText('18 / 20,000')).toBeInTheDocument();
    await user.click(within(form).getByRole('tab', { name: 'Preview' }));
    expect(within(form).getByRole('heading', { name: 'Hello world' })).toBeInTheDocument();
    await user.selectOptions(within(form).getByLabelText('Scoring'), 'STATIC');
    expect(within(form).getByLabelText('Points')).toBeInTheDocument();
    expect(within(form).queryByLabelText('Minimum value')).toBeNull();
  });
});

describe('Edit challenge', () => {
  it('saves changed config (flag kept unless retyped) and shows hints/files', async () => {
    let current = authorChallenge();
    const m = mockApi(
      author([
        { path: '/author/challenges/ac-1', reply: () => [200, current] },
        {
          method: 'PATCH',
          path: '/author/challenges/ac-1',
          reply: (c) => {
            current = { ...current, ...(c.body as object), updatedAt: '2026-01-03T00:00:00.000Z' };
            return [200, current];
          },
        },
      ]),
    );
    renderApp('/author/challenges/ac-1');
    const user = userEvent.setup();
    const form = await screen.findByRole('form', { name: 'Challenge editor' });
    expect(within(form).getByText('A flag is set. Leave empty to keep it.')).toBeInTheDocument();
    const save = within(form).getByRole('button', { name: 'Save changes' });
    expect(save).toBeDisabled();
    await user.clear(within(form).getByLabelText('Title'));
    await user.type(within(form).getByLabelText('Title'), 'SQLi 102');
    await user.click(save);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Challenge saved'));
    const body = m.callsTo('PATCH', '/author/challenges/ac-1')[0]!.body as Record<string, unknown>;
    expect(body.title).toBe('SQLi 102');
    expect(body).not.toHaveProperty('flag');
    expect(await screen.findByRole('heading', { level: 1, name: /SQLi 102/ })).toBeInTheDocument();
    expect(screen.getByText('Look at the login form')).toBeInTheDocument();
    expect(screen.getByText('source.zip')).toBeInTheDocument();
  });

  it('submits a draft for review', async () => {
    const m = mockApi(
      author([
        { path: '/author/challenges/ac-1', body: authorChallenge() },
        {
          method: 'POST',
          path: '/author/challenges/ac-1/submit-review',
          body: { state: 'REVIEW' },
        },
      ]),
    );
    renderApp('/author/challenges/ac-1');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Submit for review' }));
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith('Submitted for review', {
        description: 'An admin will look at it.',
      }),
    );
    expect(m.callsTo('POST', '/author/challenges/ac-1/submit-review')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull();
  });

  it('published challenges are read-only for authors and cannot be deleted', async () => {
    mockApi(
      author([{ path: '/author/challenges/ac-1', body: authorChallenge({ state: 'PUBLISHED' }) }]),
    );
    renderApp('/author/challenges/ac-1');
    expect(await screen.findByText(/only an admin can change it/)).toBeInTheDocument();
    expect(screen.getByLabelText('Title')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
    expect(screen.queryByRole('form', { name: 'Add hint' })).toBeNull();
    expect(screen.queryByLabelText('Attach a file')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Submit for review' })).toBeNull();
  });

  it('admins can publish, archive or reset, and edit published slugs are locked', async () => {
    const m = mockApi(
      author(
        [
          { path: '/author/challenges/ac-1', body: authorChallenge({ state: 'REVIEW' }) },
          {
            method: 'POST',
            path: '/admin/challenges/ac-1/state',
            body: authorChallenge({ state: 'PUBLISHED' }),
          },
        ],
        'ADMIN',
      ),
    );
    renderApp('/author/challenges/ac-1');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Publish' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('SQLi 101: published'));
    expect(m.callsTo('POST', '/admin/challenges/ac-1/state')[0]!.body).toEqual({
      state: 'PUBLISHED',
    });
    await user.click(screen.getByRole('button', { name: 'Archive' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('SQLi 101: archived'));
    await user.click(screen.getByRole('button', { name: 'Back to draft' }));
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith('SQLi 101: moved back to draft'),
    );
  });

  it('state change failures toast; admins see the slug locked once published', async () => {
    mockApi(
      author(
        [
          { path: '/author/challenges/ac-1', body: authorChallenge({ state: 'PUBLISHED' }) },
          {
            method: 'POST',
            path: '/admin/challenges/ac-1/state',
            status: 409,
            body: apiError(409, 'Cannot move'),
          },
        ],
        'ADMIN',
      ),
    );
    renderApp('/author/challenges/ac-1');
    const user = userEvent.setup();
    expect(await screen.findByLabelText('Slug')).toHaveAttribute('readonly');
    expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Archive' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Cannot move'));
  });

  it('submit-for-review failures toast', async () => {
    mockApi(
      author([
        { path: '/author/challenges/ac-1', body: authorChallenge() },
        {
          method: 'POST',
          path: '/author/challenges/ac-1/submit-review',
          status: 409,
          body: apiError(409, 'No'),
        },
      ]),
    );
    renderApp('/author/challenges/ac-1');
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Submit for review' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('No'));
  });

  it('deletes a draft after confirmation; failures toast', async () => {
    let fail = true;
    mockApi(
      author([
        { path: '/author/challenges/ac-1', body: authorChallenge() },
        { path: '/author/challenges', body: [] },
        {
          method: 'DELETE',
          path: '/author/challenges/ac-1',
          reply: () => (fail ? [403, apiError(403, 'Forbidden here')] : [204]),
        },
      ]),
    );
    const { router } = renderApp('/author/challenges/ac-1');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    let dlg = await screen.findByRole('alertdialog');
    expect(dlg).toHaveTextContent('The draft, its hints and files are removed.');
    await user.click(within(dlg).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Forbidden here'));
    fail = false;
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    dlg = await screen.findByRole('alertdialog');
    await user.click(within(dlg).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(router.location.pathname).toBe('/author'));
  });

  it('admins deleting a published challenge are warned about solves', async () => {
    mockApi(
      author(
        [{ path: '/author/challenges/ac-1', body: authorChallenge({ state: 'PUBLISHED' }) }],
        'ADMIN',
      ),
    );
    renderApp('/author/challenges/ac-1');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    expect(await screen.findByRole('alertdialog')).toHaveTextContent('Its solves are removed too');
  });

  it('404 and other errors', async () => {
    mockApi(
      author([
        {
          path: '/author/challenges/nope',
          status: 404,
          body: apiError(404, 'Challenge not found'),
        },
      ]),
    );
    renderApp('/author/challenges/nope');
    expect(await screen.findByText('Page not found')).toBeInTheDocument();
  });

  it('load errors are shown', async () => {
    mockApi(author([{ path: '/author/challenges/x', status: 500, body: apiError(500, 'Boom') }]));
    renderApp('/author/challenges/x');
    expect(await screen.findByText('Boom')).toBeInTheDocument();
  });
});

describe('Hints and attachments', () => {
  it('adds, edits and deletes hints', async () => {
    let hints = [{ id: 'h1', content: 'Look at the login form', cost: 0, order: 0 }];
    const m = mockApi(
      author([
        { path: '/author/challenges/ac-1', reply: () => [200, authorChallenge({ hints })] },
        {
          method: 'POST',
          path: '/author/challenges/ac-1/hints',
          reply: (c) => {
            const h = { id: 'h2', ...(c.body as { content: string; cost: number; order: number }) };
            hints = [...hints, h];
            return [201, h];
          },
        },
        {
          method: 'PATCH',
          path: '/author/hints/h1',
          reply: (c) => (
            (hints = hints.map((h) => (h.id === 'h1' ? { ...h, ...(c.body as object) } : h))),
            [200, {}]
          ),
        },
        {
          method: 'DELETE',
          path: '/author/hints/h2',
          reply: () => ((hints = hints.filter((h) => h.id !== 'h2')), [204]),
        },
      ]),
    );
    renderApp('/author/challenges/ac-1');
    const user = userEvent.setup();
    const add = await screen.findByRole('form', { name: 'Add hint' });
    await user.click(within(add).getByRole('button', { name: 'Add hint' }));
    expect(await within(add).findAllByRole('alert')).not.toHaveLength(0);
    await user.type(within(add).getByLabelText('Hint'), 'Try a quote');
    await user.clear(within(add).getByLabelText('Cost (points)'));
    await user.type(within(add).getByLabelText('Cost (points)'), '50');
    await user.clear(within(add).getByLabelText('Order'));
    await user.type(within(add).getByLabelText('Order'), '1');
    await user.click(within(add).getByRole('button', { name: 'Add hint' }));
    expect(await screen.findByText('Try a quote')).toBeInTheDocument();
    expect(screen.getByText('−50 pts')).toBeInTheDocument();
    expect(m.callsTo('POST', '/author/challenges/ac-1/hints')[0]!.body).toEqual({
      content: 'Try a quote',
      cost: 50,
      order: 1,
    });
    expect(within(add).getByLabelText('Order')).toHaveValue(2);

    await user.click(screen.getByRole('button', { name: 'Edit hint 0' }));
    let edit = screen.getByRole('form', { name: 'Save hint' });
    await user.click(within(edit).getByRole('button', { name: 'Cancel' }));
    await user.click(screen.getByRole('button', { name: 'Edit hint 0' }));
    edit = screen.getByRole('form', { name: 'Save hint' });
    await user.clear(within(edit).getByLabelText('Hint'));
    await user.type(within(edit).getByLabelText('Hint'), 'Look closer');
    await user.click(within(edit).getByRole('button', { name: 'Save hint' }));
    expect(await screen.findByText('Look closer')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Delete hint 1' }));
    await waitFor(() => expect(screen.queryByText('Try a quote')).toBeNull());
  });

  it('hint deletion failures toast', async () => {
    mockApi(
      author([
        { path: '/author/challenges/ac-1', body: authorChallenge() },
        { method: 'DELETE', path: '/author/hints/h1', status: 403, body: apiError(403, 'Locked') },
      ]),
    );
    renderApp('/author/challenges/ac-1');
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Delete hint 0' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Locked'));
  });

  it('attaches files with progress, downloads and removes them', async () => {
    let files = authorChallenge().files;
    const X = installFakeXhr(() => 'hold');
    const m = mockApi(
      author([
        { path: '/author/challenges/ac-1', reply: () => [200, authorChallenge({ files })] },
        {
          method: 'DELETE',
          path: '/author/challenges/ac-1/files/f1',
          reply: () => ((files = files.filter((f) => f.id !== 'f1')), [204]),
        },
        { path: '/files/f1', reply: () => [200, 'zipdata'] },
      ]),
    );
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    renderApp('/author/challenges/ac-1');
    const user = userEvent.setup();
    const input = await screen.findByLabelText('Attach a file');
    await user.upload(input, new File(['print(1)'], 'solve.py'));
    const req = X.requests[0]!;
    expect(req.method).toBe('POST');
    expect(req.url).toBe('/api/v1/author/challenges/ac-1/files');
    files = [
      ...files,
      {
        id: 'f2',
        name: 'solve.py',
        size: 8,
        mime: 'text/plain',
        sha256: 'b'.repeat(64),
        url: '/api/v1/files/f2',
      },
    ];
    act(() => req.xhr.respond(201, files[1]));
    await waitFor(() =>
      expect(
        within(screen.getByRole('list', { name: 'Attachments' })).getByText('solve.py'),
      ).toBeInTheDocument(),
    );
    expect(toast.success).toHaveBeenCalledWith('File attached');

    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    await user.click(screen.getByRole('button', { name: 'Download source.zip' }));
    await waitFor(() => expect(click).toHaveBeenCalled());
    await user.click(screen.getByRole('button', { name: 'Remove source.zip' }));
    await waitFor(() => expect(screen.queryByText('source.zip')).toBeNull());
    expect(m.callsTo('DELETE', '/author/challenges/ac-1/files/f1')).toHaveLength(1);
  });

  it('file errors toast (download and removal)', async () => {
    mockApi(
      author([
        { path: '/author/challenges/ac-1', body: authorChallenge() },
        {
          method: 'DELETE',
          path: '/author/challenges/ac-1/files/f1',
          status: 404,
          body: apiError(404, 'File not found'),
        },
        { path: '/files/f1', status: 404, body: apiError(404, 'Gone') },
      ]),
    );
    renderApp('/author/challenges/ac-1');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Download source.zip' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Gone'));
    await user.click(screen.getByRole('button', { name: 'Remove source.zip' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('File not found'));
  });
});
