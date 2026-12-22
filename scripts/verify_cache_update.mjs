/** Exercises the production worker across two releases on one isolated loopback origin. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const playwright = process.env.ERRIX_PLAYWRIGHT_PATH
const { chromium } = await import(playwright ? pathToFileURL(resolve(playwright)).href : 'playwright-core')
const baseDirectory = process.argv[2] ?? '../scratch'
await mkdir(baseDirectory, { recursive: true })
const staging = await mkdtemp(join(baseDirectory, 'errix-worker-test-'))
let release = 'first'
const server = createServer(async (request, response) => {
  try {
    const path = request.url === '/' ? 'index.html' : request.url.slice(1)
    if (!['index.html', 'sw.js', 'version.js'].includes(path)) {
      response.writeHead(404).end()
      return
    }
    const content = await readFile(join(staging, release, path))
    response.setHeader('Cache-Control', 'no-store')
    response.setHeader('Vary', 'Origin')
    response.setHeader('Content-Type', path.endsWith('.js') ? 'application/javascript' : 'text/html')
    response.end(content)
  } catch {
    response.writeHead(404).end()
  }
})

try {
  for (const version of ['first', 'second']) {
    const folder = join(staging, version)
    await mkdir(folder)
    await writeFile(join(folder, 'index.html'), '<!doctype html><title>ERRIX worker test</title><p id="version"></p><script type="module" crossorigin src="/version.js"></script>')
    await writeFile(join(folder, 'version.js'), `document.querySelector('#version').textContent = '${version}'`)
    execFileSync(process.execPath, ['scripts/build-offline.mjs', folder])
  }
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  const url = `http://127.0.0.1:${server.address().port}/`
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium' })
  try {
    const context = await browser.newContext()
    const oldPage = await context.newPage()
    await oldPage.goto(url)
    await oldPage.evaluate(async () => {
      await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' })
      await navigator.serviceWorker.ready
    })
    await oldPage.waitForFunction(() => Boolean(navigator.serviceWorker.controller))
    assert.equal(await oldPage.locator('#version').textContent(), 'first')

    release = 'second'
    await oldPage.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update())
    await oldPage.waitForFunction(async () => Boolean((await navigator.serviceWorker.getRegistration()).waiting))
    await oldPage.reload()
    assert.equal(await oldPage.locator('#version').textContent(), 'first')
    assert.equal((await oldPage.evaluate(() => caches.keys())).filter(key => key.startsWith('errix-shell-v1-')).length, 2)
    await oldPage.close()
    const newPage = await context.newPage()
    await newPage.goto(url)
    const ready = await newPage.evaluate(async () => {
      const deadline = Date.now() + 5000
      while (Date.now() < deadline) {
        if ((await caches.keys()).filter(key => key.startsWith('errix-shell-v1-')).length === 1) return true
        await new Promise(done => setTimeout(done, 50))
      }
      return false
    })
    assert(ready, 'second worker activated and removed first release cache')
    await context.setOffline(true)
    await newPage.reload()
    assert.equal(await newPage.locator('#version').textContent(), 'second')
    console.log('Cache upgrade passed: existing tab retained its release, waiting worker activated after closing, old cache removed, new release loaded offline.')
  } finally {
    await browser.close()
  }
} finally {
  server.close()
  await rm(staging, { recursive: true, force: true })
}
