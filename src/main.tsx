import { StrictMode, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { errorCatalog, LANGUAGES, pythonHierarchy, SEVERITIES, type ErrorEntry, type Language } from './data'
import { DATA_VERSION, ENGINE_VERSION, MAX_QUERY_LENGTH, searchErrors, type SearchResponse } from './search'
import { EnvironmentSettings, readEnvironment } from './EnvironmentSettings'
import {
  PRODUCTS, STANDARDS, SYSTEMS, resolveEnvironment, selectPolicy,
  type Compatibility, type DiagnosticPolicy, type EnvironmentEvidence, type LifecycleAction, type Product,
} from './environment'
import './style.css'

const historyKey = 'errix.viewed-errors.v1'
const catalogById = new Map(errorCatalog.map(entry => [entry.id, entry]))
const reasons = { exact: '오류명 또는 메시지 일치', context: '관련 표현 일치', typo: '오타 가능성' }

function readHistory(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(historyKey) ?? '[]')
    return Array.isArray(saved) ? saved.filter(
      (id): id is string => typeof id === 'string' && catalogById.has(id),
    ).slice(0, 10) : []
  } catch {
    return []
  }
}

function CodeExample({ label, code }: { label: string; code: string }) {
  const [status, setStatus] = useState('')
  async function copy() {
    try {
      await navigator.clipboard.writeText(code)
      setStatus('복사했습니다.')
    } catch {
      setStatus('코드를 선택해 직접 복사해 주세요.')
    }
  }
  return <div className="example">
    <div className="example-header"><strong>{label}</strong><button onClick={copy}>복사</button></div>
    <pre><code>{code}</code></pre>
    <span role="status">{status}</span>
  </div>
}

function SmartFix({ checks }: { checks: string[] }) {
  const [checked, setChecked] = useState<number[]>([])
  return <fieldset className="smart-fix">
    <legend>Smart Fix 점검 목록</legend>
    <ol>{checks.map((check, index) => <li key={check}>
      <label><input type="checkbox" checked={checked.includes(index)} onChange={event =>
        setChecked(event.target.checked
          ? [...checked, index]
          : checked.filter(item => item !== index))
      } /> {check}</label>
    </li>)}</ol>
    <p role="status">{checked.length}/{checks.length} 항목 확인</p>
    <p>수정 후 원래 명령이나 검사기를 다시 실행해 해결 여부를 확인하세요.</p>
  </fieldset>
}

const lifecycleLabels: Record<LifecycleAction, string> = {
  introduced: '도입', removed: '삭제', deprecated: '사용 중단 권고', merged: '통합',
  renamed: '이름 변경', 'condition-changed': '발생 조건 변경', 'severity-changed': '심각도 변경',
}

function EnvironmentSummary({ evidence }: { evidence: EnvironmentEvidence }) {
  const detail = [
    evidence.product && PRODUCTS[evidence.product],
    (evidence.version && evidence.origin === 'manual' && evidence.versionOrigin === 'log' ? `${evidence.version} (로그)` : evidence.version) ?? (evidence.range?.min ? `${evidence.range.min} 이상 가능` : ''),
    evidence.standard && (evidence.standardFlag ? `${STANDARDS[evidence.standard]} (${evidence.standardFlag})` : STANDARDS[evidence.standard]),
    evidence.os && SYSTEMS[evidence.os],
  ].filter(Boolean).join(' · ')
  const origin = { manual: '환경 설정', log: '로그에 표시된 환경', range: '로그 형식으로 추정한 범위', all: '전체 버전 검색' }[evidence.origin]
  return <div className="environment-summary">
    <p>{origin}{detail ? ` · ${detail}` : ''}</p>
    {[...new Set(evidence.conflicts)].map(message => <p key={message} role="status">{message}</p>)}
  </div>
}

