import { useState } from 'react'
import { pythonHierarchy, SEVERITIES, type ErrorEntry } from '../data'
import { PRODUCTS, STANDARDS, SYSTEMS, type Compatibility, type DiagnosticPolicy, type EnvironmentEvidence, type LifecycleAction, type Product } from '../environment'
import { categories, languageLabel } from './catalog'
import { Icon } from './Icon'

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

  return <div className="code-example">
    <div className="code-toolbar">
      <strong>{label}</strong>
      <button type="button" className="compact-button" aria-label={`${label} 복사`} onClick={copy}><Icon name="copy" size={15} />복사</button>
    </div>
    <pre tabIndex={0} aria-label={label}><code>{code}</code></pre>
    <p className="copy-status" role="status">{status}</p>
  </div>
}

function SmartFix({ checks }: { checks: string[] }) {
  const [checked, setChecked] = useState<number[]>([])
  return <fieldset className="smart-fix panel">
    <legend>Smart Fix 점검 목록</legend>
    <div className="fix-progress">
      <progress aria-label="점검 진행률" value={checked.length} max={checks.length} />
      <span role="status">{checked.length}/{checks.length} 항목 확인</span>
    </div>
    <ol>{checks.map((check, index) => <li key={check}>
      <label><input type="checkbox" checked={checked.includes(index)} onChange={event => {
        const enabled = event.currentTarget.checked
        setChecked(previous => enabled ? [...previous, index] : previous.filter(item => item !== index))
      }} /><span>{check}</span></label>
    </li>)}</ol>
    <p className="muted">수정 후 원래 명령이나 검사기를 다시 실행해 해결 여부를 확인하세요.</p>
  </fieldset>
}

const lifecycleLabels: Record<LifecycleAction, string> = {
  introduced: '도입', removed: '삭제', deprecated: '사용 중단 권고', merged: '통합',
  renamed: '이름 변경', 'condition-changed': '발생 조건 변경', 'severity-changed': '심각도 변경',
}

export function Severity({ level }: { level: ErrorEntry['severity'] }) {
  return <span className={`severity severity-${level}`}><span aria-hidden="true" />{SEVERITIES[level]}</span>
}

export function EnvironmentSummary({ evidence }: { evidence: EnvironmentEvidence }) {
  const detail = [
    evidence.product && PRODUCTS[evidence.product],
    (evidence.version && evidence.origin === 'manual' && evidence.versionOrigin === 'log' ? `${evidence.version} (로그)` : evidence.version) ?? (evidence.range?.min ? `${evidence.range.min} 이상 가능` : ''),
    evidence.standard && (evidence.standardFlag ? `${STANDARDS[evidence.standard]} (${evidence.standardFlag})` : STANDARDS[evidence.standard]),
    evidence.os && SYSTEMS[evidence.os],
  ].filter(Boolean).join(' · ')
  const origin = { manual: '환경 설정', log: '로그에 표시된 환경', range: '로그 형식으로 추정한 범위', all: '전체 버전 검색' }[evidence.origin]

  return <div className="environment-summary">
    <p><Icon name="terminal" size={16} />{origin}{detail ? ` · ${detail}` : ''}</p>
    {[...new Set(evidence.conflicts)].map(message => <p className="notice" key={message} role="status"><Icon name="alert" />{message}</p>)}
  </div>
}

