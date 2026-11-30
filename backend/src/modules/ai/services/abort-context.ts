import { AsyncLocalStorage } from 'async_hooks';

export const abortSignalContext = new AsyncLocalStorage<AbortSignal>();
