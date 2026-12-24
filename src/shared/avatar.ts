/** An avatar is an emoji, or the address of a picture somebody has set for themselves. The same rule is in `Models.kt`. */
export const AVATARS = '/api/avatars/';
export const isPicture = (avatar: string): boolean => avatar.startsWith(AVATARS);
