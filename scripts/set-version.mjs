#!/usr/bin/env node
// Writes the release's version into the root package.json, which desktop and Android read.
//   node scripts/set-version.mjs 0.0.1-alpha.1 [--bump-build]
// --bump-build also raises `buildNumber`, Android's versionCode.
import { readFileSync, writeFileSync } from 'node:fs'

const [version, flag] = process.argv.slice(2)
if (!/^\d+\.\d+\.\d+(-(alpha|beta)\.\d+)?$/.test(version ?? '')) throw new Error(`Invalid version '${version}'.`)

const p = JSON.parse(readFileSync('package.json', 'utf8'))
p.version = version
p.buildNumber += flag === '--bump-build' ? 1 : 0
writeFileSync('package.json', JSON.stringify(p, null, 2) + '\n')
console.log(`version ${version}, build ${p.buildNumber}`)
