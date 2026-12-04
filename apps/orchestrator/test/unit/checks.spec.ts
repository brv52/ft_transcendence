import { CHECKER_TEAM_ID, INSTANCE_LABELS } from '@flaghub/shared';
import { CHECK_OUTPUT_MAX, CheckRunner, solverCommand } from '../../src/checks';
import { InstanceService } from '../../src/instances';
import {
  FakePorts,
  FakeRuntime,
  ID_A,
  labDeploy,
  profiles,
  silentLogger,
  singleDeploy,
} from './fakes';

const CHECK = ID_A;
const SOLVER = Buffer.from('print("FLAG{x}")\n').toString('base64');

function setup(ready = true) {
  const runtime = new FakeRuntime();
  const ports = new FakePorts();
  const instances = new InstanceService(
    runtime,
    ports,
    {
      blockEgress: true,
      probeHost: 'h',
      readyTimeoutMs: 1,
      labReadyTimeoutMs: 1,
      profiles,
      waitForPort: async () => ready,
    },
    silentLogger,
  );
  const hooks = { started: jest.fn(), detached: jest.fn() };
  instances.setHooks(hooks);
  let t = 1000;
  const runner = new CheckRunner(
    runtime,
    instances,
    {
      image: 'flaghub/attackbox:latest',
      profiles,
      limits: { memory: '256m', cpus: 0.5, pids: 128 },
      now: () => (t += 250),
    },
    silentLogger,
  );
  return { runtime, ports, runner, hooks };
}

const job = (over: Record<string, unknown> = {}) => ({
  kind: 'check',
  checkId: CHECK,
  challengeId: '99999999-9999-4999-8999-999999999999',
  slug: 'lab-test',
  deploy: labDeploy(),
  env: { FLAG_WEB: 'FLAG{w}' },
  expected: { web: 'FLAG{w}' },
  solver: SOLVER,
  timeoutSec: 60,
  ...over,
});

describe('CheckRunner', () => {
  it('deploys for the checker team, runs the solver on the entry-side networks, reports, cleans up', async () => {
    const { runtime, ports, runner, hooks } = setup();
    runtime.exitCodes.set(`fh-${CHECK}-solver`, 0);
    runtime.logText.set(`fh-${CHECK}-solver`, 'FLAG{w}\n');
    let solverNets: string[] = [];
    const wait = runtime.waitContainer.bind(runtime);
    runtime.waitContainer = async (id, ms) => {
      solverNets = runtime.netNamesOf(`fh-${CHECK}-solver`);
      expect(ms).toBe(70_000);
      return wait(id, ms);
    };

    const res = await runner.run(job());
    expect(res).toEqual({
      ok: true,
      kind: 'check',
      checkId: CHECK,
      status: 'PASSED',
      exitCode: 0,
      output: 'FLAG{w}\n',
      durationMs: expect.any(Number),
    });
    expect(res.durationMs).toBeGreaterThan(0);
    expect(solverNets).toEqual([`fh-${CHECK}-dmz`]); // internal networks only by pivoting
    expect(runtime.containers).toHaveLength(0);
    expect(runtime.networks).toHaveLength(0);
    expect(ports.owners.size).toBe(0);
    expect(hooks.started).not.toHaveBeenCalled(); // never joins a player attackbox
    const created = runtime.calls.filter((c) => c.startsWith('createContainer:'));
    expect(created.at(-1)).toBe(`createContainer:fh-${CHECK}-solver`);
  });

  it('passes the solver, targets and expected flags through the env with the attackbox profile', async () => {
    const { runtime, runner } = setup();
    let spec: unknown;
    const create = runtime.createContainer.bind(runtime);
    runtime.createContainer = async (s) => {
      if (s.name.endsWith('-solver')) spec = s;
      return create(s);
    };
    await runner.run(job());
    expect(spec).toMatchObject({
      image: 'flaghub/attackbox:latest',
      labels: {
        [INSTANCE_LABELS.id]: CHECK,
        [INSTANCE_LABELS.teamId]: CHECKER_TEAM_ID,
        [INSTANCE_LABELS.check]: CHECK,
      },
      env: {
        SOLVER_B64: SOLVER,
        TARGET_HOST: 'web',
        TARGET_PORTS: JSON.stringify([
          { host: 'web', port: 80, protocol: 'http', label: 'Portal' },
          { host: 'admin', port: 22, protocol: 'ssh', label: 'SSH' },
        ]),
        EXPECTED_FLAGS: '{"web":"FLAG{w}"}',
      },
      cmd: solverCommand(60),
      profile: { name: 'attackbox' },
    });
    expect(solverCommand(60)[2]).toContain('timeout -k 5 60 python3 /tmp/solve.py');
  });

  it('a non-zero exit is FAILED; output is capped to the last 64 KB', async () => {
    const { runtime, runner } = setup();
    runtime.exitCodes.set(`fh-${CHECK}-solver`, 3);
    runtime.logText.set(`fh-${CHECK}-solver`, 'x'.repeat(CHECK_OUTPUT_MAX + 10) + 'END');
    const res = await runner.run(job({ deploy: singleDeploy() }));
    expect(res).toMatchObject({ status: 'FAILED', exitCode: 3 });
    expect(res.output).toHaveLength(CHECK_OUTPUT_MAX);
    expect(res.output.endsWith('END')).toBe(true);
  });

  it('a solver that never exits is an ERROR (CHECK_TIMEOUT); everything is still removed', async () => {
    const { runtime, runner } = setup();
    runtime.exitCodes.set(`fh-${CHECK}-solver`, null);
    runtime.logText.set(`fh-${CHECK}-solver`, 'trying…');
    const res = await runner.run(job());
    expect(res).toMatchObject({ status: 'ERROR', exitCode: null });
    expect(res.output).toContain('CHECK_TIMEOUT');
    expect(runtime.containers).toHaveLength(0);
  });

  it('a deployment that fails is an ERROR naming the reason, with nothing left behind', async () => {
    const { runtime, runner } = setup(false);
    const res = await runner.run(job());
    expect(res.status).toBe('ERROR');
    expect(res.output).toMatch(/^deployment failed: NOT_READY/);
    expect(runtime.containers).toHaveLength(0);
    expect(runtime.networks).toHaveLength(0);
  });

  it('a solver container that cannot be created is an ERROR', async () => {
    const { runtime, runner } = setup();
    runtime.images.delete('flaghub/attackbox:latest');
    const create = runtime.createContainer.bind(runtime);
    runtime.createContainer = async (s) => {
      if (s.name.endsWith('-solver')) throw new Error('No such image: flaghub/attackbox:latest');
      return create(s);
    };
    const res = await runner.run(job());
    expect(res).toMatchObject({
      status: 'ERROR',
      output: expect.stringContaining('checker failed: No such image'),
    });
    expect(runtime.networks).toHaveLength(0);
  });

  it('refuses malformed jobs', async () => {
    const { runner } = setup();
    await expect(runner.run(job({ solver: '' }))).rejects.toThrow('INVALID_JOB: solver');
    await expect(runner.run(job({ deploy: { ...labDeploy(), privileged: true } }))).rejects.toThrow(
      'INVALID_JOB',
    );
    await expect(runner.run(null)).rejects.toThrow('INVALID_JOB: (root)');
  });
});
