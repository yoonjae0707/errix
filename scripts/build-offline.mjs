import { createHash } from 'node:crypto'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join, relative, resolve, sep } from 'node:path'

const dist = resolve(process.argv[2] ?? 'dist')
async function listFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true })
  return (await Promise.all(entries.map(entry => entry.isDirectory()
    ? listFiles(join(dir, entry.name))
    : join(dir, entry.name)))).flat()
}

const files = (await listFiles(dist)).filter(path => ![/\/sw\.js$/, /\.map$/].some(pattern => pattern.test(path))).sort()
const resources = await Promise.all(files.map(async path => ({
  path: relative(dist, path).split(sep).join('/'),
  integrity: `sha256-${createHash('sha256').update(await readFile(path)).digest('base64')}`,
})))
const template = await readFile(new URL('./offline-worker.js', import.meta.url), 'utf8')
const release = createHash('sha256').update(template).update(JSON.stringify(resources)).digest('hex').slice(0, 20)
await writeFile(join(dist, 'sw.js'),
  template.replace('__ERRIX_RELEASE__', release).replace('__ERRIX_RESOURCES__', JSON.stringify(resources)))
console.log(`Offline cache ${release}: ${resources.length} static resources`)
