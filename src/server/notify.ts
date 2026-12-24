import type { ChannelKind } from '../shared/backup.js';
import { sure } from './backupTargets.js';

export type Notice = { event: 'backup' | 'restore' | 'test'; ok: boolean; title: string; text: string };

/** Sends a message to one channel. Throws with what the other side answered, never with its address. */
export async function notify(kind: ChannelKind, f: Record<string, string>, n: Notice, get: typeof fetch): Promise<void> {
  const send = async (url: string, body: unknown, headers: Record<string, string> = {}): Promise<void> => {
    await sure(await get(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) }));
  };
  const both = `${n.ok ? '✅' : '❌'} ${n.title}\n${n.text}`;
  if (kind === 'telegram') return send(`https://api.telegram.org/bot${f['botToken']}/sendMessage`, { chat_id: f['chatId'], text: both });
  if (kind === 'ntfy') {
    // As JSON it goes to the server itself, with the topic inside: a header could not hold every letter.
    const at = new URL(f['topicUrl']!);
    const path = at.pathname.split('/').filter(Boolean);
    const topic = path.pop();
    return send(`${at.origin}/${path.join('/')}`, { topic, title: n.title, message: n.text, priority: n.ok ? 3 : 4, tags: [n.ok ? 'white_check_mark' : 'x'] },
      f['accessToken'] ? { authorization: `Bearer ${f['accessToken']}` } : {});
  }
  if (kind === 'gotify') return send(`${f['serverUrl']!.replace(/\/+$/, '')}/message`, { title: n.title, message: n.text, priority: n.ok ? 4 : 8 }, { 'x-gotify-key': f['appToken'] ?? '' });
  if (kind === 'discord') return send(f['webhookUrl']!, { content: both.slice(0, 2000), allowed_mentions: { parse: [] } });
  if (kind === 'slack') return send(f['webhookUrl']!, { text: both });
  return send(f['webhookUrl']!, { ...n, at: new Date().toISOString() });
}
