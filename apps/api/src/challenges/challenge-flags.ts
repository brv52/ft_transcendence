import {
  defaultEnvVar,
  type FlagSpec,
  type NormalizedDeploy,
  type SecurityProfile,
} from '@flaghub/shared';
import type { ChallengeFlag, Prisma } from '@prisma/client';
import type { FlagService } from './flag.service';
import { isValidFlagRegex } from './flag.service';

export const FLAG_ORDER = [
  { order: 'asc' },
  { createdAt: 'asc' },
] as Prisma.ChallengeFlagOrderByWithRelationInput[];

/** A FlagSpec → ChallengeFlag columns (a STATIC value is hashed here and never stored). */
export function flagRowData(spec: FlagSpec, flags: FlagService) {
  return {
    name: spec.name,
    label: spec.label,
    order: spec.order,
    type: spec.type,
    hash: spec.type === 'STATIC' && spec.value ? flags.hashStatic(spec.value) : null,
    regex: spec.type === 'REGEX' ? (spec.regex ?? null) : null,
    envVar: spec.type === 'DYNAMIC' ? (spec.envVar ?? defaultEnvVar(spec.name)) : null,
    scoringType: spec.scoringType,
    initialValue: spec.initialValue,
    minimumValue: spec.scoringType === 'STATIC' ? spec.initialValue : spec.minimumValue,
    decay: spec.decay,
  };
}

/** Problems with one stored (merged) flag: what the DB must never hold. */
export function storedFlagIssues(
  f: Pick<ChallengeFlag, 'type' | 'hash' | 'regex' | 'envVar' | 'initialValue' | 'minimumValue'> & {
    scoringType: string;
  },
): { path: string[]; message: string }[] {
  const issues: { path: string[]; message: string }[] = [];
  if (f.scoringType !== 'STATIC' && f.minimumValue > f.initialValue)
    issues.push({ path: ['minimumValue'], message: 'Must be ≤ initialValue' });
  if (f.type === 'STATIC' && !f.hash)
    issues.push({ path: ['value'], message: 'Required for STATIC flags' });
  if (f.type === 'REGEX' && (!f.regex || !isValidFlagRegex(f.regex)))
    issues.push({
      path: ['regex'],
      message: 'Invalid or unsupported regular expression (RE2 syntax)',
    });
  if (f.type === 'DYNAMIC' && !f.envVar)
    issues.push({ path: ['envVar'], message: 'Required for DYNAMIC flags' });
  return issues;
}

/** Challenge columns that mirror a normalized deployment. */
export function deployColumns(d: NormalizedDeploy) {
  const security: SecurityProfile = d.hosts.some((h) => h.security === 'machine')
    ? 'MACHINE'
    : 'STRICT';
  return {
    deployKind:
      d.kind === 'lab'
        ? ('LAB' as const)
        : d.kind === 'single'
          ? ('SINGLE' as const)
          : ('NONE' as const),
    security,
    attackboxEnabled: d.kind !== 'none' && d.attackbox,
    ttlSec: d.ttl,
    deploySpec: d as unknown as Prisma.InputJsonValue,
    readonlyRootfs: d.hosts.length > 0 && d.hosts.every((h) => h.readonlyRootfs),
  };
}

/**
 * True when the v1 single-host fields (instanceType/imageName/internalPort/instanceTtlSec) can
 * describe the deployment exactly: none, or one strict host with one exposed port, no attackbox.
 */
export function isLegacyDeploy(d: NormalizedDeploy): boolean {
  if (d.kind === 'none') return true;
  if (d.kind !== 'single' || d.attackbox || d.hosts.length !== 1) return false;
  const h = d.hosts[0]!;
  return h.security === 'strict' && h.expose.length === 1 && h.expose[0]!.protocol !== 'ssh';
}
