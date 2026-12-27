// Restore spans a projection seed and replay tail. Alert observers resume only
// after that complete result is ready, with intermediate work invalidated.
let restoreDepth = 0;
let epoch = 0;
const listeners = new Set<() => void>();
const starting = new Set<() => void>();

export function onLedgerRestoreStarted(listener: () => void) {
  starting.add(listener);
  return () => { starting.delete(listener); };
}

export const creditAlertObservationPaused = () => restoreDepth > 0;
export const creditAlertObservationEpoch = () => epoch;

export function beginCreditAlertRestore(): () => void {
  restoreDepth++;
  epoch++;
  if (restoreDepth === 1) for (const listener of [...starting]) listener();
  let finished = false;
  return () => {
    if (finished) return;
    finished = true;
    restoreDepth--;
    epoch++;
    if (restoreDepth === 0) for (const listener of [...listeners]) listener();
  };
}

export function onCreditAlertObservationResumed(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
