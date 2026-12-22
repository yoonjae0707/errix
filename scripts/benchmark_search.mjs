import { performance } from 'node:perf_hooks'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const [baselinePath, currentPath] = process.argv.slice(2)
if (!baselinePath || !currentPath) {
  throw new Error('Pass the baseline and current Vite SSR bundle paths.')
}

const queries = [
  ['exact', 'IndexError: list index out of range'],
  ['context', '파이썬에서 딕셔너리 키가 없으면 어떻게 해결하나요?'],
  ['unrelated', 'weather forecast and an investing plan for early spring'],
  ['long replicated log', ('log.c:12:5: error: implicit declaration of function “puts”\n').repeat(800)],
  ['long distinct log', Array.from({ length: 700 }, (_, i) =>
    `log.c:${i}:5: error: unrecognized diagnostic ${i}\n`,
  ).join('') + 'log.c:701:5: error: implicit declaration of function “puts”'],
]
const engines = await Promise.all([baselinePath, currentPath].map(path =>
  import(pathToFileURL(resolve(path)).href),
))
console.log('case\tcharacters\tbaseline p50/p95 ms\tcurrent p50/p95 ms')
for (const [label, query] of queries) {
  const functions = engines.map(module => module.searchErrors)
  for (const run of functions) {
    for (let i = 0; i < 50; i++) run(query)
  }
  const samples = functions.map(() => [])
  for (let i = 0; i < 200; i++) {
    for (const j of i % 2 ? [1, 0] : [0, 1]) {
      const start = performance.now()
      functions[j](query)
      samples[j].push(performance.now() - start)
    }
  }
  const percentiles = samples.map(values => {
    values.sort((a, b) => a - b)
    return [0.5, 0.95].map(p => values[Math.ceil(values.length * p) - 1].toFixed(3)).join('/')
  })
  console.log([label, query.length, ...percentiles].join('\t'))
}
