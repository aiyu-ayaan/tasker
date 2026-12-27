// What a download for one person brings along: public values only, taken from the environment of the build.
// Never a secret: everybody who has the file can read them.
import { writeFileSync } from 'node:fs';

const NAMES = ['DWELL_URL', 'DWELL_APP_KEY', 'TASKER_GITHUB_CLIENT_ID'];
const values = Object.fromEntries(NAMES.flatMap((n) => (process.env[n]?.trim() ? [[n, process.env[n].trim()]] : [])));
writeFileSync(new URL('../dist/desktop/built-in.json', import.meta.url), JSON.stringify(values));
console.log('built in:', Object.keys(values).join(', ') || 'nothing');
