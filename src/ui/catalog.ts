import { errorCatalog, LANGUAGES, type ErrorEntry, type Language, type Severity } from '../data'
import { compareEnvironment, resolveEnvironment, type EnvironmentSelection } from '../environment'

export const catalogById = new Map(errorCatalog.map(entry => [entry.id, entry]))
export const languageOrder = Object.keys(LANGUAGES) as Language[]
export const languageCounts = Object.fromEntries(languageOrder.map(language => [
  language, errorCatalog.filter(entry => entry.languages.includes(language)).length,
])) as Record<Language, number>
export const languageGlyphs: Record<Language, string> = { python: 'Py', c: 'C', cpp: 'C++', html: '</>' }
export const categories: Record<string, string> = {
  runtime: '런타임', syntax: '문법', compile: '컴파일', link: '링크', file: '파일', os: '운영체제',
  module: '모듈', async: '비동기', pip: '패키지 관리', attribute: '속성', parsing: '파싱',
  'content-model': '콘텐츠 모델', accessibility: '접근성', element: '요소', structure: '문서 구조', warning: '경고', validation: '유효성 검사',
}

export type View = 'search' | 'explore' | 'history' | 'settings'
export type Route = { view: View } | { view: 'detail'; id: string }
export type Theme = 'light' | 'dark' | 'system'

export function parseRoute(hash: string): Route {
  const segment = hash.replace(/^#/, '')
  if (segment === 'explore' || segment === 'history' || segment === 'settings') return { view: segment }
  if (segment.startsWith('error/')) return { view: 'detail', id: segment.slice('error/'.length) }
  return { view: 'search' }
}

export const historyKey = 'errix.viewed-errors.v1'
export const languageKey = 'errix.default-language.v1'
export const themeKey = 'errix.theme.v1'

export function stored(key: string) {
  try { return localStorage.getItem(key) } catch { return null }
}

export function persist(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
    return true
  } catch {
    return false
  }
}

export function readHistory(): string[] {
  try {
    const value: unknown = JSON.parse(stored(historyKey) ?? '[]')
    return Array.isArray(value) ? [...new Set(value.filter(
      (id): id is string => typeof id === 'string' && catalogById.has(id),
    ))].slice(0, 10) : []
  } catch { return [] }
}

export function readTheme(): Theme {
  const value = stored(themeKey)
  return value === 'light' || value === 'dark' ? value : 'system'
}

export function readDefaultLanguage(): Language | '' {
  const value = stored(languageKey)
  return value && Object.hasOwn(LANGUAGES, value) ? value as Language : ''
}

export function languageLabel(entry: ErrorEntry) {
  return entry.languages.map(language => LANGUAGES[language]).join(' / ')
}

export interface CatalogFilters {
  language: Language | ''
  text: string
  severity: Severity | ''
  category: string
  version: '' | 'applicable' | 'verified'
  history: '' | 'historical'
}

export const baseFilters: CatalogFilters = {
  language: '', text: '', severity: '', category: '', version: '', history: '',
}

function normalizeFilter(text: string) {
  return text.normalize('NFKC').toLowerCase().trim()
}

const searchable = new Map(errorCatalog.map(entry => [entry.id, normalizeFilter([
  entry.id, entry.name, entry.title, ...entry.messages, ...entry.keywords,
  ...(entry.spec_ids ?? []), ...(entry.patterns ?? []).map(pattern => pattern.text),
].join(' '))]))

export function filterCatalog(filters: CatalogFilters, environment: EnvironmentSelection) {
  const text = normalizeFilter(filters.text)
  const evidence = resolveEnvironment('', environment)
  return errorCatalog.filter(entry => {
    if (filters.language && !entry.languages.includes(filters.language)) return false
    if (filters.severity && entry.severity !== filters.severity) return false
    if (filters.category && entry.category !== filters.category) return false
    if (text && !searchable.get(entry.id)?.includes(text)) return false
    if (filters.history && !entry.lifecycle?.some(event =>
      ['removed', 'merged', 'renamed', 'deprecated'].includes(event.action),
    )) return false
    if (filters.version === 'applicable') {
      return [entry.applicability, ...(entry.policies ?? [])].some(profile =>
        compareEnvironment(evidence, profile) === 'compatible',
      )
    }
    if (filters.version === 'verified') {
      if (!environment.product || !environment.version || entry.verification.status !== 'example-verified') return false
      const labels = { python: 'CPython', pip: 'pip', gcc: 'GCC', clang: 'Clang', msvc: 'MSVC', nu: 'Nu Html Checker' }
      const prefix = `${labels[environment.product]} ${environment.version}`
      return entry.versions.some(version => version.startsWith(prefix) && !/^\d/.test(version.slice(prefix.length)))
    }
    return true
  })
}
