import types from '../data/nu-types.json'
import type { Severity } from '../data'

export const normalize = (value: string) => value.normalize('NFKC').toLowerCase()
  .replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim()

export const escapePattern = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const slots = {
  '{quoted}': '"[^"\\r\\n]{0,256}"',
  '{number}': '[0-9]{1,9}',
  '{tail}': '.{0,1500}',
} as const

const rules = new Map<string, {
  entry: string
  level: string
  type: string
  expression: RegExp
}[]>()

for (const rule of types) {
  const lead = rule.template.split(' ')[0]
  const fragments = rule.template.split(/(\{quoted\}|\{number\}|\{tail\})/g)
  const expression = new RegExp(
    '^' + fragments.map(part => slots[part as keyof typeof slots] ?? escapePattern(part)).join('') + '$', 'u',
  )
  const bucket = rules.get(lead) ?? []
  bucket.push({ ...rule, expression })
  rules.set(lead, bucket)
}

export function findNuType(line: string, level?: Severity) {
  const lead = line.split(' ', 1)[0]
  return rules.get(lead)?.find(rule =>
    (!level || level === rule.level) && rule.expression.test(line),
  )
}
