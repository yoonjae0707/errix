import { readFileSync, readdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
const [bundle, batchDirectory] = process.argv.slice(2)
if (!bundle || !batchDirectory) throw new Error('Pass a search SSR bundle and the Nu batch directory.')
const { searchErrors } = await import(pathToFileURL(resolve(bundle)).href)

const groups = new Map()
for (const file of readdirSync(batchDirectory).filter(name => /^nu-suite-.*\.json$/.test(name))) {
  for (const item of JSON.parse(readFileSync(join(batchDirectory, file), 'utf8')).messages) {
    const severity = item.subType ?? item.type
    const fingerprint = createHash('sha256').update(item.message).digest('hex').slice(0,16)
    groups.set(severity + '/' + fingerprint, item.message)
  }
}
const rows = readFileSync(new URL('../docs/coverage/nu-dev003.tsv', import.meta.url),'utf8').trimEnd().split('\n').slice(1)
let expectedCount = 0
const misses = []
for (const row of rows) {
  const [level, hash,,,, status,, ids] = row.split('\t')
  if (status !== 'supported') continue
  expectedCount++
  const message = groups.get(level + '/' + hash)
  if (message === undefined) throw new Error(`Missing fixture output: ${level}/${hash}`)
  const found = searchErrors(level + ': ' + message, 'html').results.map(result => result.entry.id)
  const expected = ids.split(',')
  if (!expected.some(id => found.includes(id))) misses.push({level, hash, expected, found, message})
}
console.log(JSON.stringify({ expectedCount, actualCount: expectedCount - misses.length, misses: misses.slice(0, 12).map(({ message, ...diagnostic }) => diagnostic) }, null, 2))
if (misses.length) process.exitCode = 1