function ErrorDetails({ entry, policy, compatibility }: {
  entry: ErrorEntry; policy?: DiagnosticPolicy; compatibility?: Compatibility
}) {
  const parents = entry.exception ? pythonHierarchy[entry.exception] : undefined
  return <div className="detail">
    <p className="message"><code>{entry.messages[0]}</code></p>
    <h3>발생 원인</h3><p>{entry.cause}</p>
    {compatibility === 'incompatible' && <p className="mismatch" role="status">문서화된 적용 범위와 선택한 환경이 다릅니다.</p>}
    <h3>해결 방법</h3><p>{policy?.fix ?? entry.fix}</p>
    {policy && <p className="sources">
      {policy.text} · {policy.verification.method === 'executed' ? '실행 검증' : '공식 정의 확인'}
      {' · '}{policy.verification.version}
      {policy.severity && policy.severity in SEVERITIES ? ` · 기본 진단 ${SEVERITIES[policy.severity as keyof typeof SEVERITIES]}` : ''}
      {policy.options?.length ? ` · 관련 옵션 ${policy.options.join(', ')}` : ''}
      {' · '}<a href={policy.source} target="_blank" rel="noreferrer">버전별 공식 출처</a>
    </p>}
    {!policy && entry.policies?.length ? <details><summary>버전별 해결 방법</summary>
      <ul>{entry.policies.map(item => <li key={item.text}>{item.text} · {item.fix}
        {' · '}{item.verification.version} · {item.verification.method === 'executed' ? '실행 검증' : '공식 정의 확인'} <a href={item.source} target="_blank" rel="noreferrer">공식 출처</a>
      </li>)}</ul>
    </details> : null}
    {entry.lifecycle?.length ? <details><summary>오류 수명주기</summary>
      <ul>{entry.lifecycle.map(event => <li key={`${event.product}-${event.version}-${event.action}`}>
        {PRODUCTS[event.product as Product] ?? event.product} {event.version} · {lifecycleLabels[event.action as LifecycleAction]} · {event.detail}
        {' '}<a href={event.source} target="_blank" rel="noreferrer">공식 출처</a>
      </li>)}</ul>
    </details> : null}
    {entry.verification.note && <p>{entry.verification.note}</p>}
    {parents?.length ? <p>상위 예외 · {parents.join(' / ')}</p> : null}
    <SmartFix key={entry.id} checks={entry.checks} />
    {entry.bad && entry.good && <div className="examples">
      <CodeExample label="오류 예제" code={entry.bad} />
      <CodeExample label="수정 예제" code={entry.good} />
    </div>}
    {entry.extra_source && <CodeExample label="함께 링크하는 두 번째 소스" code={entry.extra_source} />}
    <p className="sources">{entry.versions.join(' · ')} · {entry.verification.status === 'example-verified' ? '예제 검증' : '자료 확인'} · {entry.sources.map((source, index) =>
      <a key={source} href={source} target="_blank" rel="noreferrer">공식 출처 {entry.sources.length > 1 ? index + 1 : ''}</a>)}
    </p>
  </div>
}

