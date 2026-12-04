import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import {
  deployFromLegacy,
  deployImages,
  deploySecurity,
  DeploySpec,
  entryHost,
  legacyInstanceConfig,
  legacyInstanceType,
  NO_DEPLOY,
  normalizeDeploy,
  readDeploy,
} from '../src';

type DeploySpecInput = z.input<typeof DeploySpec>;
const spec = <T extends DeploySpecInput>(v: T): T => v;

const lab = spec({
  kind: 'lab',
  security: 'machine',
  ttl: 3600,
  attackbox: true,
  networks: [{ name: 'dmz' }, { name: 'internal' }],
  hosts: [
    {
      name: 'web',
      image: 'flaghub/chal-lab-corp-breach-web',
      networks: ['dmz', 'internal'],
      entry: true,
      expose: [{ port: 80, protocol: 'http', label: 'Corp portal' }],
    },
    { name: 'db', image: 'flaghub/chal-lab-corp-breach-db', networks: ['internal'] },
    {
      name: 'admin',
      image: 'flaghub/chal-lab-corp-breach-admin',
      networks: ['internal'],
      security: 'machine',
    },
  ],
});

const single = spec({
  kind: 'single',
  security: 'machine',
  hosts: [
    {
      name: 'main',
      image: 'flaghub/chal-machine-lighthouse',
      expose: [
        { port: 80, protocol: 'http', label: 'Lighthouse panel' },
        { port: 22, protocol: 'ssh', user: 'keeper' },
      ],
    },
  ],
});

const issues = (v: unknown) =>
  (DeploySpec.safeParse(v).error?.issues ?? []).map((i) => `${i.path.join('.')}: ${i.message}`);
// Fixtures are edited per test to build invalid specs.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const clone = (v: DeploySpecInput): any => JSON.parse(JSON.stringify(v));

describe('DeploySpec', () => {
  it('accepts the §16.1 lab and single examples', () => {
    expect(issues(lab)).toEqual([]);
    expect(issues(single)).toEqual([]);
    expect(issues({ kind: 'none' })).toEqual([]);
  });

  it('rejects hosts, networks or an attackbox on a challenge without deployment', () => {
    expect(issues({ kind: 'none', hosts: single.hosts })).toEqual([
      'hosts: A challenge without deployment has no hosts',
    ]);
    expect(issues({ kind: 'none', attackbox: true })[0]).toMatch(/^attackbox/);
    expect(issues({ kind: 'none', networks: [{ name: 'x' }] })[0]).toMatch(/^networks/);
  });

  it('single: exactly one exposed host on the implicit default network', () => {
    expect(
      issues({ ...single, hosts: [...single.hosts, { ...single.hosts[0], name: 'b' }] }),
    ).toContain('hosts: A single deployment has exactly one host');
    expect(issues({ ...single, hosts: [{ name: 'm', image: 'flaghub/chal-x' }] })).toContain(
      'hosts.0.expose: Expose at least one port',
    );
    expect(issues({ ...single, networks: [{ name: 'dmz' }] })[0]).toMatch(/^networks/);
    const h = clone(single);
    (h.hosts[0] as { networks?: string[] }).networks = ['dmz'];
    expect(issues(h)[0]).toMatch(/^hosts\.0\.networks/);
    expect(issues({ ...single, hosts: [{ ...single.hosts[0], entry: false }] })[0]).toMatch(
      /entry/,
    );
  });

  it('lab: declared networks, one exposed entry, 2–5 hosts', () => {
    expect(issues({ ...lab, networks: undefined })).toContain(
      'networks: A lab declares its networks',
    );
    expect(issues({ ...lab, hosts: [lab.hosts[0]] })[0]).toMatch(/2–5 hosts/);
    const noEntry = clone(lab);
    (noEntry.hosts[0] as { entry?: boolean }).entry = false;
    expect(issues(noEntry)).toContain('hosts: A lab has exactly one entry host');
    const twoEntries = clone(lab);
    (twoEntries.hosts[1] as { entry?: boolean }).entry = true;
    expect(issues(twoEntries)).toContain('hosts: A lab has exactly one entry host');
    const unknownNet = clone(lab);
    (unknownNet.hosts[1] as { networks: string[] }).networks = ['nowhere'];
    expect(issues(unknownNet)).toContain('hosts.1.networks.0: Unknown network "nowhere"');
    const noNets = clone(lab);
    delete (noNets.hosts[2] as { networks?: string[] }).networks;
    expect(issues(noNets)).toContain('hosts.2.networks: Required in a lab');
    const hidden = clone(lab);
    delete (hidden.hosts[0] as { expose?: unknown }).expose;
    expect(issues(hidden)).toContain('hosts.0.expose: The entry host must expose a port');
  });

  it('rejects duplicates, too many ports, misplaced ssh users and foreign images', () => {
    const dupHost = clone(lab);
    dupHost.hosts[2].name = 'db' as never;
    expect(issues(dupHost)).toContain('hosts.2.name: Duplicate host name');
    expect(issues({ ...lab, networks: [{ name: 'dmz' }, { name: 'dmz' }] })).toContain(
      'networks.1.name: Duplicate network',
    );
    const many = clone(single);
    many.hosts[0].expose = [80, 22, 8080, 9000].map((port) => ({ port, protocol: 'tcp' })) as never;
    expect(issues(many).join()).toMatch(/expose|exposed ports/);
    const dupPort = clone(single);
    dupPort.hosts[0].expose[1].port = 80 as never;
    expect(issues(dupPort)).toContain('hosts.0.expose.1.port: Duplicate port');
    const httpUser = clone(single);
    (httpUser.hosts[0].expose[0] as { user?: string }).user = 'root';
    expect(issues(httpUser)).toContain('hosts.0.expose.0.user: Only ssh endpoints have a user');
    for (const image of ['alpine', 'flaghub/api:local', 'evil.io/flaghub/chal-x', 'flaghub/chal-X'])
      expect(issues({ ...single, hosts: [{ ...single.hosts[0], image }] }).length).toBeGreaterThan(
        0,
      );
    expect(issues({ ...single, privileged: true }).length).toBeGreaterThan(0);
  });

  it('attackbox networks must be entry host networks', () => {
    expect(issues({ ...lab, attackboxNetworks: ['internal'] })).toEqual([]);
    expect(
      issues({
        ...lab,
        networks: [...lab.networks, { name: 'mgmt' }],
        attackboxNetworks: ['mgmt'],
      }),
    ).toContain('attackboxNetworks.0: Must be one of the entry host networks');
    expect(issues({ ...single, attackboxNetworks: ['dmz'] })[0]).toMatch(/^attackboxNetworks/);
  });
});

