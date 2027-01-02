// Share identical requests only while they are pending. Never keep HR response data in a cache.
export function createSingleFlight<K, T>() {
  const pending = new Map<K, Promise<T>>();
  return (key: K, load: () => Promise<T>): Promise<T> => {
    const existing = pending.get(key);
    if (existing) return existing;
    const request = Promise.resolve().then(load);
    pending.set(key, request);
    const clear = () => {
      if (pending.get(key) === request) pending.delete(key);
    };
    // Handle failure without creating an unhandled rejected finally() promise.
    void request.then(clear, clear);
    return request;
  };
}
