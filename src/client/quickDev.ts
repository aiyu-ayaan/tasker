/**
 * Has to be loaded before React. Its development build describes every render for the browser's
 * performance tools and compares all props in depth for that. The rows get the whole workspace, so
 * with some thousand tasks the page stood still for minutes. Without this function React leaves it out;
 * the production build never does it.
 */
if (import.meta.env.DEV) Object.assign(console, { timeStamp: undefined });
