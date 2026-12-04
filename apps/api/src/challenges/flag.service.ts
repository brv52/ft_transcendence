import { createHmac, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { DEFAULT_FLAG_NAME } from '@flaghub/shared';
import { RE2 } from 're2-wasm';
import { APP_SECRETS, type AppSecrets } from '../secrets/secrets.types';

/** The challenge fields dynamic flags derive from. */
export interface FlagChallenge {
  id: string;
  slug: string;
  flagPrefix: string;
}

/** One ChallengeFlag row, as far as validation is concerned. */
export interface FlagRule {
  name: string;
  type: 'STATIC' | 'REGEX' | 'DYNAMIC';
  hash: string | null;
  regex: string | null;
  envVar?: string | null;
}

const MAX_FLAG = 256;

/** Constant-time string comparison (length leak only). */
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

/** Compiles with RE2 (linear time, no backreferences/lookaround) or throws. */
export function compileFlagRegex(source: string): RE2 {
  return new RE2(source, 'u');
}

export function isValidFlagRegex(source: string): boolean {
  try {
    compileFlagRegex(source);
    return true;
  } catch {
    return false;
  }
}

const slugPart = (slug: string) => slug.replace(/-/g, '_');

/**
 * Flag validation (§12.2). Static flags are stored as HMAC-SHA256 with the Vault key; dynamic flags
 * are derived per (challenge, flag, team) so a leaked flag identifies its owner team. The flag
 * named `flag` keeps the v1 derivation, so single-flag challenges are unchanged by v2.
 */
@Injectable()
export class FlagService {
  constructor(@Inject(APP_SECRETS) private readonly secrets: AppSecrets) {}

  hmac(value: string): string {
    return createHmac('sha256', this.secrets.flagHmacKey).update(value).digest('hex');
  }

  /** Stored form of a STATIC flag. */
  hashStatic(flag: string): string {
    return this.hmac(flag.trim());
  }

  dynamicFlag(ch: FlagChallenge, flagName: string, teamId: string): string {
    const legacy = flagName === DEFAULT_FLAG_NAME;
    const tag = createHmac('sha256', this.secrets.flagHmacKey)
      .update(legacy ? `${ch.id}:${teamId}` : `${ch.id}:${flagName}:${teamId}`)
      .digest('base64url')
      .slice(0, 24);
    const head = legacy ? slugPart(ch.slug) : `${slugPart(ch.slug)}_${flagName}`;
    return `${ch.flagPrefix}{${head}_${tag}}`;
  }

  /** Environment of a deployment: every dynamic flag under its env var (§13.4). */
  flagEnv(ch: FlagChallenge, flags: readonly FlagRule[], teamId: string): Record<string, string> {
    const env: Record<string, string> = {};
    for (const f of flags) {
      if (f.type === 'DYNAMIC' && f.envVar) env[f.envVar] = this.dynamicFlag(ch, f.name, teamId);
    }
    return env;
  }

  matches(ch: FlagChallenge, flag: FlagRule, submitted: string, teamId: string): boolean {
    const value = submitted.trim();
    if (!value || value.length > MAX_FLAG) return false;
    switch (flag.type) {
      case 'STATIC':
        return !!flag.hash && safeEqual(this.hmac(value), flag.hash);
      case 'REGEX':
        if (!flag.regex) return false;
        try {
          return compileFlagRegex(flag.regex).test(value);
        } catch {
          return false;
        }
      case 'DYNAMIC':
        return safeEqual(value, this.dynamicFlag(ch, flag.name, teamId));
      default:
        return false;
    }
  }

  /**
   * The first flag (in the given order) the value matches. Every candidate is checked, so the time
   * taken does not depend on which flag matched.
   */
  firstMatch<T extends FlagRule>(
    ch: FlagChallenge,
    flags: readonly T[],
    submitted: string,
    teamId: string,
  ): T | null {
    let found: T | null = null;
    for (const f of flags) {
      if (this.matches(ch, f, submitted, teamId) && !found) found = f;
    }
    return found;
  }

  /** True if a wrong submission has the shape of this flag's dynamic values. */
  looksLikeDynamicFlag(ch: FlagChallenge, flagName: string, submitted: string): boolean {
    const value = submitted.trim();
    const head =
      flagName === DEFAULT_FLAG_NAME
        ? `${ch.flagPrefix}{${slugPart(ch.slug)}_`
        : `${ch.flagPrefix}{${slugPart(ch.slug)}_${flagName}_`;
    return value.startsWith(head) && value.endsWith('}') && value.length === head.length + 25;
  }

  /** Returns the team whose dynamic flag this is, among candidate teams (bounded set). */
  ownerOfDynamicFlag(
    ch: FlagChallenge,
    flagName: string,
    submitted: string,
    candidateTeamIds: string[],
  ): string | null {
    const value = submitted.trim();
    for (const teamId of candidateTeamIds) {
      if (safeEqual(value, this.dynamicFlag(ch, flagName, teamId))) return teamId;
    }
    return null;
  }

  /** HMAC of a submission for storage (never the raw value). */
  submissionHash(submitted: string): string {
    return this.hmac(`submission:${submitted.trim()}`);
  }
}
