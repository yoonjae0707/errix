import { SEVERITIES } from '../data'
import type { LogAnalysis as Analysis } from '../search'
import { catalogById } from './catalog'
import { Severity } from './ErrorDetails'

export function LogAnalysis({ analysis }: { analysis: Analysis }) {
  const { items, counts, unmatched, primary, truncated } = analysis
  return <section className="log-analysis panel" aria-labelledby="analysis-title">
    <h3 id="analysis-title">로그 분석</h3>
    <p className="muted">
      {(['error', 'warning', 'info'] as const).filter(level => counts[level])
        .map(level => `${SEVERITIES[level]} ${counts[level]}건`).join(' · ')}
      {unmatched ? ` · 카탈로그에 없는 진단 ${unmatched}종` : ''}
    </p>
    <ol>{items.map((item, index) => <li key={`${item.location}-${item.message}`}>
      <div className="metadata">
        <Severity level={item.severity} />
        {item.code && <code>{item.code}</code>}
        {item.location && <span>{item.location}</span>}
        {item.occurrences > 1 && <span>{item.occurrences}회</span>}
        {index === primary && items.length > 1 && <strong className="first-fix">먼저 확인</strong>}
      </div>
      <code className="analysis-message">{item.message}</code>
      {item.entryIds.length
        ? <ul>{item.entryIds.map(id => <li key={id}><a href={`#error/${id}`}>{catalogById.get(id)?.title}</a></li>)}</ul>
        : <p className="muted">카탈로그에 등록되지 않은 진단입니다.</p>}
    </li>)}</ol>
    {truncated && <p className="muted">진단이 많아 일부만 표시합니다.</p>}
  </section>
}
