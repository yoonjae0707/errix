import python from './python.json'
import c from './c.json'
import cpp from './cpp.json'
import html from './html.json'
import shared from './native.json'
import pythonExtra from './python-ext.json'
import cExtra from './c-ext.json'
import cppExtra from './cpp-ext.json'
import htmlExtra from './html-ext.json'
import javascript from './javascript.json'
import typescript from './typescript.json'
import java from './java.json'
import css from './css.json'
import http from './http.json'
import hierarchy from './python-hierarchy.json'
import type { Applicability, DiagnosticPolicy, LifecycleEvent } from '../environment'

export const DATA_VERSION = '1.3.0'
export const LANGUAGES = {
  python: 'Python', c: 'C', cpp: 'C++', html: 'HTML',
  javascript: 'JavaScript', typescript: 'TypeScript', java: 'Java', css: 'CSS',
} as const
export const SEVERITIES = { error: '오류', warning: '경고', info: '정보' } as const
export type Language = keyof typeof LANGUAGES
export type Severity = keyof typeof SEVERITIES

export interface DiagnosticPattern {
  text: string
  /** Match a distinctive fragment of a diagnostic with variable operands. */
  source?: string
  status?: string
}

interface RecordData {
  id: string
  language: string
  category: string
  name: string
  messages: string[]
  patterns?: DiagnosticPattern[]
  title: string
  cause: string
  fix: string
  bad: string
  good: string
  keywords: string[]
  environment: string
  sources: string[]
  severity: string
  versions: string[]
  checks: string[]
  exception?: string
  extra_source?: string
  spec_ids?: string[]
  applicability?: Applicability
  lifecycle?: LifecycleEvent[]
  policies?: DiagnosticPolicy[]
  verification: { pattern: string; mode: string; status: string; note?: string }
}

export interface ErrorEntry extends Omit<RecordData, 'language' | 'severity'> {
  language: Language
  languages: readonly Language[]
  severity: Severity
}

function records(rows: readonly RecordData[], ...languages: [Language, ...Language[]]): ErrorEntry[] {
  return rows.map(entry => ({ ...entry, language: languages[0], languages, severity: entry.severity as Severity }))
}

export const pythonHierarchy: Readonly<Record<string, readonly string[]>> = hierarchy
export const errorCatalog: readonly ErrorEntry[] = [
  ...records(python, 'python'),
  ...records(c, 'c'),
  ...records(cpp, 'cpp'),
  ...records(html, 'html'),
  ...records(shared, 'c', 'cpp'),
  ...records(pythonExtra, 'python'),
  ...records(cExtra, 'c'),
  ...records(cppExtra, 'cpp'),
  ...records(htmlExtra, 'html'),
  ...records(javascript, 'javascript'),
  ...records(typescript, 'typescript'),
  ...records(java, 'java'),
  ...records(css, 'css'),
  ...records(http, 'html'),
]
