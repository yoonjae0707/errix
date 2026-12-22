export const PRODUCTS = {
  python: 'CPython', pip: 'pip', gcc: 'GCC', clang: 'Clang', msvc: 'MSVC', nu: 'Nu Html Checker',
  node: 'Node.js', tsc: 'TypeScript', jdk: 'JDK',
} as const
export const STANDARDS = {
  c89: 'C89/C90', c99: 'C99', c11: 'C11', c17: 'C17', c23: 'C23',
  cpp98: 'C++98', cpp03: 'C++03', cpp11: 'C++11', cpp14: 'C++14', cpp17: 'C++17', cpp20: 'C++20', cpp23: 'C++23', cpp26: 'C++26',
} as const
export const SYSTEMS = { linux: 'Linux', windows: 'Windows', macos: 'macOS' } as const
export type Product = keyof typeof PRODUCTS
export type Standard = keyof typeof STANDARDS
export type Platform = keyof typeof SYSTEMS

export interface VersionRange {
  min?: string
  /** The upper limit is exclusive. */
  before?: string
}
export interface EnvironmentSelection {
  product?: Product
  version?: string
  standard?: Standard
  os?: Platform
}
export interface EnvironmentEvidence extends EnvironmentSelection {
  range?: VersionRange
  standardFlag?: string
  origin: 'manual' | 'log' | 'range' | 'all'
  versionOrigin?: 'manual' | 'log'
  conflicts: string[]
}
export interface Applicability extends VersionRange {
  products?: readonly string[]
  standards?: readonly string[]
  systems?: readonly string[]
}
export type Compatibility = 'compatible' | 'incompatible' | 'unknown'
export type LifecycleAction = 'introduced' | 'removed' | 'deprecated' | 'merged' | 'renamed' | 'condition-changed' | 'severity-changed'

export interface LifecycleEvent {
  action: string
  product: string
  version: string
  detail: string
  source: string
}
export interface DiagnosticPolicy extends Applicability {
  text: string
  severity?: string
  options?: string[]
  fix?: string
  message?: string
  source: string
  verification: {
    method: string
    version: string
    detail: string
  }
}

const versionInput = /^\d{1,4}(?:\.\d{1,6}){0,3}$/
export const validVersion = (value: string) => versionInput.test(value)

function owns(value: unknown, labels: Record<string, string>): value is string {
  return typeof value === 'string' && Object.hasOwn(labels, value)
}

export function sanitizeEnvironment(value: unknown): EnvironmentSelection {
  if (!value || typeof value !== 'object') return {}
  const input = value as Record<string, unknown>
  const product = owns(input.product, PRODUCTS) ? input.product as Product : undefined
  const standard = owns(input.standard, STANDARDS) ? input.standard as Standard : undefined
  const os = owns(input.os, SYSTEMS) ? input.os as Platform : undefined
  const version = product && typeof input.version === 'string' && validVersion(input.version.trim())
    ? input.version.trim() : undefined
  return { product, version, standard, os }
}

function compareVersions(first: string, second: string) {
  const left = first.split('.').map(Number)
  const right = second.split('.').map(Number)
  for (let index = 0; index < Math.max(left.length, right.length); index++) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0)
    if (difference !== 0) return Math.sign(difference)
  }
  return 0
}

/** An input with only major/minor information covers the whole corresponding interval. */
function versionInterval(version: string): Required<VersionRange> {
  const parts = version.split('.').map(Number)
  parts[parts.length - 1]++
  return { min: version, before: parts.join('.') }
}

function compareIntervals(available: VersionRange, required: VersionRange): Compatibility {
  if ((available.before && required.min && compareVersions(available.before, required.min) <= 0)
    || (available.min && required.before && compareVersions(available.min, required.before) >= 0)) return 'incompatible'
  const aboveMinimum = !required.min || (available.min && compareVersions(available.min, required.min) >= 0)
  const belowMaximum = !required.before || (available.before && compareVersions(available.before, required.before) <= 0)
  return aboveMinimum && belowMaximum ? 'compatible' : 'unknown'
}

