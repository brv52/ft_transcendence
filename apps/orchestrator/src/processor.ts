import { InstanceJob, type InstanceJobResult } from '@flaghub/shared';
import type { InstanceService } from './instances';

/**
 * BullMQ processor: validates the payload against the shared contract (a malformed or tampered
 * job never reaches Docker), then dispatches. Thrown errors become the job's failure reason,
 * which the API reads from QueueEvents.
 */
export function createProcessor(instances: InstanceService) {
  return async (job: { data: unknown }): Promise<InstanceJobResult> => {
    const parsed = InstanceJob.safeParse(job.data);
    if (!parsed.success) {
      throw new Error(
        `INVALID_JOB: ${parsed.error.issues.map((i) => i.path.join('.') || '(root)').join(', ')}`,
      );
    }
    const data = parsed.data;
    return data.kind === 'start' ? instances.start(data) : instances.stop(data.instanceId);
  };
}
