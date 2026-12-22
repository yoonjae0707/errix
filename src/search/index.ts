import Fuse from 'fuse.js'
import { DATA_VERSION, errorCatalog, pythonHierarchy, type ErrorEntry, type Language, type Severity } from '../data'
import {
  compareEnvironment, resolveEnvironment, selectPolicy,
  type Compatibility, type DiagnosticPolicy, type EnvironmentEvidence, type EnvironmentSelection,
} from '../environment'
import { escapePattern, findNuType, normalize } from './nu'

export const ENGINE_VERSION = '1.2.0'
export const MAX_QUERY_LENGTH = 50_000
export type MatchKind = 'exact' | 'context' | 'typo'
export interface SearchMatch {
  entry: ErrorEntry
  kind: MatchKind
  evidence: string[]
  compatibility?: Compatibility
  policy?: DiagnosticPolicy
}
export interface SearchResponse {
  status: 'empty' | 'invalid' | 'no-results' | 'uncertain' | 'matched'
  language: Language | null
  results: SearchMatch[]
  environment?: EnvironmentEvidence
  traceback?: { frames: number; groups: number; directCauses: number; handlingContexts: number; exceptions: string[] }
}

const tokens = (value: string) => normalize(value).match(/[\p{L}\p{N}_]+/gu) ?? []
const tokenize = (value: string) => tokens(value).map(word => word.replace(
  /^([가-힣]{2,}?)(?:에서는|으로는|에서|에는|은|는|이|가|을|를|에|도)$/, '$1',
))

const includesPhrase = (query: string, phrase: string) => query.includes(phrase)
const phraseKey = (words: readonly string[]) => ` ${words.join(' ')} `
const generic = new Set(['error', 'runtime', 'exception', 'invalid', 'missing', 'type', 'out', 'range',
  'not', 'no', 'for', 'of', 'in', 'to', 'with', 'an', 'a', 'the', 'can', '오류', '에러', '범위', '없', '초과'])

const byId = new Map(errorCatalog.map(entry => [entry.id, entry]))
const exactByToken = new Map<string, Array<{
  entry: ErrorEntry
  text: string
  value: string
  pattern: RegExp
  isName: boolean
}>>()
const contextByToken = new Map<string, Set<number>>()
const index = errorCatalog.map((entry, position) => {
  const exact = [
    { text: entry.name, isName: true },
    ...(entry.spec_ids ?? []).map(text => ({ text, isName: true })),
    ...(entry.policies ?? []).flatMap(policy => policy.message ? [{ text: policy.message, isName: false }] : []),
    ...entry.messages.map(text => ({ text, isName: false })),
    ...(entry.patterns ?? []).map(({ text }) => ({ text, isName: false })),
  ]
  for (const { text, isName } of exact) {
    const value = normalize(text)
    const pattern = new RegExp(
      `(?:^|[^\\p{L}\\p{N}_-])${escapePattern(value)}(?=$|[^\\p{L}\\p{N}_-])`, 'u',
    )
    const anchor = tokens(value).sort((a, b) => b.length - a.length)[0]
    if (!anchor) continue
    const bucket = exactByToken.get(anchor) ?? []
    bucket.push({ entry, text, value, pattern, isName })
    exactByToken.set(anchor, bucket)
  }

  const context = [
    { text: entry.name, weight: 7 },
    ...entry.messages.map(text => ({ text, weight: 7 })),
    { text: entry.title, weight: 6 },
    ...entry.keywords.map(text => ({ text, weight: 5 })),
  ].map(({ text, weight }) => {
    const terms = tokenize(text)
    return { text, weight, phrase: phraseKey(terms), termCount: terms.length,
      distinctive: [...new Set(terms.filter(term => term.length >= 2 && !generic.has(term)))] }
  }).filter(({ distinctive }) => distinctive.length)
  for (const { distinctive } of context) {
    for (const word of distinctive) {
      const bucket = contextByToken.get(word) ?? new Set<number>()
      bucket.add(position)
      contextByToken.set(word, bucket)
    }
  }
  return { entry, context }
})

