type PendingEditPhase = 'input' | 'coalescer';

type PendingEditFlusher = () => void;

const inputFlushers = new Set<PendingEditFlusher>();
const coalescerFlushers = new Set<PendingEditFlusher>();

/**
 * Registers a synchronous flush callback for buffered UI edits (e.g. debounced
 * diagnosis inputs and coalesced clinical field queues) so structural bed
 * actions such as moving a patient never snapshot stale bed state or leak
 * buffered edits onto an emptied source bed.
 */
export const registerPendingBedEditFlusher = (
  flusher: PendingEditFlusher,
  phase: PendingEditPhase = 'coalescer'
): (() => void) => {
  const bucket = phase === 'input' ? inputFlushers : coalescerFlushers;
  bucket.add(flusher);
  return () => {
    bucket.delete(flusher);
  };
};

/**
 * Flushes all buffered input edits first, then all coalesced row buffers,
 * synchronously in order.
 */
export const flushPendingBedEdits = (): void => {
  for (const flush of Array.from(inputFlushers)) {
    flush();
  }
  for (const flush of Array.from(coalescerFlushers)) {
    flush();
  }
};
