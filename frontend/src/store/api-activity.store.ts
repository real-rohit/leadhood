import { create } from 'zustand';

export const useApiActivityStore = create<{ pendingRequests: number }>(() => ({
  pendingRequests: 0,
}));

/** Track the full request lifecycle, including authentication refresh and retries. */
export async function trackApiRequest<T>(
  request: () => Promise<T>,
): Promise<T> {
  useApiActivityStore.setState((state) => ({
    pendingRequests: state.pendingRequests + 1,
  }));
  try {
    return await request();
  } finally {
    useApiActivityStore.setState((state) => ({
      pendingRequests: state.pendingRequests - 1,
    }));
  }
}
