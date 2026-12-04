import { EventEmitter } from 'node:events';
import { Injectable } from '@nestjs/common';
import type { InstanceStatusPayload } from '@flaghub/shared';

export type InstanceStatusEvent = InstanceStatusPayload & { teamId: string };

/**
 * In-process fan-out of instance status changes. The WebSocket gateway (P6) subscribes and
 * forwards `instance:status` to the team room and `admin:instance` to admins.
 */
@Injectable()
export class InstanceEventsService {
  private readonly emitter = new EventEmitter();

  emitStatus(event: InstanceStatusEvent): void {
    this.emitter.emit('status', event);
  }

  onStatus(listener: (event: InstanceStatusEvent) => void): () => void {
    this.emitter.on('status', listener);
    return () => this.emitter.off('status', listener);
  }
}