export function ErrorDetails({ entry, policy, compatibility, back, evidence }: {
  entry: ErrorEntry
  policy?: DiagnosticPolicy
  compatibility?: Compatibility
  back: string
  evidence?: string[]
}) {
  const parents = entry.exception ? pythonHierarchy[entry.exception] : undefined
  const introduced = entry.lifecycle?.find(event => event.action === 'introduced')

  return <article className="detail-page">
    <a className="back-link" href={back}><Icon name="back" />목록으로</a>
    <header className="page-heading detail-heading">
      <div className="metadata"><Severity level={entry.severity} /><span>{languageLabel(entry)}</span><span>{categories[entry.category] ?? entry.category}</span></div>
      <h1>{entry.title}</h1>
      <p className="technical-name">{entry.name}</p>
    </header>
    <div className="detail-grid">
      <div className="detail-main">
        <p className="message"><code>{entry.messages[0]}</code></p>
        {evidence?.length ? <p className="reason"><Icon name="search" size={15} />선정 근거 · {evidence.join(' / ')}</p> : null}
        {compatibility === 'incompatible' && <p className="notice" role="status"><Icon name="alert" />문서화된 적용 범위와 선택한 환경이 다릅니다.</p>}
        <section className="detail-section"><h2>발생 원인</h2><p>{entry.cause}</p>
          {parents?.length ? <p className="muted">상위 예외 · {parents.join(' / ')}</p> : null}
        </section>
        <section className="detail-section"><h2>해결 방법</h2><p>{policy?.fix ?? entry.fix}</p>
          {policy && <p className="muted">
            {policy.text} · {policy.verification.method === 'executed' ? '실행 검증' : '공식 정의 확인'}
            {' · '}{policy.verification.version}
            {policy.severity && policy.severity in SEVERITIES ? ` · 기본 진단 ${SEVERITIES[policy.severity as keyof typeof SEVERITIES]}` : ''}
            {policy.options?.length ? ` · 관련 옵션 ${policy.options.join(', ')}` : ''}
            {' · '}<a href={policy.source} target="_blank" rel="noreferrer">버전별 공식 출처</a>
          </p>}
          {entry.policies?.length ? <details className="disclosure"><summary>버전별 해결 방법과 진단 정책</summary>
            <ul>{entry.policies.map(item => <li key={item.text}><strong>{item.text}</strong><p>{item.fix}</p>
              <small>{item.verification.version} · {item.verification.method === 'executed' ? '실행 검증' : '공식 정의 확인'}</small>{' '}
              <a href={item.source} target="_blank" rel="noreferrer">공식 출처</a>
            </li>)}</ul>
          </details> : null}
        </section>
        {entry.bad && entry.good && <section className="detail-section"><h2>코드 비교</h2><div className="examples">
          <CodeExample label="오류 예제" code={entry.bad} /><CodeExample label="수정 예제" code={entry.good} />
        </div></section>}
        {entry.extra_source && <CodeExample label="함께 링크하는 두 번째 소스" code={entry.extra_source} />}
      </div>
      <aside className="detail-aside" aria-label="점검 및 출처">
        <SmartFix key={entry.id} checks={entry.checks} />
        <section className="panel details-meta">
          <h2>검증 및 출처</h2>
          <p className="verification"><Icon name={entry.verification.status === 'example-verified' ? 'check' : 'book'} />
            {entry.verification.status === 'example-verified' ? '예제 실행 검증' : '공식 정의 확인'}
          </p>
          <p className="muted">{entry.versions.join(' · ')}</p>
          {entry.verification.note && <p>{entry.verification.note}</p>}
          {introduced && <p>최초 도입 · {introduced.version}</p>}
          <ul className="source-links">{entry.sources.map((source, index) => <li key={source}>
            <a href={source} target="_blank" rel="noreferrer">공식 출처 {entry.sources.length > 1 ? index + 1 : ''}<Icon name="external" size={14} /></a>
          </li>)}</ul>
          {entry.lifecycle?.length ? <details className="disclosure"><summary>오류 수명주기</summary>
            <ul>{entry.lifecycle.map(event => <li key={`${event.product}-${event.version}-${event.action}`}>
              <strong>{PRODUCTS[event.product as Product] ?? event.product} {event.version} · {lifecycleLabels[event.action as LifecycleAction]}</strong>
              <p>{event.detail}</p><a href={event.source} target="_blank" rel="noreferrer">공식 출처</a>
            </li>)}</ul>
          </details> : null}
        </section>
      </aside>
    </div>
  </article>
}
