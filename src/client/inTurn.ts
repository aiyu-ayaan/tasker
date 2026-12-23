const queues = new Map<string, { made: Promise<number>; open: number }>();

/**
 * Writes of this client to one object run one after another, each on the version the one before it made.
 * Sent side by side they would carry the same version, and the server would refuse all but one. A change by
 * somebody else is in neither version, so it is still refused.
 */
export function inTurn<T extends { version: number }>(id: string, version: number, write: (version: number) => Promise<T>): Promise<T> {
  const queue = queues.get(id) ?? { made: Promise.resolve(0), open: 0 };
  queues.set(id, queue);
  queue.open++;
  const result = queue.made
    .then((made) => write(Math.max(version, made)))
    .finally(() => {
      if (!--queue.open) queues.delete(id);
    });
  queue.made = result.then(
    (r) => r.version,
    () => 0,
  );
  return result;
}

/** Is another write to this object still to come? */
export const waiting = (id: string): boolean => queues.has(id);
