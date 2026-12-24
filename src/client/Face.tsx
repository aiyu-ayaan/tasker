import { isPicture } from '../shared/avatar.js';

/** Somebody's emoji or picture. The name stands beside it, so screen readers skip it. */
export const Face = ({ avatar, otherwise = '🙂' }: { avatar: string; otherwise?: string }) =>
  isPicture(avatar) ? <img className="face-img" src={avatar} alt="" /> : <span aria-hidden="true">{avatar || otherwise}</span>;