export function compareEnvironment(environment: EnvironmentEvidence, applicability?: Applicability): Compatibility {
  if (!applicability) return 'unknown'
  const dimensions = [
    [environment.product, applicability.products],
    [environment.standard, applicability.standards],
    [environment.os, applicability.systems],
  ] as const
  let unknown = false
  for (const [current, allowed] of dimensions) {
    if (!allowed?.length) continue
    if (current && !allowed.includes(current)) return 'incompatible'
    if (!current) unknown = true
  }
  if (applicability.min || applicability.before) {
    const range = environment.version ? versionInterval(environment.version) : environment.range
    if (!range) return 'unknown'
    const status = compareIntervals(range, applicability)
    if (status === 'incompatible') return status
    if (status === 'unknown') unknown = true
  }
  return unknown ? 'unknown' : 'compatible'
}

export function resolveEnvironment(input: string, manual: EnvironmentSelection = {}): EnvironmentEvidence {
  manual = sanitizeEnvironment(manual)
  const hasSelection = Boolean(manual.product || manual.standard || manual.os)
  const hasLogEvidence = /^[ \t+|$>]*(?:CPython\b|Python\b|pip\b|gcc\b|g\+\+|GNU C|(?:Apple |Debian |Ubuntu )?clang\b|Microsoft \(R\)|vnu\b|Nu Html Checker\b|Node\.js v|tsc\b|TypeScript\b|javac\b|openjdk\b|java version\b|Exception Group Traceback\b|cl(?:\.exe)?\b|-std=|\/std:|(?:os|platform|sys\.platform)\s*[:=])/im.test(input)
  if (!hasLogEvidence) {
    return { ...manual, origin: hasSelection ? 'manual' : 'all',
      versionOrigin: manual.version ? 'manual' : undefined, conflicts: [] }
  }
  const products = new Set<Product>()
  const versions = new Map<Product, Set<string>>()
  const standards = new Set<Standard>()
  const draftFlags = new Set<string>()
  const platforms = new Set<Platform>()
  const conflicts: string[] = []
  const banners = [
    ['python', /^(?:Python|CPython)\s+(\d+(?:\.\d+){1,3})(?=$|[\s(])/i],
    ['pip', /^pip\s+(\d+(?:\.\d+){1,3})(?=$|\s+from\b)/i],
    ['gcc', /^(?:gcc|g\+\+|GNU (?:C\+\+|C))(?:\s*\([^)]*\))?\s+(?:version\s+)?(\d+(?:\.\d+){1,3})(?=$|[\s(])/i],
    ['clang', /^(?:(?:Apple|Debian|Ubuntu)\s+)?clang version\s+(\d+(?:\.\d+){1,3})(?=$|[\s(])/i],
    ['msvc', /^Microsoft \(R\) C\/C\+\+ Optimizing Compiler Version\s+(\d+(?:\.\d+){1,3})(?=$|\s)/i],
    ['nu', /^(?:vnu(?:\.jar)?|Nu Html Checker)\s+(?:version\s+)?(\d+(?:\.\d+){1,3})(?=$|\s)/i],
    ['node', /^Node\.js v(\d+(?:\.\d+){1,3})(?=$|\s)/i],
    ['tsc', /^(?:tsc|TypeScript)\s+(?:Version\s+)?(\d+(?:\.\d+){1,3})(?=$|[\s-])/i],
    ['jdk', /^(?:javac|(?:openjdk|java) version)\s+"?(\d+(?:\.\d+){0,3})(?=$|[\s"_+-])/i],
  ] as const
  for (const raw of input.split(/\r?\n/)) {
    const line = raw.trim()
    const platform = /^(?:os|platform|sys\.platform)\s*[:=]\s*["']?(linux|win32|windows|darwin|macos)\b/i.exec(line)?.[1].toLowerCase()
    if (platform) platforms.add(platform === 'linux' ? 'linux' : /^win/.test(platform) ? 'windows' : 'macos')
    const banner = banners.find(([, matcher]) => matcher.test(line))
    if (banner) {
      const [product, matcher] = banner
      // Apple Clang has a different release series from upstream Clang.
      if (/^Apple clang/i.test(line)) {
        conflicts.push('Apple Clang 버전은 upstream Clang 버전으로 해석할 수 없습니다.')
        continue
      }
      const version = matcher.exec(line)?.[1]
      if (version && validVersion(version)) {
        products.add(product)
        const candidates = versions.get(product) ?? new Set<string>()
        candidates.add(version)
        versions.set(product, candidates)
      }
    }
    // Accept flags from command echoes, not source excerpts or error text.
    if (/^(?:[$>]\s*)?(?:gcc|g\+\+|clang(?:\+\+)?|cl(?:\.exe)?)\s/i.test(line) || /^(?:-std=|\/std:)/i.test(line)) {
      for (const flag of line.matchAll(/(?:^|\s)(?:-std=|\/std:)(gnu|c)(\+\+)?(89|90|99|11|17|18|23|26|98|03|14|20|2x|2a|2b|2c)(?=$|\s)/gi)) {
        const family = flag[2] ? 'cpp' : 'c'
        const dialect = flag[3].toLowerCase()
        const number = { c2x: '23', cpp2a: '20', cpp2b: '23', cpp2c: '26' }[(family + dialect) as 'c2x' | 'cpp2a' | 'cpp2b' | 'cpp2c']
          ?? dialect.replace(/^90$/, '89').replace(/^18$/, '17')
        const standard = family+number
        if (owns(standard, STANDARDS)) {
          standards.add(standard as Standard)
          if (dialect.startsWith('2') && /[a-z]$/.test(dialect)) draftFlags.add(flag[0].trim())
        }
      }
    }
  }
  const inferredRange = /^[ \t+|]*Exception Group Traceback \(most recent call last\)/m.test(input)
    ? { min: '3.11' } : undefined
  if (products.size > 1 && !manual.product) conflicts.push('로그에 여러 실행 도구의 버전이 있습니다.')
  const loggedProduct = products.size === 1 ? [...products][0] : undefined
  const product = manual.product ?? loggedProduct ?? (products.size === 0 && inferredRange ? 'python' : undefined)
  if (manual.product && products.size && !products.has(manual.product)) conflicts.push('선택한 실행 도구와 로그의 도구가 다릅니다.')
  const explicitVersions = product ? versions.get(product) : undefined
  if ((explicitVersions?.size ?? 0) > 1) conflicts.push('로그에 같은 도구의 버전이 여러 개 있습니다.')
  const explicitVersion = explicitVersions?.size === 1 ? [...explicitVersions][0] : undefined
  if (manual.version && explicitVersion &&
    compareIntervals(versionInterval(manual.version), versionInterval(explicitVersion)) === 'incompatible') {
    conflicts.push('선택한 버전과 로그에 표시된 버전이 다릅니다.')
  }
  const version = manual.version ?? explicitVersion
  const range = !version && product === 'python' && !explicitVersions?.size ? inferredRange : undefined
  const loggedStandard = standards.size === 1 ? [...standards][0] : undefined
  if (standards.size > 1) conflicts.push('로그에 언어 표준 옵션이 여러 개 있습니다.')
  if (manual.standard && loggedStandard && manual.standard !== loggedStandard) conflicts.push('선택한 언어 표준과 로그의 옵션이 다릅니다.')
  const standard = manual.standard ?? loggedStandard
  const loggedOs = platforms.size === 1 ? [...platforms][0] : undefined
  if (platforms.size > 1) conflicts.push('로그에 운영체제 정보가 여러 개 있습니다.')
  if (manual.os && loggedOs && manual.os !== loggedOs) conflicts.push('선택한 운영체제와 로그의 운영체제가 다릅니다.')
  const origin = hasSelection ? 'manual'
    : loggedProduct || loggedStandard || loggedOs ? 'log' : range ? 'range' : 'all'
  return { product, version, standard, standardFlag: standard === loggedStandard && draftFlags.size === 1 ? [...draftFlags][0] : undefined,
    os: manual.os ?? loggedOs, range, origin,
    versionOrigin: manual.version ? 'manual' : explicitVersion ? 'log' : undefined, conflicts }
}

export function selectPolicy(policies: readonly DiagnosticPolicy[] | undefined, environment: EnvironmentEvidence) {
  const candidates = policies?.filter(policy => compareEnvironment(environment, policy) === 'compatible') ?? []
  return candidates.length === 1 ? candidates[0] : undefined
}
