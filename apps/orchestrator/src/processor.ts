import { InstanceJob, type InstanceJobResult } from '@flaghub/shared';
import type { AttackboxService } from './attackboxes';
import type { InstanceService } from './instances';
import type { ContainerRuntime } from './runtime';

/** The images authors may deploy: only `flaghub/chal-*`. */
export const CHALLENGE_IMAGE_PREFIX = 'flaghub/chal-';

export interface ProcessorDeps {
  instances: InstanceService;
  attackboxes: AttackboxService;
  runtime: ContainerRuntime;
}

/**
 * BullMQ processor for the `instances` queue: validates the payload against the shared contract
 * (a malformed or tampered job never reaches Docker), then dispatches. Thrown errors become the
 * job's failure reason, which the API reads from QueueEvents.
 */
export function createProcessor({ instances, attackboxes, runtime }: ProcessorDeps) {
  return async (job: { data: unknown }): Promise<InstanceJobResult> => {
    const parsed = InstanceJob.safeParse(job.data);
    if (!parsed.success) {
      throw new Error(
        `INVALID_JOB: ${parsed.error.issues.map((i) => i.path.join('.') || '(root)').join(', ')}`,
      );
    }
    const data = parsed.data;
    switch (data.kind) {
      case 'start':
        return instances.start(data);
      case 'stop':
        return instances.stop(data.instanceId);
      case 'inspect': {
        const found = await Promise.all(data.images.map((i) => runtime.imageExists(i)));
        return {
          ok: true,
          kind: 'inspect',
          images: Object.fromEntries(data.images.map((i, n) => [i, found[n]!])),
        };
      }
      case 'images':
        return {
          ok: true,
          kind: 'images',
          images: await runtime.listImages(CHALLENGE_IMAGE_PREFIX),
        };
      case 'attackbox:start':
        return attackboxes.start(data);
      case 'attackbox:stop':
        return attackboxes.stop(data.attackboxId);
    }
  };
}
