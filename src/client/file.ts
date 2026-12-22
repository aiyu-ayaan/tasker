/** The one project or page this window shows, opened by its link `/s/<id>`; `null` in the app itself. */
export const FILE = /^\/s\/([\w-]+)/.exec(location.pathname)?.[1] ?? null;

export const linkTo = (id: string): string => `${location.origin}/s/${id}`;