const fuzzy = new Fuse(index, {
  includeScore: true,
  ignoreLocation: true,
  threshold: 0.25,
  keys: [{ name: 'entry.name', weight: 3 }, { name: 'entry.keywords', weight: 2 }],
})

const pythonDiagnostic = new RegExp(
  `^(?:[|+\\s-]+)?(${Object.keys(pythonHierarchy).map(escapePattern).join('|')}|asyncio\\.exceptions\\.(?:CancelledError|InvalidStateError|TimeoutError)|re\\.error)(?::|$)`,
)
const compilerDiagnostic = /^(.+?):\d+(?::\d+|\.\d+(?:-\d+\.\d+)?)?:\s*((?:fatal )?error|warning|info|runtime error):\s*(.+)$/i
const linkerDiagnostic = /^(?:[\w/.-]*ld(?:\.exe)?:.*(?:undefined reference|multiple definition)|\S.*(?:undefined reference to|multiple definition of) [`'‘])/i
const msvcDiagnostic = /^(.+?)\(\d+(?:,\d+)?\)\s*:\s*((?:fatal )?error|warning)\s+([A-Z]+\d+):\s*(.*)$/i
const pythonWarning = /^(.*\.py):\d+:\s*(.+)$/i

function logSignals(input: string) {
  const diagnostics = new Map<string, Severity | undefined>()
  const traceback = { frames: 0, groups: 0, directCauses: 0, handlingContexts: 0, exceptions: [] as string[] }
  let tracebackActive = false
  function add(message: string, level?: string) {
    const severity = level?.toLowerCase()
    diagnostics.set(normalize(message), severity === 'warning' || severity === 'info' ? severity
      : severity ? 'error' : undefined)
  }
  const languages = new Set<Language>()
  const hasTraceback = input.includes('Traceback (most recent call last):')
  const lines = input.split(/\r?\n/)
  for (let index = 0; index < lines.length; index++) {
    let value = lines[index].trim()
    // Nu includes the offending attribute verbatim, including embedded newlines.
    if ((value.includes('Bad value “') || value.includes('bad value “')) &&
      !value.includes('” for attribute “') && /(?:^|:)\s*error:\s*bad value “/i.test(value)) {
      let joined = value
      for (let end = index + 1; end < lines.length && joined.length < 1500; end++) {
        if (/^\s*(?:error|warning|info):\s/i.test(lines[end])) break
        joined += ' ' + lines[end].trim()
        if (joined.includes('” for attribute “')) {
          value = joined
          index = end
          break
        }
      }
    }
    if (hasTraceback && /^[|+\s-]*(?:Exception Group )?Traceback \(most recent call last\):$/.test(value)) {
      tracebackActive = true
      if (value.includes('Exception Group Traceback')) traceback.groups++
      continue
    }
    if (tracebackActive) {
      if (/^(?:\|\s*)?File ".+", line \d+(?:, in .+)?$/.test(value)) traceback.frames++
      if (value === 'The above exception was the direct cause of the following exception:') traceback.directCauses++
      if (value === 'During handling of the above exception, another exception occurred:') traceback.handlingContexts++
    }
    const microsoft = value.includes(')') ? msvcDiagnostic.exec(value) : null
    const compiler = compilerDiagnostic.exec(value) ?? (microsoft && [
      microsoft[0], microsoft[1], microsoft[2], `${microsoft[3]}: ${microsoft[4]}`,
    ])
    const warning = pythonWarning.exec(value)
    if (compiler) {
      const [, file, level, message] = compiler
      if (/\.c$/.test(file)) languages.add('c')
      if (/\.(?:cpp|cc|cxx|hpp)$/i.test(file) || /\.C$/.test(file)) languages.add('cpp')
      if (/\.html?$/i.test(file)) languages.add('html')
      add(level.toLowerCase() === 'runtime error' ? `runtime error: ${message}` : message, level)
    } else if (pythonDiagnostic.test(value) || (warning && pythonDiagnostic.test(warning[2]))) {
      languages.add('python')
      const exception = pythonDiagnostic.exec(warning ? warning[2] : value)?.[1]
      if (tracebackActive && exception) traceback.exceptions.push(exception)
      add(warning ? warning[2] : value)
    } else if (linkerDiagnostic.test(value) || /^terminate called after throwing an instance of/i.test(value)) {
      if (value.includes('std::')) languages.add('cpp')
      add(value)
    } else if (/^(?:\S+\s+:\s+)?(?:fatal error|error|warning) [A-Z]+\d+:/i.test(value)) {
      add(value.replace(/^(?:\S+\s+:\s+)?(?:fatal error|error|warning)\s+/i, ''), 'error')
    } else if (/^(?:error|warning|info):\s/i.test(value)) {
      add(value.replace(/^[^:]+:\s*/, ''), value.split(':', 1)[0])
    }
  }
  return { diagnostics, language: languages.size === 1 ? [...languages][0] : null,
    traceback: tracebackActive ? traceback : undefined }
}

function inferLanguage(input: string): Language | null {
  const tags = normalize(input).match(/(?:^|[^\p{L}\p{N}_])(?:python|파이썬(?:에서|으로|은|는)?|g\+\+|c\+\+|cpp|html|gcc|c언어|c 언어)(?=$|[^\p{L}\p{N}_])/gu)
  const languages = new Set(tags?.map(tag => {
    if (/python|파이썬/.test(tag)) return 'python'
    if (/g\+\+|c\+\+|cpp/.test(tag)) return 'cpp'
    if (/html/.test(tag)) return 'html'
    return 'c'
  }))
  return languages.size === 1 ? [...languages][0] ?? null : null
}

function oneEdit(left: string, right: string) {
  if (Math.abs(left.length - right.length) > 1) return false
  const [short, long] = left.length <= right.length ? [left, right] : [right, left]
  let first = 0
  while (first < short.length && short[first] === long[first]) first++
  if (short.length !== long.length) return short.slice(first) === long.slice(first + 1)
  return short.slice(first + 1) === long.slice(first + 1)
    || (short[first] === long[first + 1] && short[first + 1] === long[first]
      && short.slice(first + 2) === long.slice(first + 2))
}

export function searchErrors(
  input: unknown, manualLanguage?: Language, selection?: EnvironmentSelection,
): SearchResponse {
  const language = manualLanguage ?? null
  if (typeof input !== 'string' || input.length > MAX_QUERY_LENGTH || /\0/.test(input)) {
    return { status: 'invalid', language, results: [] }
  }
  if (!input.trim()) return { status: 'empty', language, results: [] }
  const log = logSignals(input)
  const environment = resolveEnvironment(input, selection)
  const toolLanguage = environment.product === 'python' || environment.product === 'pip' ? 'python'
    : environment.product === 'nu' ? 'html'
    : environment.standard ? (environment.standard.startsWith('cpp') ? 'cpp' : 'c') : null
  const inferred = language ?? log.language ?? toolLanguage ?? (log.diagnostics.size ? null : inferLanguage(input))
  function compatibility(entry: ErrorEntry) {
    return compareEnvironment(environment, entry.applicability)
  }
  function withEnvironment(match: SearchMatch): SearchMatch {
    return { ...match, compatibility: compatibility(match.entry), policy: selectPolicy(match.entry.policies, environment) }
  }
  const query = log.diagnostics.size ? [...log.diagnostics] : [[normalize(input), undefined] as const]
  const accepts = (entry: ErrorEntry) => !inferred || entry.languages.includes(inferred)
  interface Ranked extends SearchMatch { score: number }
  const found = new Map<string, Ranked>()
  for (const [line, level] of query) {
    const candidates: Array<Ranked & { specific: boolean }> = []
    for (const word of new Set(tokens(line))) {
      for (const { entry, text, value, pattern, isName } of exactByToken.get(word) ?? []) {
        if (!accepts(entry)) continue
        const entireLine = line === value
        if (isName && entry.verification.status === 'definition-reviewed' && entry.exception
          && !entireLine && !(line.replace(/^[|+\s-]+/, '').startsWith(value + ':'))) continue
        if (!entireLine && !(value.length >= 5 && pattern.test(line))) continue
        candidates.push({
          entry, kind: 'exact', evidence: [text], specific: !isName || entireLine,
          score: value.length + (entireLine ? 1000 : 0),
        })
      }
    }
    if ((!inferred || inferred === 'html') && !candidates.some(candidate => candidate.entry.language === 'html')) {
      const rule = findNuType(line, level)
      const entry = rule && byId.get(rule.entry)
      if (entry) candidates.push({ entry, kind: 'exact', score: 10, evidence: [entry.name], specific: true })
    }
    const specificExceptions = new Set(candidates.filter(match => match.specific).map(match => match.entry.exception))
    for (const { entry, score, evidence, specific } of candidates) {
      if (!specific && entry.exception && specificExceptions.has(entry.exception)
        && candidates.some(match => match.specific && match.entry.exception === entry.exception && match.entry !== entry)) continue
      const previous = found.get(entry.id)
      if (previous) {
        previous.score = Math.max(previous.score, score)
        if (!previous.evidence.includes(evidence[0])) previous.evidence.push(evidence[0])
      } else {
        found.set(entry.id, { entry, kind: 'exact', score, evidence })
      }
    }
  }

  const ranked = [...found.values()]
  // A structured log needs a known diagnostic. Loose word overlaps are for prose only.
  if (!ranked.length && !log.diagnostics.size) {
    const terms = tokenize(query[0][0])
    const phrase = phraseKey(terms)
    const words = new Set(terms)
    const candidates = new Set<number>()
    for (const word of words) {
      for (const position of contextByToken.get(word) ?? []) candidates.add(position)
    }
    for (const position of candidates) {
      const { entry, context } = index[position]
      if (!accepts(entry)) continue
      const supported = context.flatMap(({ text, weight, phrase: key, termCount, distinctive }) => {
        if (includesPhrase(phrase, key)) return [{ text, score: weight + Math.min(termCount, 5) }]
        const overlap = distinctive.filter(term => words.has(term)).length
        return overlap >= 2 && overlap / distinctive.length >= 0.66
          ? [{ text, score: weight * 0.55 + overlap }] : []
      }).sort((a, b) => b.score - a.score)
      if (supported[0]) ranked.push({
        entry, kind: 'context', score: supported[0].score,
        evidence: [...new Set(supported.map(({ text }) => text))].slice(0, 2),
      })
    }
  }
  const priority = { compatible: 2, unknown: 1, incompatible: 0 }
  ranked.sort((a, b) => priority[compatibility(b.entry)] - priority[compatibility(a.entry)] || b.score - a.score)
  const best = ranked[0]
  if (best) {
    const results = ranked.filter(match => match.kind === best.kind && (
      best.kind === 'exact' || match.score >= best.score - 0.5
    )).slice(0, 5).map(({ entry, kind, evidence }) => withEnvironment({ entry, kind, evidence }))
    const possibleLanguages = best.entry.languages.filter(candidate =>
      results.every(match => match.entry.languages.includes(candidate)),
    )
    const ambiguous = (!inferred && possibleLanguages.length !== 1)
      || (best.kind === 'context' && results.length > 1)
    return { status: ambiguous ? 'uncertain' : 'matched', language: inferred ?? (ambiguous ? null : possibleLanguages[0]), results,
      environment, traceback: log.traceback }
  }

  const typo = tokens(input).filter(word => word.length >= 6 && /^[\da-z_]+$/.test(word))
  if (!log.diagnostics.size && typo.length === 1 && tokens(input).length <= 4) {
    const candidates = fuzzy.search(typo[0]).filter(({ item }) =>
      accepts(item.entry)
      && [item.entry.name, ...item.entry.keywords].some(alias => oneEdit(typo[0], normalize(alias))),
    )
    if (candidates.length === 1) {
      const { entry } = candidates[0].item
      return { status: 'uncertain', language: inferred ?? (entry.languages.length === 1 ? entry.language : null),
        results: [withEnvironment({ entry, kind: 'typo', evidence: [typo[0]] })], environment }
    }
  }
  return { status: 'no-results', language: inferred, results: [], environment, traceback: log.traceback }
}

export { DATA_VERSION }
