import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { generateInviteCode } from './invite-code';
import {
  ALLOW_ADMIN,
  TeamCaptainGuard,
  TeamGuard,
  TeamMemberGuard,
  type TeamRequest,
} from './team.guards';
import type { Membership, TeamMembershipService } from './team-membership.service';

function ctx(user: TeamRequest['user'], params: Record<string, string> = {}, allowAdmin = false) {
  const req = { user, params, headers: {} } as unknown as TeamRequest;
  const handler = () => undefined;
  if (allowAdmin) Reflect.defineMetadata(ALLOW_ADMIN, true, handler);
  return {
    req,
    ctx: {
      getHandler: () => handler,
      getClass: () => class {},
      switchToHttp: () => ({ getRequest: () => req }),
    } as unknown as ExecutionContext,
  };
}
const player = { id: 'u1', role: 'PLAYER' as const, teamId: null, sv: 0 };
const admin = { ...player, id: 'a1', role: 'ADMIN' as const };

describe('team guards', () => {
  const find = jest.fn<Promise<Membership | null>, [string]>();
  const memberships = { find } as unknown as TeamMembershipService;

  describe('TeamGuard', () => {
    const g = new TeamGuard(memberships);
    it('attaches the membership from the DB (not the token)', async () => {
      find.mockResolvedValue({ teamId: 't1', role: 'MEMBER' });
      const c = ctx(player);
      await expect(g.canActivate(c.ctx)).resolves.toBe(true);
      expect(c.req.membership).toEqual({ teamId: 't1', role: 'MEMBER' });
      expect(find).toHaveBeenCalledWith('u1');
    });
    it('rejects users without a team (403) and guests (401)', async () => {
      find.mockResolvedValue(null);
      await expect(g.canActivate(ctx(player).ctx)).rejects.toMatchObject({ status: 403 });
      await expect(g.canActivate(ctx(undefined).ctx)).rejects.toMatchObject({ status: 401 });
    });
  });

  describe('TeamCaptainGuard', () => {
    const g = new TeamCaptainGuard(new Reflector(), memberships);
    it('allows the captain of the :id team', async () => {
      find.mockResolvedValue({ teamId: 't1', role: 'CAPTAIN' });
      await expect(g.canActivate(ctx(player, { id: 't1' }).ctx)).resolves.toBe(true);
    });
    it('rejects members, captains of other teams and users without a team', async () => {
      find.mockResolvedValue({ teamId: 't1', role: 'MEMBER' });
      await expect(g.canActivate(ctx(player, { id: 't1' }).ctx)).rejects.toThrow('Captain only');
      find.mockResolvedValue({ teamId: 't2', role: 'CAPTAIN' });
      await expect(g.canActivate(ctx(player, { id: 't1' }).ctx)).rejects.toThrow(
        'Not a member of this team',
      );
      find.mockResolvedValue(null);
      await expect(g.canActivate(ctx(player, { id: 't1' }).ctx)).rejects.toMatchObject({
        status: 403,
      });
      await expect(g.canActivate(ctx(undefined, { id: 't1' }).ctx)).rejects.toMatchObject({
        status: 401,
      });
    });
    it('lets admins through only on @AllowAdmin routes', async () => {
      find.mockResolvedValue(null);
      await expect(g.canActivate(ctx(admin, { id: 't1' }, true).ctx)).resolves.toBe(true);
      await expect(g.canActivate(ctx(admin, { id: 't1' }).ctx)).rejects.toMatchObject({
        status: 403,
      });
      await expect(g.canActivate(ctx(player, { id: 't1' }, true).ctx)).rejects.toMatchObject({
        status: 403,
      });
    });
  });

  describe('TeamMemberGuard', () => {
    const g = new TeamMemberGuard(new Reflector(), memberships);
    it('allows any member of the :id team, not outsiders', async () => {
      find.mockResolvedValue({ teamId: 't1', role: 'MEMBER' });
      await expect(g.canActivate(ctx(player, { id: 't1' }).ctx)).resolves.toBe(true);
      await expect(g.canActivate(ctx(player, { id: 't2' }).ctx)).rejects.toMatchObject({
        status: 403,
      });
    });
  });
});

describe('generateInviteCode', () => {
  it('produces unique 12-char base32 codes', () => {
    const codes = new Set(Array.from({ length: 200 }, () => generateInviteCode()));
    expect(codes.size).toBe(200);
    for (const c of codes) expect(c).toMatch(/^[A-Z2-7]{12}$/);
  });
});
