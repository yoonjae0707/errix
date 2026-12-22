/** Chromium smoke checks for the production build. Set ERRIX_PLAYWRIGHT_PATH if installed separately. */
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'

const [base = 'http://127.0.0.1:4173/', screenshots] = process.argv.slice(2)
const playwright = process.env.ERRIX_PLAYWRIGHT_PATH
const { chromium } = await import(playwright ? pathToFileURL(resolve(playwright)).href : 'playwright-core')
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', headless: true })
const url = hash => new URL(hash ? `#${hash}` : '#', base).href
const noOverflow = async (page, label) => {
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), `Horizontal overflow: ${label}`)
}

try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 },
    permissions: ['clipboard-read', 'clipboard-write'], reducedMotion: 'reduce' })
  const page = await context.newPage()
  const errors = []
  const requests = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('request', request => requests.push(request.url()))
  page.setDefaultTimeout(7500)

  await page.goto(url())
  await page.getByRole('heading', { name: '오류에서 배움으로.' }).waitFor()
  await page.keyboard.press('Tab')
  assert.equal(await page.locator(':focus').textContent(), '본문으로 건너뛰기')
  await page.keyboard.press('Enter')
  assert.equal(await page.locator(':focus').getAttribute('id'), 'main-content')

  const query = page.getByLabel('검색어 또는 오류 로그')
  await page.evaluate(() => navigator.clipboard.writeText('Traceback (most recent call last):\n  File "PRIVATE_MARKER.py", line 2\nIndexError: list index out of range'))
  await page.getByRole('button', { name: '붙여넣기' }).click()
  await page.getByRole('button', { name: '오류 검색' }).click()
  await page.getByRole('heading', { name: /검색 결과/ }).waitFor()
  await page.getByText(/프레임 1개/).waitFor()
  await page.locator('.entry-link').filter({ hasText: '인덱스 범위 초과' }).click()
  await page.getByRole('heading', { name: '인덱스 범위 초과' }).waitFor()
  const checklist = page.getByRole('group', { name: 'Smart Fix 점검 목록' })
  for (const box of await checklist.getByRole('checkbox').all()) await box.check()
  await checklist.getByText('2/2 항목 확인').waitFor()
  await checklist.getByText(/원래 명령이나 검사기/).waitFor()
  await page.getByRole('button', { name: '수정 예제 복사' }).click()
  await page.getByText('복사했습니다.').waitFor()
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), '[1][0]')
  await noOverflow(page, '390 detail')

  await page.getByRole('link', { name: '최근 기록' }).click()
  await page.getByRole('button', { name: '인덱스 범위 초과 기록 삭제' }).click()
  await page.getByRole('heading', { name: '최근 열람 기록이 없습니다' }).waitFor()
  assert.equal(await page.evaluate(() => localStorage.getItem('errix.viewed-errors.v1')), null)
  await page.goto(url('error/python-indexerror'))
  await page.getByRole('heading', { name: '인덱스 범위 초과' }).waitFor()
  await page.reload()
  await page.getByRole('heading', { name: '인덱스 범위 초과' }).waitFor()
  await page.getByRole('link', { name: '최근 기록' }).click()
  await page.getByRole('button', { name: '전체 삭제' }).click()
  await page.getByRole('heading', { name: '최근 열람 기록이 없습니다' }).waitFor()

  await page.getByRole('link', { name: '설정', exact: true }).click()
  await page.getByRole('button', { name: '다크', exact: true }).click()
  await page.getByRole('button', { name: '다크', exact: true, pressed: true }).waitFor()
  await page.getByLabel('기본 검색 언어').selectOption('python')
  await page.getByText('실행 환경 설정', { exact: true }).click()
  await page.getByLabel('실행 도구').selectOption('python')
  await page.getByLabel('도구 버전').fill('3.12')
  await page.getByRole('button', { name: '환경 저장' }).click()
  await page.getByText('실행 환경 설정을 저장했습니다.').waitFor()
  await page.reload()
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark')
  assert.equal(await page.getByLabel('기본 검색 언어').inputValue(), 'python')
  await page.getByRole('link', { name: '검색', exact: true }).click()
  assert.equal(await page.getByLabel('언어', { exact: true }).inputValue(), 'python')
  await query.fill('Python 3.14.10\nre.PatternError: missing ), unterminated subpattern')
  await query.press('Control+Enter')
  await page.getByText('선택한 버전과 로그에 표시된 버전이 다릅니다.').waitFor()
  await page.locator('.entry-link').filter({ hasText: '정규식 괄호 미종료' }).click()
  await page.getByText(/re.error를 처리하고 패턴/).filter({ visible: true }).waitFor()

  await page.getByRole('link', { name: '오류 탐색', exact: true }).click()
  await page.getByRole('button', { name: /Python 85/ }).click()
  await page.getByText('진단 85개', { exact: true }).waitFor()
  await page.getByLabel('버전 조건').selectOption('verified')
  assert(await page.locator('.entry-row').count() > 0)
  await page.getByLabel('버전 조건').selectOption('')
  await page.getByLabel('수명주기').selectOption('historical')
  await page.getByText('제거된 distutils 모듈').waitFor()
  await page.getByLabel('진단 검색').fill('distutils')
  await page.getByText('진단 1개', { exact: true }).waitFor()
  await page.getByRole('button', { name: '초기화', exact: true }).click()
  await page.getByText('진단 256개', { exact: true }).waitFor()
  assert.equal(await page.locator('.entry-row').count(), 24)
  await page.getByRole('button', { name: '진단 더 보기' }).click()
  assert.equal(await page.locator('.entry-row').count(), 48)

  await page.getByRole('link', { name: '검색', exact: true }).click()
  await page.getByLabel('언어', { exact: true }).selectOption('')
  await query.fill('<img src=x onerror=alert(1)> PRIVATE_MARKER unknown')
  await page.getByRole('button', { name: '오류 검색' }).click()
  await page.getByRole('heading', { name: '관련 오류를 찾지 못했습니다' }).waitFor()
  assert.equal(await page.locator('img[src="x"]').count(), 0)
  assert(!requests.some(request => request.includes('PRIVATE_MARKER')))
  assert(!Object.values(await page.evaluate(() => ({ ...localStorage }))).join(' ').includes('PRIVATE_MARKER'))
  assert(requests.every(request => new URL(request).origin === new URL(base).origin))

  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller))
  await context.setOffline(true)
  await page.reload()
  await page.getByRole('heading', { name: '오류에서 배움으로.' }).waitFor()
  await page.getByLabel('언어', { exact: true }).selectOption('html')
  await query.fill('Duplicate ID “intro”.')
  await page.getByRole('button', { name: '오류 검색' }).click()
  await page.getByText('중복 ID', { exact: true }).waitFor()
  await page.goto(url('error/html-duplicate-id'))
  await page.getByRole('heading', { name: '중복 ID' }).waitFor()
  assert.deepEqual(errors, [])
  await context.close()

  if (screenshots) await mkdir(screenshots, { recursive: true })
  for (const colorScheme of ['light', 'dark']) {
    const context = await browser.newContext({ colorScheme, reducedMotion: 'reduce' })
    const page = await context.newPage()
    for (const [width, height] of [[320, 780], [390, 844], [768, 1000], [1024, 900], [1440, 1000]]) {
      await page.setViewportSize({ width, height })
      await page.goto(url())
      await page.evaluate(() => document.fonts.ready)
      assert.equal(await page.evaluate(() => getComputedStyle(document.body).color), colorScheme === 'dark' ? 'rgb(245, 245, 247)' : 'rgb(29, 29, 31)')
      await noOverflow(page, `${width} ${colorScheme} home`)
      if (screenshots) await page.screenshot({ path: join(screenshots, `home-${width}-${colorScheme}.png`), fullPage: true })
      for (const route of ['error/python-indexerror', 'explore', 'history', 'settings']) {
        await page.goto(url(route))
        await noOverflow(page, `${width} ${colorScheme} ${route}`)
      }
      if (screenshots && [390, 1440].includes(width)) {
        await page.goto(url('error/python-indexerror'))
        await page.evaluate(() => document.fonts.ready)
        await page.screenshot({ path: join(screenshots, `detail-${width}-${colorScheme}.png`), fullPage: true })
      }
    }
    if (screenshots) {
      await page.goto(url())
      await page.getByLabel('검색어 또는 오류 로그').fill('IndexError: list index out of range')
      await page.getByRole('button', { name: '오류 검색' }).click()
      await page.screenshot({ path: join(screenshots, `results-${colorScheme}.png`) })
      for (const route of ['explore', 'settings', 'history']) {
        await page.goto(url(route))
        await page.evaluate(() => document.fonts.ready)
        await page.screenshot({ path: join(screenshots, `${route}-${colorScheme}.png`) })
      }
    }
    await context.close()
  }
  console.log('Chromium passed: search, clipboard, version awareness, Smart Fix, history, filters, theme, private storage, offline reload and 5 widths × 2 themes.')
} finally {
  await browser.close()
}
