import type { Data, Group, Milestone, Prio, Project, Release, SetStatus, Status, Task } from './model.js';
import { Workspace } from './workspace.js';

/** Kleiner Baukasten, damit die Tests lesbar bleiben. */
export class Builder {
  private data: Data = {
    projects: [],
    marks: [],
    groups: [],
    milestones: [],
    releases: [],
    stages: [],
    headings: [],
    pillars: [],
    terms: [],
    catalogs: [],
    notes: [],
    tasks: [],
  };
  private n = 0;
  private ref = 1;

  project(id: string, name = id): this {
    this.data.projects.push({ id,
      version: 1, name, color: '#2A6B5A', icon: '', iconImageId: null, order: this.data.projects.length, coverImageId: null, labelCovers: {}, mode: 'both', noteTypes: 'both', parentId: null, sealed: false });
    return this;
  }

  mark(id: string, emoji = '⭐', name = id, projectId = this.data.projects[0]?.id ?? 'p1'): this {
    this.data.marks.push({ id, version: 1, projectId, emoji, name, order: this.data.marks.length, coverImageId: null });
    return this;
  }

  group(id: string, projectId: string, title = id, kind: Group['kind'] = null): this {
    this.data.groups.push({ id,
      version: 1, projectId, title, order: this.data.groups.length, kind });
    return this;
  }

  /**
   * `planned: true` ohne Release legt den Milestone in ein Release „plan:<Projekt>“
   * – im Plan steht nur, was zu einem Release gehört.
   */
  milestone(id: string, projectId: string, o: Partial<Milestone> = {}): this {
    if (o.planned && !o.releaseId) {
      const releaseId = `plan:${projectId}`;
      if (!this.data.releases.some((r) => r.id === releaseId)) this.release(releaseId, projectId);
      o = { ...o, releaseId };
    }
    this.data.milestones.push({
      id,
      ref: this.ref++,
      version: 1,
      projectId,
      releaseId: null,
      title: id,
      desc: '',
      planned: false,
      status: 'open',
      order: this.data.milestones.length,
      qorder: this.data.milestones.length,
      startDate: null,
      endDate: null,
      endAuto: false,
      doneAt: null,
      endChanges: [],
      archivedAt: null,
      deps: [],
      ...o,
    });
    return this;
  }

  release(id: string, projectId: string, name = id, o: Partial<Release> = {}): this {
    this.data.releases.push({
      id, version: 1, projectId, name, title: '', desc: '', order: this.data.releases.length, readyPlanned: null, archivedAt: null,
      archivedMilestones: [], archivedBonus: 0, ...o });
    return this;
  }

  stage(id: string, releaseId: string, doneAt: string | null = null): this {
    this.data.stages.push({ id, version: 1, releaseId, name: id, order: this.data.stages.length, doneAt });
    return this;
  }

  task(id: string, projectId: string, o: Partial<Task> = {}): this {
    this.data.tasks.push({
      id,
      ref: this.ref++,
      version: 1,
      projectId,
      parentId: null,
      milestoneId: null,
      groupId: null,
      doc: false,
      title: id,
      desc: '',
      prio: 0 as Prio,
      status: 'open' as SetStatus,
      doneAt: null,
      order: this.n++,
      markId: null,
      coverImageId: null,
      playOrder: 0,
      upNext: false,
      changelog: '',
      changelogSkip: false,
      changelogOrder: 0,
      releasedIn: null,
      releaseId: null,
      archivedAt: null,
      tags: [],
      deps: [],
      ...o,
      maturity: o.maturity ?? (o.doc ? 'idee' : null),
      sectionId: o.sectionId ?? null,
      pillars: o.pillars ?? [],
    });
    return this;
  }

  build(): Workspace {
    return new Workspace(this.data);
  }

  raw(): Data {
    return this.data;
  }
}

export const projectOf = (p: Partial<Project>): Project => ({
  id: 'p',
  sealed: false,
  parentId: null,
  version: 1,
  name: 'p',
  color: '#000',
  order: 0,
  coverImageId: null,
  icon: '',
  iconImageId: null,
  labelCovers: {},
  mode: 'both', noteTypes: 'both',
  ...p,
});

export const groupOf = (g: Partial<Group>): Group => ({
  id: 'g',
  version: 1,
  projectId: 'p',
  title: 'g',
  kind: null,
  order: 0,
  ...g,
});
