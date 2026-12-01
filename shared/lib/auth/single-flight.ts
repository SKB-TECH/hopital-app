export function createSingleFlight<T>() {
  let pending: Promise<T> | undefined;
  return {
    current: () => pending,
    run(operation: () => Promise<T>) {
      if (!pending) {
        pending = Promise.resolve().then(operation).finally(() => { pending = undefined; });
      }
      return pending;
    },
  };
}
