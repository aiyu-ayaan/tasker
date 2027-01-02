import { AsyncLocalStorage } from 'node:async_hooks';

/** Whose request is being answered, for what is stored about who did something. `guard` sets it for every data route. */
const doing = new AsyncLocalStorage<string | null>();

export const asDoer = <T>(userId: string | null, what: () => T): T => doing.run(userId, what);
export const doer = (): string | null => doing.getStore() ?? null;
