import {
  containerCreateOptions,
  demuxLogs,
  dockerOptions,
  networkCreateOptions,
  parseBytes,
} from '../../src/docker-runtime';
import { profileFor } from '../../src/profiles';
import { profiles } from './fakes';

const base = {
  name: 'fh-x-web',
  image: 'flaghub/chal-web:latest',
  hostname: 'web',
  labels: { a: 'b' },
  env: { FLAG: 'F{1}' },
  network: { id: 'net1', aliases: ['web'] },
  ports: [{ internal: 80, host: 40000 }],
  readonlyRootfs: true,
};
const strictLimits = { memory: '256m', cpus: 0.5, pids: 128 };

describe('containerCreateOptions', () => {
  it('strict: caps dropped, no-new-privileges, read-only root, noexec /tmp, ports, network alias', () => {
    const o = containerCreateOptions({
      ...base,
      profile: profileFor('strict', profiles, strictLimits),
    });
    expect(o).toMatchObject({
      name: 'fh-x-web',
      Hostname: 'web',
      Env: ['FLAG=F{1}'],
      ExposedPorts: { '80/tcp': {} },
      HostConfig: {
        NetworkMode: 'net1',
        PortBindings: { '80/tcp': [{ HostIp: '0.0.0.0', HostPort: '40000' }] },
        Memory: 256 * 1024 ** 2,
        MemorySwap: 256 * 1024 ** 2,
        NanoCpus: 5e8,
        PidsLimit: 128,
        CapDrop: ['ALL'],
        SecurityOpt: ['no-new-privileges:true'],
        ReadonlyRootfs: true,
        Tmpfs: { '/tmp': 'rw,noexec,nosuid,size=16m' },
        Privileged: false,
      },
      NetworkingConfig: { EndpointsConfig: { net1: { Aliases: ['web'] } } },
    });
    expect(o.HostConfig).not.toHaveProperty('Runtime');
    expect(o).not.toHaveProperty('Cmd');
  });

  it('machine: runc (no Runtime), no no-new-privileges, writable root', () => {
    const o = containerCreateOptions({
      ...base,
      profile: profileFor('machine', profiles, strictLimits),
      cmd: ['sh', '-c', 'x'],
    });
    expect(o.HostConfig).toMatchObject({
      SecurityOpt: [],
      ReadonlyRootfs: false,
      PidsLimit: 256,
    });
    // runc, the daemon default: never gVisor (it drops setuid and breaks the labs' embedded DNS).
    expect(o.HostConfig).not.toHaveProperty('Runtime');
    expect(o.Cmd).toEqual(['sh', '-c', 'x']);
    expect(o.HostConfig!.CapAdd).toContain('DAC_OVERRIDE');
  });
});

describe('networkCreateOptions', () => {
  it('bridge with ICC on and masquerade off when egress is blocked', () => {
    expect(
      networkCreateOptions({ name: 'n', labels: {}, internal: true, blockEgress: true }),
    ).toMatchObject({
      Driver: 'bridge',
      Internal: true,
      Options: {
        'com.docker.network.bridge.enable_ip_masquerade': 'false',
        'com.docker.network.bridge.enable_icc': 'true',
      },
    });
    expect(
      networkCreateOptions({ name: 'n', labels: {}, internal: false, blockEgress: false }).Options![
        'com.docker.network.bridge.enable_ip_masquerade'
      ],
    ).toBe('true');
  });
});

describe('demuxLogs', () => {
  const frame = (type: number, text: string) => {
    const body = Buffer.from(text);
    const h = Buffer.alloc(8);
    h[0] = type;
    h.writeUInt32BE(body.length, 4);
    return Buffer.concat([h, body]);
  };
  it('joins stdout and stderr frames; plain text passes through', () => {
    expect(demuxLogs(Buffer.concat([frame(1, 'out\n'), frame(2, 'err\n')]))).toBe('out\nerr\n');
    expect(demuxLogs(Buffer.from('plain tty output\n'))).toBe('plain tty output\n');
    expect(demuxLogs(Buffer.from('abc'))).toBe('abc');
    expect(demuxLogs(Buffer.alloc(0))).toBe('');
  });
});

describe('parseBytes / dockerOptions', () => {
  it('parses sizes and refuses garbage', () => {
    expect(parseBytes('512k')).toBe(512 * 1024);
    expect(parseBytes('1G')).toBe(1024 ** 3);
    expect(() => parseBytes('12')).toThrow('Invalid memory size');
  });
  it('supports the socket proxy and unix sockets', () => {
    expect(dockerOptions('tcp://docker-proxy:2375')).toEqual({
      host: 'docker-proxy',
      port: 2375,
      protocol: 'http',
    });
    expect(dockerOptions('tcp://p')).toMatchObject({ port: 2375 });
    expect(dockerOptions('unix:///var/run/docker.sock')).toEqual({
      socketPath: '/var/run/docker.sock',
    });
  });
});
