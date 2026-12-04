import { SetMetadata } from '@nestjs/common';
import { AUTH } from '@flaghub/shared';
import type { Request } from 'express';

export interface RateLimitRule {
  /** Short name used in the Redis key and logs, e.g. "auth". */
  name: string;
  limit: number;
  windowSec: number;
  /** What the counter is keyed on. `team` falls back to the user, then the IP. */
  by: 'ip' | 'user' | 'team';
  /** Optional route param that further scopes the counter (e.g. the challenge id). */
  param?: string;
  /** Requests for which the rule does not apply (still subject to the global limit). */
  unless?: (req: Request) => boolean;
}

export const RATE_LIMIT_RULES = 'flaghub:rateLimitRules';
export const SKIP_RATE_LIMIT = 'flaghub:skipRateLimit';

/** Adds route-specific limits (the global per-IP limit still applies). */
export const RateLimit = (...rules: RateLimitRule[]) => SetMetadata(RATE_LIMIT_RULES, rules);

/** Excludes a route from every limit (health probes). */
export const SkipRateLimit = () => SetMetadata(SKIP_RATE_LIMIT, true);

/** Spec §10.1 limits. */
export const LIMITS = {
  global: { name: 'global', limit: 300, windowSec: 60, by: 'ip' },
  auth: { name: 'auth', limit: 10, windowSec: 60, by: 'ip' },
  // A refresh without the cookie is a guest probe answered with 204 and no DB work: it must not
  // spend the budget of logged-in users sharing the IP (campus NAT).
  refresh: {
    name: 'refresh',
    limit: 30,
    windowSec: 60,
    by: 'ip',
    unless: (req) =>
      !(req.cookies as Record<string, unknown> | undefined)?.[AUTH.refreshCookieName],
  },
  submit: { name: 'submit', limit: 10, windowSec: 60, by: 'team', param: 'id' },
  instanceStart: { name: 'instance-start', limit: 5, windowSec: 60, by: 'team' },
  attackboxStart: { name: 'attackbox-start', limit: 5, windowSec: 60, by: 'team' },
  terminalTicket: { name: 'terminal-ticket', limit: 10, windowSec: 60, by: 'user' },
} as const satisfies Record<string, RateLimitRule>;
