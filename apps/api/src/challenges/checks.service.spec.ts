import { CHECKER_TEAM_ID } from '@flaghub/shared';
import type { ChallengeFlag } from '@prisma/client';
import type { AppSecrets } from '../secrets/secrets.types';
import { checkVerdict, outputCandidates } from './checks.service';
import { FlagService } from './flag.service';

const flags = new FlagService({ flagHmacKey: 'k'.repeat(64) } as AppSecrets);
const ch = { id: 'c1', slug: 'machine-lighthouse', flagPrefix: 'FLAG' };
const rule = (r: Partial<ChallengeFlag>) =>
  ({ name: 'flag', type: 'STATIC', hash: null, regex: null, envVar: null, ...r }) as ChallengeFlag;
const user = rule({ name: 'user', type: 'DYNAMIC', envVar: 'FLAG_USER' });
const root = rule({ name: 'root', type: 'DYNAMIC', envVar: 'FLAG_ROOT' });
const bonus = rule({ name: 'bonus', hash: flags.hashStatic('FLAG{static_one}') });

describe('solvability checker verdict', () => {
  it('extracts flag-shaped tokens and lines from noisy output', () => {
    const out = 'connecting...\n[+] got FLAG{a_b} and CTF{x}\n  FLAG{line}  \n';
    expect(outputCandidates(out)).toEqual(
      expect.arrayContaining(['FLAG{a_b}', 'CTF{x}', 'FLAG{line}', 'connecting...']),
    );
    expect(outputCandidates('')).toEqual([]);
  });

  it('passes only when every flag (dynamic for the checker team, static) is printed', () => {
    const u = flags.dynamicFlag(ch, 'user', CHECKER_TEAM_ID);
    const r = flags.dynamicFlag(ch, 'root', CHECKER_TEAM_ID);
    const all = `user: ${u}\nroot: ${r}\nFLAG{static_one}\n`;
    expect(
      checkVerdict(flags, ch, [user, root, bonus], { status: 'PASSED', output: all, exitCode: 0 }),
    ).toEqual({
      status: 'PASSED',
      missing: [],
    });
    expect(
      checkVerdict(flags, ch, [user, root], {
        status: 'PASSED',
        output: `user: ${u}`,
        exitCode: 0,
      }),
    ).toEqual({ status: 'FAILED', missing: ['root'] });
  });

  it("never accepts another team's dynamic flag", () => {
    const foreign = flags.dynamicFlag(ch, 'user', '11111111-1111-4111-8111-111111111111');
    expect(
      checkVerdict(flags, ch, [user], { status: 'PASSED', output: foreign, exitCode: 0 }).status,
    ).toBe('FAILED');
  });

  it('an orchestrator ERROR stays ERROR whatever the output says', () => {
    const u = flags.dynamicFlag(ch, 'user', CHECKER_TEAM_ID);
    expect(
      checkVerdict(flags, ch, [user], { status: 'ERROR', output: u, exitCode: null }).status,
    ).toBe('ERROR');
  });
});
