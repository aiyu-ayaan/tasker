import { useEffect, useState } from 'react';
import { api, type ProjectPerson } from './api.js';
import { pageAlone, useStore } from './store.js';

/** Every section of a design book asks, so one answer serves for a while. */
const FRESH_MS = 60_000;
const asked = new Map<string, { at: number; people: Promise<ProjectPerson[]> }>();

/** Who can be mentioned in this project. Guests, and whoever has only a page, do not get to know. */
export function usePeople(projectId: string): ProjectPerson[] {
  const barred = useStore((s) => s.guest || !s.boot || pageAlone(s));
  const [people, setPeople] = useState<ProjectPerson[]>([]);
  useEffect(() => {
    if (barred) return;
    let on = true;
    let entry = asked.get(projectId);
    if (!entry || Date.now() - entry.at > FRESH_MS) {
      const list = api.people(projectId).then(
        (r) => r.people,
        () => {
          asked.delete(projectId);
          return [];
        },
      );
      asked.set(projectId, (entry = { at: Date.now(), people: list }));
    }
    void entry.people.then((p) => on && setPeople(p));
    return () => {
      on = false;
    };
  }, [projectId, barred]);
  return people;
}
