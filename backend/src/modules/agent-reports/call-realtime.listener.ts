import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { RealtimeGateway } from '../../infrastructure/realtime/realtime.gateway.js';

type CallChanged = {
  organizationId: string;
  userId: string;
  conversationId?: string | null;
};

const BATCH_MS = 1500;

/**
 * `call.changed` → one `call:updated` socket event per agent per burst. A
 * call-log sync writes many rows at once; screens refresh once, not per row.
 * Replaces the phones' 10 s Calls poll and the chats' 15 s call poll.
 */
@Injectable()
export class CallRealtimeListener {
  private readonly pending = new Map<
    string,
    { organizationId: string; userId: string; conversationIds: Set<string>; timer: NodeJS.Timeout }
  >();

  constructor(private readonly realtime: RealtimeGateway) {}

  @OnEvent('call.changed')
  onCallChanged(e: CallChanged) {
    if (!e?.organizationId || !e.userId) return;
    const key = `${e.organizationId}|${e.userId}`;
    let batch = this.pending.get(key);
    if (!batch) {
      batch = {
        organizationId: e.organizationId,
        userId: e.userId,
        conversationIds: new Set(),
        timer: setTimeout(() => this.flush(key), BATCH_MS),
      };
      this.pending.set(key, batch);
    }
    if (e.conversationId) batch.conversationIds.add(e.conversationId);
  }

  private flush(key: string) {
    const batch = this.pending.get(key);
    this.pending.delete(key);
    if (!batch) return;
    this.realtime.emitCallsUpdated(batch.organizationId, batch.userId, {
      conversationIds: [...batch.conversationIds],
    });
  }
}
