import { describe, expect, it } from 'vitest'
import { baseFilters, filterCatalog, languageCounts, parseRoute } from './catalog'

describe('ERRIX catalog UI', () => {
  it('counts unique diagnoses and reuses shared entries under both languages', () => {
    expect(filterCatalog(baseFilters, {})).toHaveLength(1061)
    expect(languageCounts).toEqual({ python: 158, c: 106, cpp: 113, html: 198, javascript: 147, typescript: 155, java: 132, css: 61 })
    for (const language of ['c', 'cpp'] as const) {
      expect(filterCatalog({ ...baseFilters, language, text: 'native-include-not-found' }, {}))
        .toEqual([expect.objectContaining({ id: 'native-include-not-found' })])
    }
  })

  it('combines language, severity, category and case-insensitive text', () => {
    expect(filterCatalog({
      ...baseFilters, language: 'html', severity: 'warning', category: 'accessibility', text: 'EMPTY HEADING',
    }, {})).toEqual([expect.objectContaining({ id: 'html-empty-heading' })])
  })

  it('keeps removed and renamed entries available', () => {
    expect(filterCatalog({ ...baseFilters, history: 'historical', text: 'distutils' }, {}))
      .toEqual([expect.objectContaining({ id: 'python-distutils-removed' })])
  })

  it('distinguishes documented applicability from actual example execution', () => {
    const environment = { product: 'python', version: '3.14' } as const
    expect(filterCatalog({ ...baseFilters, version: 'applicable', text: 'PythonFinalizationError' }, environment))
      .toEqual([expect.objectContaining({ id: 'python-pythonfinalizationerror' })])
    expect(filterCatalog({ ...baseFilters, version: 'verified', text: 'PythonFinalizationError' }, environment)).toEqual([])
    expect(filterCatalog({ ...baseFilters, version: 'verified', text: 'distutils' }, environment))
      .toEqual([expect.objectContaining({ id: 'python-distutils-removed' })])
  })

  it.each(['search', '', '#', 'unknown'])('uses search for default or unknown hash %s', hash => {
    expect(parseRoute(hash)).toEqual({ view: 'search' })
  })

  it('supports static deep links without putting search text into the URL', () => {
    expect(parseRoute('#error/python-indexerror')).toEqual({ view: 'detail', id: 'python-indexerror' })
    expect(parseRoute('#explore')).toEqual({ view: 'explore' })
    expect(parseRoute('#settings')).toEqual({ view: 'settings' })
    expect(parseRoute('#history')).toEqual({ view: 'history' })
  })
})
