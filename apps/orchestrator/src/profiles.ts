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

export interface Sandbox {
  /** The OCI runtime instances run on. Always `runc`; see the note on the `machine` profile. */
  runtime: 'runc';
  degraded: boolean;
}

export interface ProfileConfig {
  machine: ResourceLimits;
  attackbox: ResourceLimits;
}

/** The effective profile; `strict` limits come from the job (API configuration). */
export function profileFor(
  name: ProfileName,
  cfg: ProfileConfig,
  strictLimits: ResourceLimits,
): Profile {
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
      // Machines (and lab hosts) run on runc, never gVisor. gVisor's sentry silently ignores the
      // setuid bit on the overlay rootfs, so `sudo`/SUID privilege escalation — the core mechanic
      // of a boot2root machine — can never reach uid 0; and its netstack does not honour Docker's
      // embedded DNS (the 127.0.0.11 iptables DNAT), so a lab host cannot resolve its peers by name
      // and the intended multi-host pivot breaks. Both were proven against release-20261130.0.
      // Isolation still holds: dropped caps, internal-only networks, blocked egress, hard limits.
      // SUID and sudo need no no-new-privileges and an exec-able /tmp.
      return {
        name,
        capAdd: MACHINE_CAPS,
        noNewPrivileges: false,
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
