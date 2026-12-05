import type { ResourceLimits, SecurityName } from '@flaghub/shared';

/** Security profiles live in code (§B2); authors only pick `strict` or `machine`. */
export type ProfileName = SecurityName | 'attackbox';

export interface Profile {
  name: ProfileName;
  capAdd: string[];
  noNewPrivileges: boolean;
  /** OCI runtime; undefined = the daemon default (runc). */
  runtime?: string;
  limits: ResourceLimits;
  /** `/tmp` tmpfs options. */
  tmpfs: string;
  /** False: the profile ignores a challenge's readonlyRootfs. */
  allowReadonlyRootfs: boolean;
}

export const STRICT_CAPS = ['CHOWN', 'SETUID', 'SETGID', 'NET_BIND_SERVICE'];
// SYS_CHROOT lets sshd run its privilege-separation sandbox (machine boxes expose SSH); it only
// permits chroot(2), never host/namespace escape. NET_ADMIN, SYS_ADMIN and SYS_PTRACE stay out.
export const MACHINE_CAPS = [
  ...STRICT_CAPS,
  'DAC_OVERRIDE',
  'FOWNER',
  'KILL',
  'AUDIT_WRITE',
  'SYS_CHROOT',
];
/** NET_RAW for nmap SYN scans and ping; never NET_ADMIN (no route or firewall changes). */
export const ATTACKBOX_CAPS = [...STRICT_CAPS, 'NET_RAW'];

export interface SandboxSetting {
  /** `auto`: runsc when the daemon has it, else runc (degraded). */
  setting: 'auto' | 'runsc' | 'runc';
}

export interface Sandbox {
  runtime: 'runsc' | 'runc';
  degraded: boolean;
}

export class SandboxError extends Error {}

/** Picks the runtime for `machine` and `attackbox` containers from `docker info` runtimes. */
export function detectSandbox(available: string[], setting: SandboxSetting['setting']): Sandbox {
  const hasRunsc = available.includes('runsc');
  if (setting === 'runsc' && !hasRunsc)
    throw new SandboxError(
      'INSTANCE_MACHINE_RUNTIME=runsc but the Docker daemon has no runsc runtime (install gVisor or use auto)',
    );
  const runtime = setting === 'runc' || !hasRunsc ? 'runc' : 'runsc';
  return { runtime, degraded: runtime !== 'runsc' };
}

export interface ProfileConfig {
  machine: ResourceLimits;
  attackbox: ResourceLimits;
  sandbox: Sandbox;
}

/** The effective profile; `strict` limits come from the job (API configuration). */
export function profileFor(
  name: ProfileName,
  cfg: ProfileConfig,
  strictLimits: ResourceLimits,
): Profile {
  const sandboxed = cfg.sandbox.runtime === 'runsc' ? 'runsc' : undefined;
  switch (name) {
    case 'strict':
      return {
        name,
        capAdd: STRICT_CAPS,
        noNewPrivileges: true,
        limits: strictLimits,
        tmpfs: 'rw,noexec,nosuid,size=16m',
        allowReadonlyRootfs: true,
      };
    case 'machine':
      // SUID binaries and sudo must work: no no-new-privileges, an exec-able /tmp.
      return {
        name,
        capAdd: MACHINE_CAPS,
        noNewPrivileges: false,
        runtime: sandboxed,
        limits: cfg.machine,
        tmpfs: 'rw,exec,nosuid,size=64m',
        allowReadonlyRootfs: false,
      };
    case 'attackbox':
      // The attackbox always runs on runc, never gVisor: labs attach their networks to the box
      // while it is already running (§B5 auto-attach), and gVisor's netstack is fixed at sandbox
      // start — a hot-plugged interface never gets a route, so the box could not reach the lab.
      // It stays isolated by its dropped caps, internal-only networks and blocked egress regardless.
      return {
        name,
        capAdd: ATTACKBOX_CAPS,
        noNewPrivileges: false,
        limits: cfg.attackbox,
        tmpfs: 'rw,exec,nosuid,size=64m',
        allowReadonlyRootfs: false,
      };
  }
}
