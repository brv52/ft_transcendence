import { createHmac, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { RE2 } from 're2-wasm';
import { APP_SECRETS, type AppSecrets } from '../secrets/secrets.types';

export interface FlagConfig {
  id: string;
  slug: string;
  flagType: 'STATIC' | 'REGEX' | 'DYNAMIC';
  flagHash: string | null;
  flagRegex: string | null;
  flagPrefix: string;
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

/**
 * Flag validation (§12.2). Static flags are stored as HMAC-SHA256 with the Vault key, dynamic flags
 * are derived per (challenge, team) so a leaked flag identifies its owner team.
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

  dynamicFlag(ch: Pick<FlagConfig, 'id' | 'slug' | 'flagPrefix'>, teamId: string): string {
    const tag = createHmac('sha256', this.secrets.flagHmacKey)
      .update(`${ch.id}:${teamId}`)
      .digest('base64url')
      .slice(0, 24);
    return `${ch.flagPrefix}{${ch.slug.replace(/-/g, '_')}_${tag}}`;
  }

  check(ch: FlagConfig, submitted: string, teamId: string): boolean {
    const flag = submitted.trim();
    if (!flag || flag.length > MAX_FLAG) return false;
    switch (ch.flagType) {
      case 'STATIC':
        return !!ch.flagHash && safeEqual(this.hmac(flag), ch.flagHash);
      case 'REGEX':
        if (!ch.flagRegex) return false;
        try {
          return compileFlagRegex(ch.flagRegex).test(flag);
        } catch {
          return false;
        }
      case 'DYNAMIC':
        return safeEqual(flag, this.dynamicFlag(ch, teamId));
      default:
        return false;
    }
  }

  /** True if a wrong submission has the shape of this challenge's dynamic flags. */
  looksLikeDynamicFlag(ch: Pick<FlagConfig, 'slug' | 'flagPrefix'>, submitted: string): boolean {
    const flag = submitted.trim();
    const head = `${ch.flagPrefix}{${ch.slug.replace(/-/g, '_')}_`;
    return flag.startsWith(head) && flag.endsWith('}') && flag.length === head.length + 25;
  }

  /** Returns the team whose dynamic flag this is, among candidate teams (bounded set). */
  ownerOfDynamicFlag(
    ch: Pick<FlagConfig, 'id' | 'slug' | 'flagPrefix'>,
    submitted: string,
    candidateTeamIds: string[],
  ): string | null {
    const flag = submitted.trim();
    for (const teamId of candidateTeamIds) {
      if (safeEqual(flag, this.dynamicFlag(ch, teamId))) return teamId;
    }
    return null;
  }

  /** HMAC of a submission for storage (never the raw value). */
  submissionHash(submitted: string): string {
    return this.hmac(`submission:${submitted.trim()}`);
  }
}
