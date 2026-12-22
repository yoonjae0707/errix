import { describe, expect, it } from 'vitest'
import { errorCatalog } from '../data'
import { searchErrors, searchWithAnalysis } from './index'

const first = (query: string) => searchErrors(query).results[0]?.entry
const languages = (query: string) => new Set(searchErrors(query).results.flatMap(match => match.entry.languages))

describe('expanded languages', () => {
  it('keeps ids and names consistent across all catalogs', () => {
    const ids = errorCatalog.map(entry => entry.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const entry of errorCatalog) {
      expect(entry.messages.length, entry.id).toBeGreaterThan(0)
      expect(entry.checks.length, entry.id).toBeGreaterThanOrEqual(2)
      expect(entry.sources.every(source => source.startsWith('https://')), entry.id).toBe(true)
    }
  })

  it.each([
    ["app.ts(3,7): error TS2322: Type 'string' is not assignable to type 'number'.", 'typescript'],
    ['Main.java:3: error: cannot find symbol', 'java'],
    ['Exception in thread "main" java.lang.NullPointerException\n\tat Main.main(Main.java:3)', 'java'],
    ["TypeError: Cannot read properties of undefined (reading 'a')\n    at Object.<anonymous> (/srv/app.js:1:7)", 'javascript'],
    ['Traceback (most recent call last):\n  File "a.py", line 1, in <module>\nTypeError: unsupported operand type(s) for +: \'int\' and \'str\'', 'python'],
    ['Failed to load resource: the server responded with a status of 404 (Not Found)', 'html'],
  ])('identifies the language of %s', (query, language) => {
    expect(first(query)?.languages).toContain(language)
    expect(searchErrors(query).language).toBe(language)
  })

  it.each(['404', '404 에러', 'HTTP 404 Not Found'])('finds the HTTP status for %s', query => {
    expect(first(query)?.id).toBe('html-http-404')
  })

  it('does not force one language for a name shared by two languages', () => {
    const result = searchErrors('TypeError')
    expect(result.status).toBe('uncertain')
    expect(result.language).toBeNull()
    expect(languages('TypeError').size).toBeGreaterThan(1)
  })

  it('does not treat ordinary CSS or HTML words as error names', () => {
    for (const query of ['display', 'color', 'class', 'title']) {
      expect(searchErrors(query).results.filter(match => match.kind === 'exact')).toEqual([])
    }
  })
})

describe('log analysis', () => {
  it('lists each diagnostic with code, position and the first error to fix', () => {
    const { analysis } = searchWithAnalysis([
      "/home/someone/secret/app.ts(3,7): error TS2322: Type 'string' is not assignable to type 'number'.",
      "/home/someone/secret/app.ts(9,1): error TS2304: Cannot find name 'foo'.",
    ].join('\n'))
    expect(analysis?.counts.error).toBe(2)
    expect(analysis?.items.map(item => [item.code, item.location])).toEqual([['TS2322', 'app.ts:3:7'], ['TS2304', 'app.ts:9:1']])
    expect(analysis?.items.every(item => item.entryIds.length > 0)).toBe(true)
    expect(JSON.stringify(analysis)).not.toContain('secret')
  })

  it('points at the innermost Java cause and keeps unknown diagnostics visible', () => {
    const { analysis } = searchWithAnalysis([
      'java.lang.RuntimeException: wrapper',
      '\tat com.example.Main.main(Main.java:5)',
      'Caused by: java.lang.NullPointerException',
      '\tat com.example.Repo.find(Repo.java:12)',
    ].join('\n'))
    expect(analysis?.items[analysis.primary].location).toBe('Repo.java:12')
  })

  it('reports compiler diagnostics that the catalog does not have', () => {
    const { analysis } = searchWithAnalysis('main.c:2:1: error: this diagnostic does not exist anywhere')
    expect(analysis).toMatchObject({ unmatched: 1, items: [{ location: 'main.c:2:1', entryIds: [] }] })
  })

  it('is absent for a plain question', () => {
    expect(searchWithAnalysis('파이썬 인덱스 오류가 왜 나나요').analysis).toBeUndefined()
  })
})
