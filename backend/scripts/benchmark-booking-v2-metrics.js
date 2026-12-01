export function percentile(values, percent) {
  if (!Array.isArray(values) || values.length === 0 || !values.every(Number.isFinite)) {
    throw new Error('BENCHMARK_VALUES_INVALID');
  }
  if (!Number.isFinite(percent) || percent < 0 || percent > 100) throw new Error('BENCHMARK_PERCENTILE_INVALID');
  const sorted = [...values].sort((left, right) => left - right);
  const position = (sorted.length - 1) * percent / 100;
  const lower = Math.floor(position), upper = Math.ceil(position);
  if (lower === upper) return sorted[lower];
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
}

export function summarizeValues(values) {
  return {
    min: percentile(values, 0),
    p50: percentile(values, 50),
    p90: percentile(values, 90),
    p95: percentile(values, 95),
    max: percentile(values, 100),
  };
}

export function summarizeSample(label, started, finished, events) {
  const point = name => events.find(event => event.phase === 'point' && event.name === name)?.at;
  const issued = point('transaction_issued');
  const entered = point('transaction_entered');
  const callbackComplete = point('transaction_callback_complete');
  const returned = point('transaction_returned');
  const endings = new Map(events.filter(event => event.phase === 'end').map(event => [event.id, event]));
  const operations = events.filter(event => event.phase === 'start').map(event => {
    const ending = endings.get(event.id);
    if (!ending || ending.name !== event.name || ending.at < event.at) throw new Error('BENCHMARK_OPERATION_CORRELATION_INVALID');
    return { id: event.id, name: event.name, ms: ending.at - event.at };
  });
  const required = [started, finished, issued, entered, callbackComplete, returned];
  if (!required.every(Number.isFinite)) throw new Error('BENCHMARK_TIMELINE_INCOMPLETE');
  const preOperations = operations.filter(operation => operation.name.startsWith('db.'));
  const txOperations = operations.filter(operation => operation.name.startsWith('tx.'));
  const total = finished - started;
  const pre = issued;
  const acquisition = entered - issued;
  const callback = callbackComplete - entered;
  const commit = returned - callbackComplete;
  const post = total - returned;
  const txDb = txOperations.reduce((sum, operation) => sum + operation.ms, 0);
  const values = [total, pre, acquisition, callback, commit, post, txDb];
  if (!values.every(Number.isFinite) || values.some(value => value < -0.5)
    || Math.abs(total - (pre + acquisition + callback + commit + post)) > 2
    || txDb > callback + 2) throw new Error('BENCHMARK_ACCOUNTING_INVALID');
  return {
    label, total, pre, acquisition, callback,
    preDb: preOperations.reduce((sum, operation) => sum + operation.ms, 0),
    txDb,
    totalDb: operations.reduce((sum, operation) => sum + operation.ms, 0),
    nonDb: callback - txDb,
    commit, post, operations, ops: operations,
  };
}
