/** Ein Punkt auf dem Abhängigkeits-Board. */
export type Pos = { x: number; y: number };

/**
 * Was zu einem Ausgangspunkt gehört: alles, was er – direkt oder über Umwege –
 * benötigt, und alles, was auf ihn wartet. Was nur über einen gemeinsamen
 * Vorgänger daneben hängt, gehört nicht dazu.
 */
export function dependencyScope(
  seeds: string[],
  edges: { source: string; target: string }[],
): Set<string> {
  const out = new Set(seeds);
  const walk = (from: 'source' | 'target', to: 'source' | 'target'): void => {
    const next = new Map<string, string[]>();
    for (const e of edges) {
      const list = next.get(e[from]) ?? [];
      list.push(e[to]);
      next.set(e[from], list);
    }
    const seen = new Set<string>(seeds);
    const queue = [...seeds];
    while (queue.length) {
      for (const id of next.get(queue.pop()!) ?? []) {
        if (seen.has(id)) continue;
        seen.add(id);
        out.add(id);
        queue.push(id);
      }
    }
  };
  walk('target', 'source'); // was benötigt wird
  walk('source', 'target'); // was darauf wartet
  return out;
}

/**
 * Die stillschweigenden Pfeile vom Task zu seinen Unteraufgaben – nur die, die
 * etwas zeigen: keiner, wo die Unteraufgabe schon über einen anderen Weg vom
 * Task aus erreichbar ist (über echte oder andere stillschweigende Pfeile),
 * keiner, wo es den Pfeil schon gibt, und keiner, der einen Kreis schlösse.
 */
export function impliedEdges(
  pairs: { source: string; target: string }[],
  edges: { source: string; target: string }[],
): { source: string; target: string }[] {
  const next = new Map<string, Set<string>>();
  const add = (s: string, t: string): void => {
    const set = next.get(s) ?? new Set<string>();
    set.add(t);
    next.set(s, set);
  };
  for (const e of edges) add(e.source, e.target);
  const real = new Set(edges.map((e) => `${e.source}>${e.target}`));
  for (const p of pairs) add(p.source, p.target);

  /** Kommt man von `from` nach `to`, ohne den direkten Pfeil `skip` → `to` zu nehmen? */
  const reaches = (from: string, to: string, skip?: string): boolean => {
    const seen = new Set<string>([from]);
    const queue = [from];
    while (queue.length) {
      const at = queue.pop()!;
      for (const n of next.get(at) ?? []) {
        if (at === skip && n === to) continue;
        if (n === to) return true;
        if (seen.has(n)) continue;
        seen.add(n);
        queue.push(n);
      }
    }
    return false;
  };

  return pairs.filter(
    (p) =>
      !real.has(`${p.source}>${p.target}`) &&
      !reaches(p.target, p.source) &&
      !reaches(p.source, p.target, p.source),
  );
}
