/** One second of the live architecture stream (backend: SystemFlowService). */
export type SystemFlowQueue = {
  name: string;
  added: number;
  active: number;
  completed: number;
  failed: number;
  delayed: number;
  waiting: number;
  running: number;
  scheduled: number;
  failedTotal: number;
};

export type SystemFlowEvent = 'added' | 'active' | 'completed' | 'failed' | 'delayed';

export type SystemFlowTick = {
  at: number;
  viewers: number;
  redisMemoryMb: number | null;
  queues: SystemFlowQueue[];
  recent: Array<{ queue: string; event: SystemFlowEvent; job: string | null }>;
};
