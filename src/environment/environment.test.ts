import { describe, expect, it } from 'vitest'
import { compareEnvironment, resolveEnvironment, sanitizeEnvironment } from './index'
import { searchErrors } from '../search'

describe('execution environment precedence', () => {
  it('keeps compiler release and language standard independent', () => {
    const evidence = resolveEnvironment('gcc (GCC) 14.2.0\n$ gcc -std=c99 x.c')
    expect(evidence).toMatchObject({ origin: 'log', product: 'gcc', version: '14.2.0', standard: 'c99', versionOrigin: 'log' })
    expect(resolveEnvironment('gcc (GCC) 14.2.0\n$ gcc -std=gnu2x x.c\nOS: Linux')).toMatchObject({
      standard: 'c23', standardFlag: '-std=gnu2x', os: 'linux',
    })
    expect(resolveEnvironment('cl /std:c++20 x.cpp')).toMatchObject({ standard: 'cpp20' })

  })

  it('honors explicit selections and reports disagreement', () => {
    const evidence = resolveEnvironment('gcc (GCC) 14.2.0\ngcc -std=c99 x.c',
      { product: 'gcc', version: '13.4', standard: 'c17', os: 'linux' })
    expect(evidence).toMatchObject({ origin: 'manual', version: '13.4', standard: 'c17', os: 'linux', versionOrigin: 'manual' })
    expect(evidence.conflicts).toHaveLength(2)
  })

  it('uses a compatible log to fill a manually unspecified version', () => {
    expect(resolveEnvironment('Python 3.14.10', { product: 'python' })).toMatchObject({
      origin: 'manual', product: 'python', version: '3.14.10', versionOrigin: 'log',
    })
    expect(resolveEnvironment('Python 3.14.10', { product: 'pip' }).version).toBeUndefined()
  })

  it('retains ranges and competing claims without picking a release', () => {
    const inferred = resolveEnvironment('  + Exception Group Traceback (most recent call last):')
    expect(inferred).toMatchObject({ origin: 'range', product: 'python', range: { min: '3.11' } })
    expect(inferred.version).toBeUndefined()
    expect(compareEnvironment(inferred, { products: ['python'], min: '3.13' })).toBe('unknown')
    expect(compareEnvironment(inferred, { products: ['python'], before: '3.11' })).toBe('incompatible')
    expect(resolveEnvironment('Python 3.11.4\nPython 3.14.10').version).toBeUndefined()
    expect(resolveEnvironment('clang version 19.1.7\nPython 3.14.10').product).toBeUndefined()
    expect(resolveEnvironment('Apple clang version 17.0.0').version).toBeUndefined()
    expect(resolveEnvironment('code = "Python 3.14.10"').origin).toBe('all')
  })

  it('validates persisted values and avoids string ordering for release numbers', () => {
    expect(sanitizeEnvironment({ product: 'constructor', version: '3.99', standard: 'toString', query: 'secret' })).toEqual({
      product: undefined, version: undefined, standard: undefined, os: undefined,
    })
    const manual = resolveEnvironment('', { product: 'python', version: '3.10' })
    expect(compareEnvironment(manual, { products: ['python'], min: '3.9', before: '3.11' })).toBe('compatible')
    expect(compareEnvironment(manual, { products: ['python'], min: '3.10.5' })).toBe('unknown')
  })
})

describe('version-aware search', () => {
  it('keeps historical matches available when the selected version differs', () => {
    const result = searchErrors("ModuleNotFoundError: No module named 'distutils'", 'python',
      { product: 'python', version: '3.11.18' })
    expect(result.results).toEqual(expect.arrayContaining([expect.objectContaining({
      entry: expect.objectContaining({ id: 'python-distutils-removed' }), compatibility: 'incompatible',
    })]))
  })

  it('picks a matching official policy only when scope is known', () => {
    const old = searchErrors('re.error: missing ), unterminated subpattern', 'python', { product: 'python', version: '3.12.14' })
    const recent = searchErrors('Python 3.14.10\nre.PatternError: missing ), unterminated subpattern')
    expect(old.results[0].policy?.fix).toContain('re.error')
    expect(recent.results[0].policy?.fix).toContain('re.PatternError')
    expect(searchErrors('re.PatternError').results[0].policy).toBeUndefined()
  })

  it('keeps GCC severity policy separate from the C standard', () => {
    const log = "x.c:2: error: implicit declaration of function 'f'"
    for (const [version, severity] of [['13.4', 'warning'], ['14.2.0', 'error']] as const) {
      expect(searchErrors(log, 'c', { product: 'gcc', version, standard: 'c17' }).results[0].policy?.severity)
        .toBe(severity)
    }
    expect(searchErrors(log, 'c', { product: 'gcc', version: '14.2.0', standard: 'c89' }).results[0].policy).toBeUndefined()
  })

  it('extracts Python group and chained exception structure', () => {
    const log = [
      '  + Exception Group Traceback (most recent call last):',
      '  |   File "/private/job.py", line 4, in <module>',
      '  | ExceptionGroup: batch',
      '    | TypeError: invalid',
      'The above exception was the direct cause of the following exception:',
      'Traceback (most recent call last):',
      '  File "/private/job.py", line 6',
      'json.JSONDecodeError: Expecting property name enclosed in double quotes: line 1 column 2 (char 1)',
    ].join('\n')
    const result = searchErrors(log)
    expect(result.traceback).toEqual({
      frames: 2, groups: 1, directCauses: 1, handlingContexts: 0, exceptions: ['ExceptionGroup', 'TypeError', 'json.JSONDecodeError'],
    })
    expect(result.environment?.range).toEqual({ min: '3.11' })
    expect(JSON.stringify(result.traceback)).not.toContain('/private')
  })

  it('parses the MSVC banner and its standard option without guessing Windows', () => {
    const result = searchErrors('Microsoft (R) C/C++ Optimizing Compiler Version 19.40.33811 for x64\ncl /std:c17 x.c\nx.c(5,2): error C4013: unknown function')
    expect(result.environment).toMatchObject({ product: 'msvc', version: '19.40.33811', standard: 'c17' })
    expect(result.environment?.os).toBeUndefined()
    expect(result.status).toBe('no-results')
  })
})

describe('normalized Nu diagnostics', () => {
  it.each([
    ['Error: Attribute “data-hidden” not allowed on element “option” at this point.', 'html-unsupported-attribute'],
    ['Error: Element “x-custom” not allowed as child of element “ul” in this context.', 'html-invalid-child'],
    ['Error: Bad value “blue” for attribute “lang” on element “svg”: invalid format.', 'html-forbidden-attribute-value'],
    ['warning: A table row was 537 columns wide, which is less than the column count established by the first row (800).', 'html-table-row-count'],
    ['Error: Bad value “http://example.\norg” for attribute “src” on element “track”: Tab is not allowed.', 'html-forbidden-attribute-value'],
    ['parse-error-surrogate-in-input-stream', 'html-surrogate-in-input-stream'],
  ])('maps %s without storing the supplied operand', (query, id) => {
    const result = searchErrors(query, 'html')
    expect(result.results[0].entry.id).toBe(id)
    expect(JSON.stringify(result)).not.toContain('x-custom')
  })

  it('does not map CSS or similarly phrased unrelated input', () => {
    expect(searchErrors('Error: CSS: made up failure.', 'html').status).toBe('no-results')
    expect(searchErrors('Error: Attribute research was completed.', 'html').status).toBe('no-results')
  })
})
