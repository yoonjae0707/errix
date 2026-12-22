import { describe, expect, it } from 'vitest'
import { errorCatalog, LANGUAGES, pythonHierarchy } from '../data'
import { MAX_QUERY_LENGTH, searchErrors } from './index'

const ids = (query: string, language?: Parameters<typeof searchErrors>[1]) =>
  searchErrors(query, language).results.map(result => result.entry.id)

describe('ERRIX Search Engine', () => {
  it.each([
    ['IndexError: list index out of range', 'python-indexerror', 'exact'],
    ['hello.c:4:3: error: implicit declaration of function ‘puts’', 'c-implicit-function', 'exact'],
    ['main.cc:8:2: error: no matching function for call to ‘f()’', 'cpp-overload', 'exact'],
    ['Error: Duplicate ID “intro”.', 'html-duplicate-id', 'exact'],
    ['파이썬에서 딕셔너리 키가 없으면 어떻게 해결하나요?', 'python-keyerror', 'context'],
    ['파이썬 list index 때문에 막혔어요', 'python-indexerror', 'context'],
    ['c++에서 private 접근 오류', 'cpp-private', 'context'],
    ['ZerodivisonError', 'python-zerodivisionerror', 'typo'],
    ['Python에서 0으로 나누면 왜 오류가 나나요?', 'python-zerodivisionerror', 'context'],
  ])('finds %s', (query, id, kind) => {
    const result = searchErrors(query)
    expect(result.results[0]).toMatchObject({ entry: { id }, kind })
    expect(result.results[0].evidence.length).toBeGreaterThan(0)
  })

  it('preserves exact priority over context', () => {
    expect(ids('IndexError while checking a missing key')).toEqual(['python-indexerror'])
  })

  it('returns distinct diagnostics and ignores source code and notes', () => {
    const log = [
      'main.c:1:8: error: implicit declaration of function ‘puts’',
      '   1 | puts("redefinition of");',
      'main.c:3:9: error: too few arguments to function ‘f’',
      'main.c:5:9: error: too few arguments to function ‘f’',
      'main.c:6:1: note: return with no value',
    ].join('\n')
    expect(ids(log).sort()).toEqual(['c-arguments', 'c-implicit-function'])
  })

  it('extracts chained Python diagnostics without reading traceback source as errors', () => {
    const log = 'Traceback (most recent call last):\n  File "app.py", line 1\n    print("IndexError")\nKeyError: \'color\'\n\nDuring handling of the above exception, another exception occurred:\n\nTypeError: unsupported operand type(s) for +: \'int\' and \'str\''
    expect(ids(log).sort()).toEqual(['python-keyerror', 'python-typeerror'])
  })

  it('respects manual language and leaves common linker diagnostics uncertain', () => {
    const query = "ld: main.o: undefined reference to 'f'"
    expect(searchErrors(query).status).toBe('uncertain')
    expect(ids(query, 'cpp')).toEqual(['cpp-undefined-reference'])
    expect(ids(query, 'python')).toEqual([])
  })

  it.each(['', '  \n', '\t'])('handles empty input %j', query => {
    expect(searchErrors(query).status).toBe('empty')
  })

  it.each([null, {}, 'foo\0bar', 'x'.repeat(MAX_QUERY_LENGTH + 1)])('handles invalid input', query => {
    expect(searchErrors(query).status).toBe('invalid')
  })

  it.each(['weather forecast', 'C++ error', 'HTML', '오류 원인 알려 줘', 'index fund investing',
    'main.py:8: error: unfamiliar compiler output\n  printf("KeyError");'])('rejects unrelated input %s', query => {
    expect(searchErrors(query)).toMatchObject({ status: 'no-results', results: [] })
  })

  it('returns a typo suggestion with explicit uncertainty', () => {
    expect(searchErrors('IndxError').status).toBe('uncertain')
  })
})

describe('catalog', () => {
  it('contains unique IDs, complete examples and source metadata', () => {
    expect(new Set(errorCatalog.map(entry => entry.id)).size).toBe(errorCatalog.length)
    for (const language of Object.keys(LANGUAGES) as (keyof typeof LANGUAGES)[]) {
      expect(errorCatalog.filter(entry => entry.languages.includes(language)).length).toBeGreaterThan(10)
    }
    for (const entry of errorCatalog) {
      if (entry.verification.status === 'example-verified') expect(entry.bad).not.toBe(entry.good)
      expect(entry.checks.length).toBeGreaterThanOrEqual(2)
      expect(entry.versions.length).toBeGreaterThan(0)
      expect(['error', 'warning', 'info']).toContain(entry.severity)
      expect(['example-verified', 'definition-reviewed']).toContain(entry.verification.status)
      expect((entry.patterns ?? []).every(pattern =>
        pattern.text.trim() && ['documented', 'observed'].includes(pattern.status ?? ''),
      )).toBe(true)
      expect(entry.keywords.length).toBeGreaterThan(1)
      expect(entry.sources.every(url => new URL(url).protocol === 'https:')).toBe(true)
    }
  })

  it.each(errorCatalog.flatMap(entry =>
    entry.messages.map(message => [entry.id, entry.name, message, entry.language] as const),
  ))(
    'indexes the diagnostic for %s', (id, name, message, language) => {
      expect(ids(name, language)).toContain(id)
      expect(ids(message, language)).toContain(id)
    },
  )
})

describe('expanded diagnostics', () => {
  it('keeps the official hierarchy and multiple inheritance', () => {
    expect(Object.keys(pythonHierarchy).length).toBeGreaterThanOrEqual(71)
    expect(pythonHierarchy.ExceptionGroup).toEqual(['Exception', 'BaseExceptionGroup'])
    expect(pythonHierarchy.TabError).toEqual(['IndentationError'])
    for (const entry of errorCatalog.filter(entry => entry.language === 'python' && entry.exception)) {
      expect(Object.hasOwn(pythonHierarchy, entry.exception!)).toBe(true)
    }
  })

  it.each([
    ['main.cpp:2:10: fatal error: "private_header.h" file not found', 'cpp', 'native-include-not-found'],
    ['main.c:2:10: fatal error: private_header.h: No such file or directory', 'c', 'native-include-not-found'],
    ["test.py:12: RuntimeWarning: coroutine 'start' was never awaited", 'python', 'python-runtimewarning'],
    ['SyntaxError: unterminated string literal (detected at line 77)', 'python', 'python-unterminated-string'],
    ['page.html:3.4-3.9: info: The first occurrence of “dt” name “다른 이름” was here.', 'html', 'html-first-duplicate-dt'],
    ['warning: Empty heading.', 'html', 'html-empty-heading'],
    ['missing-quote-before-doctype-system-identifier', 'html', 'html-invalid-character-sequence-after-doctype-name'],
  ])('recognizes a diagnostic variant %s', (query, language, id) => {
    const result = searchErrors(query)
    expect(result.results[0]).toMatchObject({ kind: 'exact', entry: { id } })
    expect(result.language).toBe(language)
  })

  it('supports a shared native diagnostic with either manual language', () => {
    const query = 'main.unknown:2:10: error: unterminated #if'
    expect(ids(query, 'c')).toEqual(['native-unterminated-if'])
    expect(ids(query, 'cpp')).toEqual(['native-unterminated-if'])
    expect(ids(query, 'html')).toEqual([])
    expect(searchErrors(query).status).toBe('uncertain')
  })

  it('does not turn unrelated structured diagnostic fragments into contextual matches', () => {
    expect(searchErrors('main.c:8:4: error: custom log analyzing the number of function arguments').status)
      .toBe('no-results')
  })
})