function App() {
  const [query, setQuery] = useState('')
  const [language, setLanguage] = useState<Language | ''>('')
  const [environment, setEnvironment] = useState(readEnvironment)
  const [response, setResponse] = useState<SearchResponse>()
  const [selected, setSelected] = useState('')
  const [history, setHistory] = useState(readHistory)
  const [view, setView] = useState<'search' | 'explore'>('search')

  function updateHistory(ids: string[]) {
    setHistory(ids)
    try {
      if (ids.length) localStorage.setItem(historyKey, JSON.stringify(ids))
      else localStorage.removeItem(historyKey)
    } catch {
      // Keep the current session usable if browser storage is disabled.
    }
  }

  function choose(id: string) {
    setSelected(id === selected ? '' : id)
    if (id !== selected) updateHistory([id, ...history.filter(previous => previous !== id)].slice(0, 10))
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSelected('')
    setResponse(searchErrors(query, language || undefined, environment))
  }

  const results = response?.results ?? []
  const activeEnvironment = response?.environment ?? resolveEnvironment('', environment)
  const entries = view === 'explore'
    ? errorCatalog.filter(entry => !language || entry.languages.includes(language))
    : results.map(match => match.entry)
  const statusMessage = response && {
    empty: '검색어 또는 오류 로그를 입력하세요.',
    invalid: '50,000자 이하의 텍스트를 입력하세요.',
    'no-results': '관련 오류를 찾지 못했습니다. 오류명이나 진단 메시지를 확인해 주세요.',
    uncertain: '입력에 해당할 수 있는 오류입니다. 사용 언어와 대표 메시지를 확인하세요.',
    matched: `관련 오류 ${results.length}개${response.language ? ` · ${LANGUAGES[response.language]}` : ''}`,
  }[response.status]

  return <>
    <header className="top"><div className="top-inner">
      <a className="brand" href="./">ERRIX<span>.</span></a>
      <nav aria-label="보기 선택">
        <button aria-pressed={view === 'search'} onClick={() => { setView('search'); setSelected('') }}>검색</button>
        <button aria-pressed={view === 'explore'} onClick={() => { setView('explore'); setSelected('') }}>오류 탐색</button>
      </nav>
    </div></header>
    <main>
      <section className="intro">
        <h1>{view === 'search' ? '프로그래밍 오류 검색' : '오류 탐색'}</h1>
        <p>오류의 원인과 해결 방법을 예제로 확인하세요.</p>
      </section>
      <form className="search-panel" onSubmit={submit}>
        {view === 'search' && <>
          <label htmlFor="query">검색어 또는 오류 로그</label>
          <textarea id="query" value={query} maxLength={MAX_QUERY_LENGTH}
            onChange={event => setQuery(event.target.value)} placeholder="예: IndexError 또는 0으로 나누면 왜 오류가 나나요?" />
        </>}
        <div className="controls">
          <div className="language"><label htmlFor="language">언어</label>
            <select id="language" value={language} onChange={event => { setLanguage(event.target.value as Language | ''); setSelected(''); setResponse(undefined) }}>
              <option value="">{view === 'search' ? '자동 감지' : '모든 언어'}</option>
              {Object.entries(LANGUAGES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </div>
          {view === 'search' && <button className="primary" type="submit">오류 검색</button>}
        </div>
      </form>
      <EnvironmentSettings settings={environment} onChange={settings => {
        setEnvironment(settings)
        setResponse(undefined)
        setSelected('')
      }} />
      {response?.environment && <EnvironmentSummary evidence={response.environment} />}
      {response?.traceback && <p className="environment-summary">
        Traceback · 프레임 {response.traceback.frames}개 · 그룹 {response.traceback.groups}개 · 직접 원인 {response.traceback.directCauses}개 · 처리 중 발생 {response.traceback.handlingContexts}개
      </p>}
      {view === 'search' && <p className="status" role="status">{statusMessage}</p>}
      <div className="results">
        {entries.map(entry => {
          const match = results.find(result => result.entry.id === entry.id)
          return <article key={entry.id} className="result">
            <h2><button className="result-toggle" aria-expanded={selected === entry.id} onClick={() => choose(entry.id)}>
              <span><small>{entry.languages.map(item => LANGUAGES[item]).join(" / ")} · {SEVERITIES[entry.severity]} · {entry.name}</small>{entry.title}</span>
              <span aria-hidden="true">{selected === entry.id ? '−' : '+'}</span>
            </button></h2>
            {view === 'search' && match && <p className="reason">{reasons[match.kind]} · {match.evidence.join(' / ')}</p>}
            {selected === entry.id && <ErrorDetails entry={entry} compatibility={match?.compatibility}
              policy={match?.policy ?? selectPolicy(entry.policies, activeEnvironment)} />}
          </article>
        })}
      </div>
      {history.length > 0 && <section className="history">
        <div className="history-heading"><h2>최근 본 오류</h2><button onClick={() => updateHistory([])}>기록 삭제</button></div>
        <ul>{history.map(id => <li key={id}><button onClick={() => {
          setView('explore')
          setLanguage('')
          setSelected(id)
          updateHistory([id, ...history.filter(previous => previous !== id)])
          requestAnimationFrame(() => {
            const opened = document.querySelector<HTMLButtonElement>('.result-toggle[aria-expanded="true"]')
            opened?.focus()
          })
        }}>{catalogById.get(id)?.title}</button></li>)}</ul>
      </section>}
    </main>
    <footer>ERRIX Search Engine {ENGINE_VERSION} · 데이터 {DATA_VERSION}</footer>
  </>
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
