import {
  ATTACKBOX_CAPS,
  detectSandbox,
  MACHINE_CAPS,
  profileFor,
  SandboxError,
  STRICT_CAPS,
} from '../../src/profiles';
import { profiles } from './fakes';

const strictLimits = { memory: '256m', cpus: 0.5, pids: 128 };

describe('detectSandbox', () => {
  it('auto picks runsc when the daemon has it, else runc (degraded)', () => {
    expect(detectSandbox(['runc', 'runsc'], 'auto')).toEqual({ runtime: 'runsc', degraded: false });
    expect(detectSandbox(['runc'], 'auto')).toEqual({ runtime: 'runc', degraded: true });
  });
  it('runc on purpose is still reported degraded; runsc without gVisor is a boot error', () => {
    expect(detectSandbox(['runc', 'runsc'], 'runc')).toEqual({ runtime: 'runc', degraded: true });
    expect(detectSandbox(['runsc'], 'runsc')).toEqual({ runtime: 'runsc', degraded: false });
    expect(() => detectSandbox(['runc'], 'runsc')).toThrow(SandboxError);
  });
});

describe('profileFor', () => {
  const sandboxed = { ...profiles, sandbox: { runtime: 'runsc' as const, degraded: false } };

  it('strict: no-new-privileges, minimal caps, job limits, noexec /tmp, default runtime', () => {
    const p = profileFor('strict', sandboxed, strictLimits);
    expect(p).toEqual({
      name: 'strict',
      capAdd: STRICT_CAPS,
      noNewPrivileges: true,
      limits: strictLimits,
      tmpfs: 'rw,noexec,nosuid,size=16m',
      allowReadonlyRootfs: true,
    });
    expect(p.runtime).toBeUndefined();
  });

  it('machine: SUID works, extra caps, machine limits, exec /tmp, gVisor when present', () => {
    expect(profileFor('machine', sandboxed, strictLimits)).toMatchObject({
      capAdd: MACHINE_CAPS,
      noNewPrivileges: false,
      runtime: 'runsc',
      limits: { memory: '512m', cpus: 1, pids: 256 },
      tmpfs: 'rw,exec,nosuid,size=64m',
      allowReadonlyRootfs: false,
    });
    expect(profileFor('machine', profiles, strictLimits).runtime).toBeUndefined();
    // sshd's privilege separation needs chroot(2); machine boxes expose SSH.
    expect(MACHINE_CAPS).toContain('SYS_CHROOT');
  });

  it('attackbox: NET_RAW but never NET_ADMIN or SYS_ADMIN', () => {
    const p = profileFor('attackbox', sandboxed, strictLimits);
    expect(p.capAdd).toEqual(ATTACKBOX_CAPS);
    expect(p.capAdd).toContain('NET_RAW');
    expect(p.capAdd).not.toContain('SYS_CHROOT');
    for (const cap of ['NET_ADMIN', 'SYS_ADMIN', 'SYS_PTRACE']) {
      expect(p.capAdd).not.toContain(cap);
      expect(MACHINE_CAPS).not.toContain(cap);
    }
    // Never gVisor, even when it is available: labs hot-attach their networks to the running box
    // and gVisor's netstack cannot pick up a hot-plugged interface.
    expect(p.runtime).toBeUndefined();
  });
});
