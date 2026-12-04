import { deployFromLegacy, normalizeDeploy } from '@flaghub/shared';
import {
  connectionString,
  deployOf,
  deploySummary,
  flagFormat,
  hasDeployment,
  instanceTypeOf,
  toEndpoints,
} from './deployment';

const lab = normalizeDeploy({
  kind: 'lab',
  networks: [{ name: 'dmz' }, { name: 'internal' }],
  hosts: [
    {
      name: 'web',
      image: 'flaghub/chal-lab-x-web',
      networks: ['dmz', 'internal'],
      entry: true,
      expose: [{ port: 80, protocol: 'http' }],
    },
    { name: 'db', image: 'flaghub/chal-lab-x-db', networks: ['internal'], security: 'machine' },
  ],
});

describe('deployment helpers', () => {
  it('summarizes a lab without images or networks', () => {
    const s = deploySummary({ deploySpec: lab, attackboxEnabled: true });
    expect(s).toEqual({
      kind: 'LAB',
      security: 'MACHINE',
      attackbox: true,
      hosts: [
        { name: 'web', entry: true, exposed: true },
        { name: 'db', entry: false, exposed: false },
      ],
    });
    expect(JSON.stringify(s)).not.toContain('flaghub/chal');
  });

  it('treats a missing or broken spec as no deployment', () => {
    for (const deploySpec of [null, {}, { kind: 'single' }]) {
      expect(hasDeployment(deployOf({ deploySpec }))).toBe(false);
      expect(deploySummary({ deploySpec, attackboxEnabled: false })).toMatchObject({
        kind: 'NONE',
        security: 'STRICT',
        hosts: [],
      });
      expect(instanceTypeOf({ deploySpec })).toBe('NONE');
    }
    const single = deployFromLegacy({
      instanceType: 'TCP',
      imageName: 'flaghub/chal-a-b:latest',
      internalPort: 1337,
    });
    expect(instanceTypeOf({ deploySpec: single })).toBe('TCP');
    expect(deploySummary({ deploySpec: single, attackboxEnabled: false }).kind).toBe('SINGLE');
  });

  it('builds connection strings per protocol', () => {
    expect(connectionString({ protocol: 'http', port: 40001 }, 'h')).toBe('http://h:40001');
    expect(connectionString({ protocol: 'tcp', port: 40001 }, 'h')).toBe('nc h 40001');
    expect(connectionString({ protocol: 'ssh', port: 40002, user: 'keeper' }, 'h')).toBe(
      'ssh keeper@h -p 40002',
    );
    expect(connectionString({ protocol: 'ssh', port: 40002 }, 'h')).toBe('ssh h -p 40002');
  });

  it('maps stored endpoints and drops garbage', () => {
    const eps = toEndpoints(
      [
        { hostName: 'main', port: 40001, internalPort: 80, protocol: 'http', label: 'Web' },
        {
          hostName: 'main',
          port: 40002,
          internalPort: 22,
          protocol: 'ssh',
          label: 'SSH',
          user: 'k',
        },
        { hostName: 'x', port: 'nope', protocol: 'http' },
        { hostName: 'x', port: 1, protocol: 'ftp' },
        null,
      ],
      'localhost',
    );
    expect(eps).toEqual([
      expect.objectContaining({ port: 40001, connection: 'http://localhost:40001', label: 'Web' }),
      expect.objectContaining({ user: 'k', connection: 'ssh k@localhost -p 40002' }),
    ]);
    expect(eps[0]).not.toHaveProperty('internalPort');
    expect(toEndpoints('x', 'h')).toEqual([]);
    expect(toEndpoints([{ hostName: 'a', port: 1, protocol: 'tcp' }], 'h')[0]!.label).toBe('TCP');
  });

  it('shows the flag format only with a dynamic flag', () => {
    expect(flagFormat('CTF', [{ type: 'STATIC' }, { type: 'DYNAMIC' }])).toBe('CTF{...}');
    expect(flagFormat('CTF', [{ type: 'REGEX' }])).toBeNull();
  });
});
