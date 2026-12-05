import { ATTACKBOX_CAPS, MACHINE_CAPS, profileFor, STRICT_CAPS } from '../../src/profiles';
import { profiles } from './fakes';

const strictLimits = { memory: '256m', cpus: 0.5, pids: 128 };

describe('profileFor', () => {
  it('strict: no-new-privileges, minimal caps, job limits, noexec /tmp, default runtime', () => {
    const p = profileFor('strict', profiles, strictLimits);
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

  it('machine: SUID works, extra caps, machine limits, exec /tmp, always runc (never gVisor)', () => {
    const p = profileFor('machine', profiles, strictLimits);
    expect(p).toMatchObject({
      capAdd: MACHINE_CAPS,
      noNewPrivileges: false,
      limits: { memory: '512m', cpus: 1, pids: 256 },
      tmpfs: 'rw,exec,nosuid,size=64m',
      allowReadonlyRootfs: false,
    });
    // runc (the daemon default): gVisor drops the setuid bit SUID/sudo privesc needs and breaks
    // the embedded DNS multi-host labs pivot through.
    expect(p.runtime).toBeUndefined();
    // sshd's privilege separation needs chroot(2); machine boxes expose SSH.
    expect(MACHINE_CAPS).toContain('SYS_CHROOT');
  });

  it('attackbox: NET_RAW but never NET_ADMIN or SYS_ADMIN, always runc', () => {
    const p = profileFor('attackbox', profiles, strictLimits);
    expect(p.capAdd).toEqual(ATTACKBOX_CAPS);
    expect(p.capAdd).toContain('NET_RAW');
    expect(p.capAdd).not.toContain('SYS_CHROOT');
    for (const cap of ['NET_ADMIN', 'SYS_ADMIN', 'SYS_PTRACE']) {
      expect(p.capAdd).not.toContain(cap);
      expect(MACHINE_CAPS).not.toContain(cap);
    }
    expect(p.runtime).toBeUndefined();
  });
});
