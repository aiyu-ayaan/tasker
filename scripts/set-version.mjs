#!/usr/bin/env node
// Writes the release's version into the root package.json, which desktop and Android read, and into the download links
// of the README. Those stay on the release before for a platform that is not in `--targets`.
//   node scripts/set-version.mjs 0.0.1-alpha.1 [--bump-build] [--targets=docker,desktop,android]
// --bump-build also raises `buildNumber`, Android's versionCode.
import { readFileSync, writeFileSync } from 'node:fs'

const [version, ...flags] = process.argv.slice(2)
if (!/^\d+\.\d+\.\d+(-(alpha|beta)\.\d+)?$/.test(version ?? '')) throw new Error(`Invalid version '${version}'.`)

const p = JSON.parse(readFileSync('package.json', 'utf8'))
p.version = version
p.buildNumber += flags.includes('--bump-build') ? 1 : 0
writeFileSync('package.json', JSON.stringify(p, null, 2) + '\n')
const targets = flags.find((f) => f.startsWith('--targets='))?.slice(10) ?? 'desktop,android'
const files = [...(targets.includes('desktop') ? ['-Setup.exe', '.AppImage'] : []), ...(targets.includes('android') ? ['.apk'] : [])]
let readme = readFileSync('README.md', 'utf8')
for (const file of files) readme = readme.replace(new RegExp(`/download/v[^/]+/Tasker-[\\w.-]+?${file.replace('.', '\\.')}(?=\\))`, 'g'), `/download/v${version}/Tasker-${version}${file}`)
writeFileSync('README.md', readme)
console.log(`version ${version}, build ${p.buildNumber}`)