describe('normalizeDeploy', () => {
  it('expands a lab: tags, entry, per-host security, attackbox networks', () => {
    const n = normalizeDeploy(lab);
    expect(n.networks).toEqual(['dmz', 'internal']);
    expect(n.attackboxNetworks).toEqual(['dmz']);
    expect(n.hosts.map((h) => [h.name, h.image, h.entry, h.security])).toEqual([
      ['web', 'flaghub/chal-lab-corp-breach-web:latest', true, 'machine'],
      ['db', 'flaghub/chal-lab-corp-breach-db:latest', false, 'machine'],
      ['admin', 'flaghub/chal-lab-corp-breach-admin:latest', false, 'machine'],
    ]);
    expect(entryHost(n)?.name).toBe('web');
    expect(deployImages(n)).toHaveLength(3);
    expect(deploySecurity(n)).toBe('machine');
  });

  it('expands a single deployment with default labels and the default network', () => {
    const n = normalizeDeploy(single);
    expect(n.networks).toEqual(['default']);
    expect(n.attackboxNetworks).toEqual(['default']);
    expect(n.hosts[0]).toMatchObject({ networks: ['default'], entry: true, readonlyRootfs: false });
    expect(n.hosts[0]!.expose).toEqual([
      { port: 80, protocol: 'http', label: 'Lighthouse panel' },
      { port: 22, protocol: 'ssh', label: 'SSH', user: 'keeper' },
    ]);
    expect(n.ttl).toBeNull();
  });

  it('applies readonlyRootfs to strict hosts only', () => {
    const mixed = normalizeDeploy({
      ...lab,
      security: 'strict',
      readonlyRootfs: true,
    });
    expect(mixed.hosts.map((h) => [h.name, h.readonlyRootfs])).toEqual([
      ['web', true],
      ['db', true],
      ['admin', false],
    ]);
    expect(deploySecurity(mixed)).toBe('machine');
  });

  it('throws on invalid input (callers validate first)', () => {
    expect(() => normalizeDeploy({ kind: 'lab' } as never)).toThrow();
  });
});

describe('v1 compatibility', () => {
  it('converts the v1 instance block into a single deployment named main', () => {
    const n = deployFromLegacy({
      instanceType: 'TCP',
      imageName: 'flaghub/chal-pwn-bof-basic:latest',
      internalPort: 1337,
      instanceTtlSec: 1800,
      readonlyRootfs: true,
    });
    expect(n).toMatchObject({ kind: 'single', ttl: 1800, security: 'strict' });
    expect(n.hosts[0]).toMatchObject({
      name: 'main',
      readonlyRootfs: true,
      expose: [{ port: 1337, protocol: 'tcp', label: 'Service' }],
    });
    expect(legacyInstanceType(n)).toBe('TCP');
    expect(legacyInstanceConfig(n)).toEqual({
      instanceType: 'TCP',
      imageName: 'flaghub/chal-pwn-bof-basic:latest',
      internalPort: 1337,
      instanceTtlSec: 1800,
      readonlyRootfs: true,
    });
  });

  it('NONE or incomplete v1 configs mean no deployment', () => {
    expect(deployFromLegacy({ instanceType: 'NONE' })).toEqual(NO_DEPLOY);
    expect(deployFromLegacy({ instanceType: 'HTTP', imageName: null, internalPort: 80 })).toEqual(
      NO_DEPLOY,
    );
    expect(legacyInstanceType(NO_DEPLOY)).toBe('NONE');
    expect(legacyInstanceConfig(normalizeDeploy(lab)).imageName).toBeNull();
    expect(legacyInstanceType(normalizeDeploy(lab))).toBe('HTTP');
  });

  it('readDeploy never throws on stored garbage', () => {
    expect(readDeploy(null)).toEqual(NO_DEPLOY);
    expect(readDeploy({ kind: 'single' })).toEqual(NO_DEPLOY);
    const n = normalizeDeploy(single);
    expect(readDeploy(JSON.parse(JSON.stringify(n)))).toEqual(n);
  });
});
