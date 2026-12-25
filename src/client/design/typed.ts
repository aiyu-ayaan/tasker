/** Text as it is compared and saved: hard spaces of the browser count as spaces. */
export const plain = (text: string): string => text.replace(/\u00a0/g, ' ').trim();

/** Whether somebody wrote in a field since `shown` was put into it. Only then may it be saved: `shown` may be older than what is stored. */
export const typed = (text: string, shown: string): boolean => plain(text) !== plain(shown);
