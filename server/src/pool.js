// Run `worker` over `items` with at most `concurrency` in flight.
// Stops scheduling new items once `signal` aborts or a worker throws;
// rethrows the first worker error after in-flight work settles.
async function runPool(items, concurrency, worker, { signal } = {}) {
  let next = 0;
  let failure = null;
  const runner = async () => {
    while (next < items.length && !failure && !signal?.aborted) {
      const index = next++;
      try {
        await worker(items[index], index);
      } catch (err) {
        failure ??= err;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, runner));
  if (failure) throw failure;
}

module.exports = { runPool };
