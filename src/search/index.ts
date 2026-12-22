import Fuse from 'fuse.js'
import { DATA_VERSION, errorCatalog, pythonHierarchy, type ErrorEntry, type Language, type Severity } from '../data'
import {
  compareEnvironment, resolveEnvironment, selectPolicy,
  type Compatibility, type DiagnosticPolicy, type EnvironmentEvidence, type EnvironmentSelection,
} from '../environment'
import { escapePattern, findNuType, normalize } from './nu'

export const ENGINE_VERSION = '1.3.0'
export const MAX_QUERY_LENGTH = 50_000
export type MatchKind = 'exact' | 'context' | 'typo'
export interface SearchMatch {
  entry: ErrorEntry
  kind: MatchKind
  evidence: string[]
  compatibility?: Compatibility
  policy?: DiagnosticPolicy
}
export interface LogDiagnostic {
  severity: Severity
  code?: string
  /** File base name with line and column. Directory paths are never returned. */
  location?: string
  message: string
  occurrences: number
  entryIds: string[]
}
export interface LogAnalysis {
  items: LogDiagnostic[]
  counts: Record<Severity, number>
  unmatched: number
  /** Index of the diagnostic to fix first. */
  primary: number
  truncated: boolean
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
const typescriptDiagnostic = /^(?:.+?\.[mc]?tsx?(?:\(\d+,\d+\):|:\d+:\d+ -)\s*)?(error|warning|message)\s+(TS\d{4,5}):\s*(.+)$/i
const javaThrowable = /^(?:Exception in thread "[^"]*"\s+|Caused by:\s+)?((?:java|javax|jdk)\.[\w.$]+(?:Exception|Error)\b.*)$/
const javaFrame = /^\s*at [\w.$/<>]+\((?:[\w$]+\.java:\d+|Native Method|Unknown Source)\)/m
const javascriptSignal = /^\s*at (?:.*[( ])?(?:node:[\w/]+|(?:file:\/\/)?[^\s()]+\.[mc]?jsx?):\d+:\d+\)?\s*$|^Uncaught\b|^(?:\w*Error) \[ERR_[A-Z0-9_]+\]|^Node\.js v\d|^\s*code: 'ERR_[A-Z0-9_]+'/m
const javascriptError = /^(?:Uncaught\s+(?:\(in promise\)\s+)?)?((?:[A-Z]\w*)?(?:Error|Exception)(?: \[[A-Z0-9_]+\])?:.*)$/
/** Error names that Python and JavaScript both define; the name alone does not identify a language. */
const sharedNames = /^(?:[|+\s-]+)?(?:TypeError|SyntaxError|ReferenceError)\b/

const extensionLanguages: ReadonlyArray<readonly [RegExp, Language]> = [
  [/\.c$/, 'c'], [/\.(?:cpp|cc|cxx|hpp)$/i, 'cpp'], [/\.C$/, 'cpp'], [/\.html?$/i, 'html'],
  [/\.[mc]?jsx?$/i, 'javascript'], [/\.[mc]?tsx?$/i, 'typescript'], [/\.java$/, 'java'], [/\.css$/i, 'css'],
]

const MAX_ANALYSIS_ITEMS = 30
const codePatterns = [
  /^(TS\d{4,5}|[A-Z]{1,3}\d{4})\b/, /\[(ERR_[A-Z0-9_]+)\]/, /\b(ERR_[A-Z0-9_]+)\b/, /(\[Errno \d+\])/,
  /^(E[A-Z]{3,})\b/, /\[(-W[\w=+-]+)\]$/, /^(?:[\w$]+\.)*([A-Z]\w*(?:Error|Exception|Warning))\b/,
  /\bstatus of (\d{3})\b/,
]
const diagnosticCode = (message: string) => {
  for (const pattern of codePatterns) {
    const found = pattern.exec(message)
    if (found) return found[1]
  }
}
const at = (file: string, line: string, column?: string) =>
  `${file.split(/[\\/]/).pop()}:${line}${column ? `:${column}` : ''}`
const compilerPosition = /^.+?(?::(\d+)(?:[:.](\d+))?|\((\d+)(?:,(\d+))?\))/
const pythonFrame = /^(?:\|\s*)?File "(.+)", line (\d+)/
const scriptFrame = /^at (?:.*[( ])?((?:file:\/\/)?[^\s()]+?):(\d+)(?::(\d+))?\)?$/

function logSignals(input: string) {
  const items = new Map<string, Omit<LogDiagnostic, 'entryIds'>>()
  let pending: Omit<LogDiagnostic, 'entryIds'> | undefined
  let frameLocation: string | undefined
  let rootCause: string | undefined
  const diagnostics = new Map<string, Severity | undefined>()
  const traceback = { frames: 0, groups: 0, directCauses: 0, handlingContexts: 0, exceptions: [] as string[] }
  let tracebackActive = false
  function add(message: string, level?: string, location?: string) {
    const severity = level?.toLowerCase()
    const known = severity === 'warning' || severity === 'info' ? severity : severity ? 'error' : undefined
    const key = normalize(message)
    diagnostics.set(key, known)
    let item = items.get(key)
    if (item) item.occurrences++
    else {
      item = { severity: known ?? (/warning/i.test(message.split(':', 1)[0]) ? 'warning' : 'error'),
        code: diagnosticCode(message), location: location ?? frameLocation, message: message.slice(0, 300), occurrences: 1 }
      items.set(key, item)
    }
    pending = item.location ? undefined : item
    return key
  }
  const languages = new Set<Language>()
  const hasTraceback = input.includes('Traceback (most recent call last):')
  const javascript = !hasTraceback && javascriptSignal.test(input)
  if (javascript) languages.add('javascript')
  if (javaFrame.test(input)) languages.add('java')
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
    const frame = pythonFrame.exec(value)
    if (frame) frameLocation = at(frame[1], frame[2])
    const stack = value.startsWith('at ') ? scriptFrame.exec(value) : null
    if (stack) {
      // Java and JavaScript list the throwing frame after the message.
      if (pending && !stack[1].startsWith('node:')) {
        pending.location = at(stack[1], stack[2], stack[3])
        pending = undefined
      }
      continue
    }
    const position = compilerPosition.exec(value)
    const location = position && /^[^:(]*[\w-]\.\w+[:(]|^[A-Za-z]:\\|^\.{0,2}\//.test(value)
      ? at(value.slice(0, value.search(/:\d+|\(\d+/)), position[1] ?? position[3], position[2] ?? position[4])
      : undefined
    const typed = typescriptDiagnostic.exec(value)
    if (typed) {
      languages.add('typescript')
      add(`${typed[2]}: ${typed[3]}`, typed[1] === 'message' ? 'info' : typed[1], location)
      continue
    }
    const thrown = javaThrowable.exec(value)
    if (thrown) {
      languages.add('java')
      const key = add(thrown[1])
      // The innermost "Caused by" is the root cause.
      if (value.startsWith('Caused by:')) rootCause = key
      continue
    }
    const script = javascript ? javascriptError.exec(value) ?? /^code: '([A-Z][A-Z0-9_]+)',?$/.exec(value) : null
    if (script) {
      add(script[1])
      continue
    }
    const microsoft = value.includes(')') ? msvcDiagnostic.exec(value) : null
    const compiler = compilerDiagnostic.exec(value) ?? (microsoft && [
      microsoft[0], microsoft[1], microsoft[2], `${microsoft[3]}: ${microsoft[4]}`,
    ])
    const warning = pythonWarning.exec(value)
    if (compiler) {
      const [, file, level, message] = compiler
      const known = extensionLanguages.find(([extension]) => extension.test(file))
      if (known) languages.add(known[1])
      add(level.toLowerCase() === 'runtime error' ? `runtime error: ${message}` : message, level, location)
    } else if (pythonDiagnostic.test(value) || (warning && pythonDiagnostic.test(warning[2]))) {
      if (tracebackActive || warning || !sharedNames.test(value)) languages.add('python')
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
  return { diagnostics, items, rootCause, language: languages.size === 1 ? [...languages][0] : null,
    traceback: tracebackActive ? traceback : undefined }
}

const languageTags: ReadonlyArray<readonly [string, Language]> = [
  ['python|파이썬', 'python'], ['g\\+\\+|c\\+\\+|cpp', 'cpp'], ['html', 'html'], ['gcc|c언어|c 언어', 'c'],
  ['javascript|js|node\\.js|nodejs|자바스크립트', 'javascript'], ['typescript|tsc|타입스크립트', 'typescript'],
  ['javac|java|jvm|자바', 'java'], ['css|스타일시트', 'css'],
]
const tagPatterns = languageTags.map(([words, language]) => [new RegExp(
  `(?:^|[^\\p{L}\\p{N}_])(?:${words})(?:에서|으로|은|는|의)?(?=$|[^\\p{L}\\p{N}_+])`, 'u',
), language] as const)

function inferLanguage(input: string): Language | null {
  const text = normalize(input)
  const languages = tagPatterns.filter(([pattern]) => pattern.test(text)).map(([, language]) => language)
  return languages.length === 1 ? languages[0] : null
}

function analyze(
  items: ReadonlyMap<string, Omit<LogDiagnostic, 'entryIds'>>, matches: ReadonlyMap<string, string[]>, rootCause?: string,
): LogAnalysis | undefined {
  if (!items.size) return
  const all = [...items].map(([key, item]) => ({ key, ...item, entryIds: matches.get(key) ?? [] }))
  const counts = { error: 0, warning: 0, info: 0 }
  for (const item of all) counts[item.severity] += item.occurrences
  const root = all.findIndex(item => item.key === rootCause)
  const first = root >= 0 ? root : Math.max(0, all.findIndex(item => item.severity === 'error'))
  const start = first >= MAX_ANALYSIS_ITEMS ? first : 0
  return {
    items: all.slice(start, start + MAX_ANALYSIS_ITEMS).map(({ key: _, ...item }) => item),
    counts, unmatched: all.filter(item => !item.entryIds.length).length,
    primary: first - start, truncated: all.length > MAX_ANALYSIS_ITEMS,
  }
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
  return searchWithAnalysis(input, manualLanguage, selection).response
}

/** The analysis quotes log lines for on-screen display, so it stays separate from the search response. */
export function searchWithAnalysis(
  input: unknown, manualLanguage?: Language, selection?: EnvironmentSelection,
): { response: SearchResponse; analysis?: LogAnalysis } {
  let analysis: LogAnalysis | undefined
  const response = search(input, manualLanguage, selection, value => { analysis = value })
  return { response, analysis }
}

function search(
  input: unknown, manualLanguage: Language | undefined, selection: EnvironmentSelection | undefined,
  report: (analysis: LogAnalysis | undefined) => void,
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
    : environment.product === 'node' ? 'javascript'
    : environment.product === 'tsc' ? 'typescript'
    : environment.product === 'jdk' ? 'java'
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
  const lineMatches = new Map<string, string[]>()
  for (const [line, level] of query) {
    const candidates: Array<Ranked & { specific: boolean }> = []
    for (const word of new Set(tokens(line))) {
      for (const { entry, text, value, pattern, isName } of exactByToken.get(word) ?? []) {
        if (!accepts(entry)) continue
        // "SomethingError: ..." is a runtime format that the TypeScript compiler and CSS checker never print.
        if (/^[a-z]+error: /.test(line) && (entry.language === 'typescript' || entry.language === 'css')) continue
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
    const family = (entry: ErrorEntry) => entry.exception ?? entry.name
    const specificFamilies = new Set(candidates.filter(match => match.specific).map(match => family(match.entry)))
    // A log line that only names a class cannot tell its subtypes apart: keep the general entry.
    const general = new Map<string, ErrorEntry>()
    for (const { entry, specific } of candidates) {
      const current = general.get(family(entry))
      if (!specific && (!current || (!current.exception && entry.exception))) general.set(family(entry), entry)
    }
    // A matched message outranks the bare name shared with another language's entry.
    const specificLanguages = new Set(candidates.filter(match => match.specific).flatMap(match => match.entry.languages))
    const matched: Array<{ id: string; score: number }> = []
    for (const { entry, score, evidence, specific } of candidates) {
      if (!specific && specificLanguages.size && !entry.languages.some(item => specificLanguages.has(item))) continue
      if (!specific && (specificFamilies.has(family(entry)) || general.get(family(entry)) !== entry)) continue
      matched.push({ id: entry.id, score })
      const previous = found.get(entry.id)
      if (previous) {
        previous.score = Math.max(previous.score, score)
        if (!previous.evidence.includes(evidence[0])) previous.evidence.push(evidence[0])
      } else {
        found.set(entry.id, { entry, kind: 'exact', score, evidence })
      }
    }
    lineMatches.set(line, [...new Set(matched.sort((a, b) => b.score - a.score).map(match => match.id))].slice(0, 3))
  }

  report(analyze(log.items, lineMatches, log.rootCause))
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
  // Asking for a code or class name alone lists every diagnosis filed under it.
  const isBareName = best !== undefined && normalize(input) === normalize(best.entry.name)
  if (best) {
    const results = ranked.filter(match => match.kind === best.kind && (
      best.kind === 'exact' || match.score >= best.score - 0.5
    )).slice(0, best.kind === 'exact' && isBareName ? 100 : 5).map(({ entry, kind, evidence }) => withEnvironment({ entry, kind, evidence }))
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
