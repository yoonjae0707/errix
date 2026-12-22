import { StrictMode, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { errorCatalog, LANGUAGES, SEVERITIES, type ErrorEntry, type Language, type Severity as SeverityLevel } from './data'
import { DATA_VERSION, ENGINE_VERSION, MAX_QUERY_LENGTH, searchWithAnalysis, type LogAnalysis as Analysis, type SearchResponse } from './search'
import { EnvironmentSettings, readEnvironment } from './EnvironmentSettings'
import { compareEnvironment, resolveEnvironment, selectPolicy, type EnvironmentSelection } from './environment'
import { ErrorDetails, EnvironmentSummary, Severity } from './ui/ErrorDetails'
import { Icon } from './ui/Icon'
import { LogAnalysis } from './ui/LogAnalysis'
import {
  baseFilters, catalogById, categories, filterCatalog, historyKey, languageCounts, languageGlyphs, languageKey,
  languageLabel, languageOrder, parseRoute, persist, readDefaultLanguage, readHistory, readTheme, themeKey,
  type CatalogFilters, type Theme, type View,
} from './ui/catalog'
import './style.css'

const views = [
  { id: 'search', label: '검색', icon: 'search' },
  { id: 'explore', label: '오류 탐색', icon: 'book' },
  { id: 'history', label: '최근 기록', icon: 'clock' },
  { id: 'settings', label: '설정', icon: 'gear' },
] as const
const reasons = { exact: '오류명·메시지 일치', context: '관련 표현 일치', typo: '오타 가능성' }
const routeHref = (view: View) => view === 'search' ? '#' : `#${view}`
const errorHref = (id: string) => `#error/${id}`
const languageOptions = languageOrder.map(language =>
  <option key={language} value={language}>{LANGUAGES[language]}</option>,
)

function EntryRow({ entry, reason }: { entry: ErrorEntry; reason?: string }) {
  return <li className="entry-row">
    <a className="entry-link" href={errorHref(entry.id)}>
      <span className="entry-text">
        <span className="metadata"><Severity level={entry.severity} /><span>{languageLabel(entry)}</span>
          <span>{categories[entry.category] ?? entry.category}</span></span>
        <strong>{entry.title}</strong>
        <code className="technical-name">{entry.name}</code>
        {reason && <small className="reason">{reason}</small>}
      </span>
      <Icon name="arrow" size={19} />
    </a>
  </li>
}

function Catalog({ filters, onChange, environment }: {
  filters: CatalogFilters; onChange: (filters: CatalogFilters) => void; environment: EnvironmentSelection
}) {
  const items = useMemo(() => filterCatalog(filters, environment), [filters, environment])
  const [shown, setShown] = useState(24)
  const change = (next: CatalogFilters) => {
    setShown(24)
    onChange(next)
  }

  return <section className="page-width">
    <header className="page-heading"><h1>오류 탐색</h1><p>카탈로그에 등록된 {errorCatalog.length}개 진단을 언어와 유형별로 찾아보세요.</p></header>
    <div className="catalog-languages" role="group" aria-label="카탈로그 언어">
      <button type="button" aria-pressed={!filters.language} onClick={() => change({ ...filters, language: '' })}>전체 <span>{errorCatalog.length}</span></button>
      {languageOrder.map(language => <button type="button" key={language} aria-pressed={filters.language === language}
        onClick={() => change({ ...filters, language })}>{LANGUAGES[language]} <span>{languageCounts[language]}</span></button>)}
    </div>
    <div className="catalog-layout">
      <aside className="filters panel" aria-label="카탈로그 필터">
        <div className="section-heading"><h2>필터</h2><button type="button" className="quiet-button" onClick={() => change(baseFilters)}>초기화</button></div>
        <label>진단 검색<input type="search" placeholder="오류명 또는 키워드" value={filters.text}
          onChange={event => change({ ...filters, text: event.target.value })} /></label>
        <label>심각도<select value={filters.severity} onChange={event => change({ ...filters, severity: event.target.value as SeverityLevel | '' })}>
          <option value="">전체 심각도</option>
          {Object.entries(SEVERITIES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select></label>
        <label>오류 유형<select value={filters.category} onChange={event => change({ ...filters, category: event.target.value })}>
          <option value="">전체 유형</option>
          {[...new Set(errorCatalog.map(entry => entry.category))].sort().map(category =>
            <option key={category} value={category}>{categories[category] ?? category}</option>,
          )}
        </select></label>
        <label>버전 조건<select value={filters.version} onChange={event => change({ ...filters, version: event.target.value as CatalogFilters['version'] })}>
          <option value="">전체 버전</option><option value="applicable">설정 환경에 적용되는 항목</option><option value="verified">설정 버전에서 실행 검증</option>
        </select></label>
        {filters.version && <p className="muted"><a href="#settings">설정에서 기준 환경 변경</a></p>}
        <label>수명주기<select value={filters.history} onChange={event => change({ ...filters, history: event.target.value as CatalogFilters['history'] })}>
          <option value="">전체 수명주기</option><option value="historical">삭제·통합·이름 변경·사용 중단 이력</option>
        </select></label>
      </aside>
      <section aria-label="카탈로그 결과">
        <p className="result-count" role="status">진단 {items.length}개</p>
        {items.length ? <>
          <ul className="entry-list">{items.slice(0, shown).map(entry => <EntryRow key={entry.id} entry={entry} />)}</ul>
          {items.length > shown && <button type="button" className="secondary-button load-more"
            onClick={() => setShown(current => current + 24)}>진단 더 보기 <Icon name="chevron" size={16} /></button>}
        </>
          : <div className="empty-state panel"><Icon name="search" size={25} /><h2>조건에 맞는 오류가 없습니다</h2><p>검색어나 필터를 변경해 주세요.</p></div>}
      </section>
    </div>
  </section>
}

function History({ ids, remove }: { ids: string[]; remove: (id?: string) => void }) {
  return <section className="page-width narrow">
    <header className="page-heading"><h1>최근 기록</h1><p>이 기기에서 최근 열람한 오류입니다.</p></header>
    {ids.length ? <>
      <div className="section-heading list-heading"><h2>열람한 오류 <span>{ids.length}</span></h2>
        <button className="secondary-button" type="button" onClick={() => remove()}>전체 삭제</button></div>
      <ul className="entry-list">{ids.map(id => {
        const entry = catalogById.get(id)!
        return <li className="entry-row history-row" key={id}>
          <a className="entry-link" href={errorHref(id)}><span className="entry-text">
            <span className="metadata">{languageLabel(entry)}</span><strong>{entry.title}</strong>
            <code className="technical-name">{entry.name}</code>
          </span><Icon name="arrow" size={18} /></a>
          <button type="button" className="icon-button" aria-label={`${entry.title} 기록 삭제`} onClick={() => remove(id)}><Icon name="close" /></button>
        </li>
      })}</ul>
    </> : <div className="empty-state panel"><Icon name="clock" size={26} /><h2>최근 열람 기록이 없습니다</h2><p>오류 상세를 열면 이곳에서 다시 찾을 수 있습니다.</p>
      <a className="secondary-button" href="#explore">오류 탐색 <Icon name="arrow" /></a>
    </div>}
  </section>
}

function Settings({ theme, changeTheme, defaultLanguage, changeLanguage, environment, changeEnvironment, historyCount, clearHistory }: {
  theme: Theme; changeTheme: (theme: Theme) => void
  defaultLanguage: Language | ''; changeLanguage: (language: Language | '') => void
  environment: EnvironmentSelection; changeEnvironment: (settings: EnvironmentSelection) => void
  historyCount: number; clearHistory: () => void
}) {
  const [notice, setNotice] = useState('')
  return <section className="page-width narrow">
    <header className="page-heading"><h1>설정</h1><p>이 기기의 검색 기본값과 화면 표시를 관리하세요.</p></header>
    <div className="settings-group panel">
      <section><h2>화면 테마</h2>
        <div className="theme-options" role="group" aria-label="화면 테마">
          {([{ id: 'light', label: '라이트', icon: 'sun' }, { id: 'dark', label: '다크', icon: 'moon' },
            { id: 'system', label: '시스템', icon: 'monitor' }] as const).map(item =>
            <button type="button" key={item.id} aria-pressed={item.id === theme} onClick={() => {
              changeTheme(item.id)
              setNotice('화면 테마를 적용했습니다.')
            }}><Icon name={item.icon} />{item.label}</button>,
          )}
        </div>
      </section>
      <section><h2>검색 기본값</h2>
        <label className="setting-label">기본 검색 언어<select value={defaultLanguage} onChange={event => {
          changeLanguage(event.target.value as Language | '')
          setNotice('기본 검색 언어를 적용했습니다.')
        }}><option value="">자동 감지</option>{languageOptions}</select></label>
        <EnvironmentSettings settings={environment} onChange={changeEnvironment} />
      </section>
      <section><h2>기록 및 개인정보</h2><p>검색어와 오류 로그는 기기 안에서 처리합니다. 열어 본 오류의 ID와 설정만 브라우저에 저장합니다.</p>
        <div className="settings-actions"><a className="secondary-button" href="#history">최근 기록 {historyCount}개</a>
          <button type="button" className="quiet-button" disabled={!historyCount} onClick={() => {
            clearHistory()
            setNotice('열람 기록을 삭제했습니다.')
          }}>전체 기록 삭제</button></div>
      </section>
      <section><h2>서비스 정보</h2>
        <dl className="versions"><div><dt>ESE</dt><dd>{ENGINE_VERSION}</dd></div><div><dt>오류 데이터</dt><dd>{DATA_VERSION}</dd></div><div><dt>디자인 시스템</dt><dd>EDS 1.0</dd></div></dl>
        <p>카탈로그는 {errorCatalog.length}개 진단을 다루며, 각 상세 화면에 공식 출처와 검증 상태가 표시됩니다. Windows MSVC 진단은 실행 검증 범위에 포함되지 않습니다.</p>
        <ul className="official-sources" aria-label="공식 자료">
          <li><a href="https://docs.python.org/3/library/exceptions.html" target="_blank" rel="noreferrer">Python <Icon name="external" size={13} /></a></li>
          <li><a href="https://gcc.gnu.org/onlinedocs/" target="_blank" rel="noreferrer">GCC <Icon name="external" size={13} /></a></li>
          <li><a href="https://clang.llvm.org/docs/DiagnosticsReference.html" target="_blank" rel="noreferrer">Clang <Icon name="external" size={13} /></a></li>
          <li><a href="https://html.spec.whatwg.org/" target="_blank" rel="noreferrer">WHATWG HTML <Icon name="external" size={13} /></a></li>
          <li><a href="https://nodejs.org/api/errors.html" target="_blank" rel="noreferrer">Node.js <Icon name="external" size={13} /></a></li>
          <li><a href="https://www.typescriptlang.org/docs/" target="_blank" rel="noreferrer">TypeScript <Icon name="external" size={13} /></a></li>
          <li><a href="https://docs.oracle.com/en/java/javase/21/" target="_blank" rel="noreferrer">Java <Icon name="external" size={13} /></a></li>
          <li><a href="https://www.w3.org/Style/CSS/" target="_blank" rel="noreferrer">W3C CSS <Icon name="external" size={13} /></a></li>
        </ul>
      </section>
    </div>
    <p className="sr-only" role="status">{notice}</p>
  </section>
}

function Search({ query, changeQuery, language, changeLanguage, environment, changeEnvironment, outcome, onSearch, onExplore }: {
  query: string; changeQuery: (query: string) => void
  language: Language | ''; changeLanguage: (language: Language | '') => void
  environment: EnvironmentSelection; changeEnvironment: (environment: EnvironmentSelection) => void
  outcome?: { query: string; response: SearchResponse; analysis?: Analysis }
  onSearch: (event?: FormEvent) => void; onExplore: (language: Language) => void
}) {
  const textarea = useRef<HTMLTextAreaElement>(null)
  const resultsHeading = useRef<HTMLHeadingElement>(null)
  const [pasteHint, setPasteHint] = useState('')
  const response = outcome?.response

  async function paste() {
    try {
      const text = await navigator.clipboard.readText()
      const allowed = text.slice(0, MAX_QUERY_LENGTH)
      changeQuery(allowed)
      setPasteHint(text.length > allowed.length ? '최대 50,000자까지 붙여넣었습니다.' : '')
    } catch {
      setPasteHint('검색창에 직접 붙여넣어 주세요.')
    }
    textarea.current?.focus()
  }

  useEffect(() => {
    if (response?.results.length || response?.status === 'no-results') resultsHeading.current?.focus()
  }, [response])

  return <div className={outcome ? 'search-screen has-outcome' : 'search-screen'}>
    <header className="hero">
      <div className="hero-symbol"><Icon name="terminal" size={25} /></div>
      <h1>오류에서 배움으로<span>.</span></h1>
      <p lang="en">Find. Learn. Fix.</p>
    </header>
    <form className="search-panel" onSubmit={onSearch}>
      <div className="query-area">
        <Icon name="search" size={22} />
        <label htmlFor="query" className="sr-only">검색어 또는 오류 로그</label>
        <textarea ref={textarea} id="query" spellCheck={false} maxLength={MAX_QUERY_LENGTH} value={query}
          onChange={event => { changeQuery(event.target.value); setPasteHint('') }}
          onKeyDown={event => {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) {
              event.preventDefault()
              onSearch()
            }
          }}
          placeholder="오류 메시지나 전체 로그를 붙여넣으세요" />
      </div>
      <div className="search-toolbar">
        <div className="search-tools">
          <label className="search-language"><span className="sr-only">언어</span>
            <select aria-label="언어" value={language} onChange={event => changeLanguage(event.target.value as Language | '')}>
              <option value="">언어 자동 감지</option>{languageOptions}
            </select>
          </label>
          <button type="button" className="quiet-button paste-button" onClick={() => void paste()}><Icon name="copy" size={15} />붙여넣기</button>
        </div>
        <button className="primary-button" type="submit">오류 검색<Icon name="arrow" size={19} /></button>
      </div>
      <p role="status" className={pasteHint ? 'paste-hint' : 'sr-only'}>{pasteHint}</p>
    </form>
    <div className="search-meta">
      <span className="privacy-line"><Icon name="shield" size={16} />검색어와 로그는 기기 안에서 처리됩니다.</span>
      <span className="shortcut" aria-label="Control 또는 Command와 Enter 키로 검색"><kbd>Ctrl / ⌘</kbd><kbd>↵</kbd></span>
    </div>
    <div className="search-environment"><EnvironmentSettings settings={environment} onChange={changeEnvironment} /></div>
    {outcome && response && <section className="search-results" aria-label="검색 결과">
      <div className="section-heading">
        <h2 ref={resultsHeading} tabIndex={-1}>검색 결과 {response.results.length > 0 && <span>{response.results.length}</span>}</h2>
        {response.language && <span className="language-tag">{LANGUAGES[response.language]}</span>}
      </div>
      {outcome.query.trim() && <p className="query-summary"><strong>검색어</strong> {outcome.query.trim().slice(0, 180)}{outcome.query.trim().length > 180 ? '…' : ''}</p>}
      {response.environment && <EnvironmentSummary evidence={response.environment} />}
      {response.traceback && <p className="muted">Traceback · 프레임 {response.traceback.frames}개 · 그룹 {response.traceback.groups}개 · 직접 원인 {response.traceback.directCauses}개 · 처리 중 발생 {response.traceback.handlingContexts}개</p>}
      {response.status === 'uncertain' && <p className="notice" role="status"><Icon name="alert" />여러 후보가 일치합니다. 언어와 대표 메시지를 확인해 주세요.</p>}
      {outcome.analysis && <LogAnalysis analysis={outcome.analysis} />}
      {response.results.length ? <ul className="entry-list">{response.results.map(match =>
        <EntryRow key={match.entry.id} entry={match.entry} reason={[
          reasons[match.kind], ...match.evidence,
          ...(match.compatibility === 'incompatible' ? ['실행 환경 불일치'] : []),
        ].join(' · ')} />,
      )}</ul> : <div className="empty-state panel" role="status">
        <Icon name="search" size={25} />
        <h3>{response.status === 'empty' ? '검색어 또는 오류 로그를 입력하세요' : response.status === 'invalid'
          ? '검색 입력을 확인해 주세요' : '관련 오류를 찾지 못했습니다'}</h3>
        <p>{response.status === 'invalid' ? '검색어는 50,000자까지 입력할 수 있습니다.' : '오류명, 대표 메시지 또는 언어 조건을 확인해 주세요.'}</p>
        <button className="secondary-button" type="button" onClick={() => textarea.current?.focus()}>검색어 수정</button>
      </div>}
    </section>}
    {!outcome && <section className="quick-section" aria-labelledby="quick-title">
      <div className="section-heading"><h2 id="quick-title">언어별 탐색</h2><a className="text-link" href="#explore">전체 보기 <Icon name="arrow" size={17} /></a></div>
      <div className="quick-grid">{languageOrder.map(item => <a key={item} className="language-card" href="#explore" onClick={() => onExplore(item)}>
        <span className="language-glyph">{languageGlyphs[item]}</span>
        <span><strong>{LANGUAGES[item]}</strong><small>{languageCounts[item]}개 진단</small></span>
        <Icon name="arrow" size={16} />
      </a>)}</div>
    </section>}
  </div>
}

function App() {
  const [route, setRoute] = useState(() => parseRoute(location.hash))
  const priorView = useRef<View>('explore')
  const [query, setQuery] = useState('')
  const [language, setLanguage] = useState(readDefaultLanguage)
  const [defaultLanguage, setDefaultLanguage] = useState(readDefaultLanguage)
  const [theme, setTheme] = useState(readTheme)
  const [environment, setEnvironment] = useState(readEnvironment)
  const [outcome, setOutcome] = useState<{ query: string; response: SearchResponse; analysis?: Analysis }>()
  const [history, setHistory] = useState(readHistory)
  const [filters, setFilters] = useState(baseFilters)
  const [offline, setOffline] = useState(!navigator.onLine)
  const main = useRef<HTMLElement>(null)
  const mounted = useRef(false)
  const results = outcome?.response.results

  useEffect(() => {
    function onRoute() {
      const next = parseRoute(location.hash)
      setRoute(current => {
        if (current.view !== 'detail' && next.view === 'detail') {
          priorView.current = current.view === 'settings' ? 'explore' : current.view
        }
        return next
      })
    }
    function onConnection() { setOffline(!navigator.onLine) }
    window.addEventListener('hashchange', onRoute)
    window.addEventListener('online', onConnection)
    window.addEventListener('offline', onConnection)
    return () => {
      window.removeEventListener('hashchange', onRoute)
      window.removeEventListener('online', onConnection)
      window.removeEventListener('offline', onConnection)
    }
  }, [])

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    persist(themeKey, theme)
  }, [theme])

  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true
      return
    }
    window.scrollTo(0, 0)
    main.current?.focus({ preventScroll: true })
  }, [route])

  useEffect(() => {
    if (route.view !== 'detail' || !catalogById.has(route.id)) return
    const id = route.id
    setHistory(previous => previous[0] === id ? previous : [id, ...previous.filter(value => value !== id)].slice(0, 10))
  }, [route])

  useEffect(() => {
    persist(historyKey, history.length ? JSON.stringify(history) : null)
  }, [history])

  function changeEnvironment(settings: EnvironmentSelection) {
    setEnvironment(settings)
    setOutcome(undefined)
  }

  function changeDefaultLanguage(value: Language | '') {
    setDefaultLanguage(value)
    setLanguage(value)
    persist(languageKey, value || null)
    setOutcome(undefined)
  }

  const activeView = route.view === 'detail' ? priorView.current : route.view
  const entry = route.view === 'detail' ? catalogById.get(route.id) : undefined
  const match = entry && priorView.current === 'search' ? results?.find(result => result.entry.id === entry.id) : undefined
  const evidence = match ? outcome?.response.environment ?? resolveEnvironment('', environment) : resolveEnvironment('', environment)

  useEffect(() => {
    const label = entry?.title ?? views.find(view => view.id === activeView)?.label
    document.title = label && route.view !== 'search' ? `${label} · ERRIX` : 'ERRIX · 오류에서 배움으로.'
  }, [activeView, entry, route.view])

  return <>
    <a className="skip-link" href="#main-content" onClick={event => {
      event.preventDefault()
      main.current?.focus()
    }}>본문으로 건너뛰기</a>
    <header className="site-header">
      <div className="site-header-inner">
        <a className="wordmark" href="#" aria-label="ERRIX 검색 홈"><span className="brand-mark"><Icon name="terminal" size={17} /></span>ERRIX</a>
        <nav aria-label="주 메뉴">{views.map(view => <a href={routeHref(view.id)} key={view.id}
          aria-current={activeView === view.id ? 'page' : undefined}><Icon name={view.icon} size={16} /><span>{view.label}</span></a>)}</nav>
        {offline && <span className="offline-status"><Icon name="shield" size={15} />오프라인</span>}
      </div>
    </header>
    <main id="main-content" tabIndex={-1} ref={main}>
      {route.view === 'search' && <Search query={query} changeQuery={setQuery} language={language}
        changeLanguage={value => { setLanguage(value); setOutcome(undefined) }} environment={environment} changeEnvironment={changeEnvironment}
        outcome={outcome} onSearch={event => {
          event?.preventDefault()
          setOutcome({ query, ...searchWithAnalysis(query, language || undefined, environment) })
        }}
        onExplore={value => setFilters({ ...baseFilters, language: value })} />}
      {route.view === 'explore' && <Catalog filters={filters} onChange={setFilters} environment={environment} />}
      {route.view === 'history' && <History ids={history} remove={id => setHistory(current => id ? current.filter(value => value !== id) : [])} />}
      {route.view === 'settings' && <Settings theme={theme} changeTheme={setTheme} defaultLanguage={defaultLanguage}
        changeLanguage={changeDefaultLanguage} environment={environment} changeEnvironment={changeEnvironment}
        historyCount={history.length} clearHistory={() => setHistory([])} />}
      {route.view === 'detail' && (entry ? <ErrorDetails key={entry.id} entry={entry} back={routeHref(priorView.current)}
        evidence={match?.evidence} compatibility={match?.compatibility ?? compareEnvironment(evidence, entry.applicability)}
        policy={match?.policy ?? selectPolicy(entry.policies, evidence)} />
        : <section className="page-width narrow"><div className="empty-state panel"><h1>오류 상세를 찾을 수 없습니다</h1><a className="secondary-button" href="#explore">오류 탐색</a></div></section>)}
    </main>
    <footer className="site-footer"><div><strong>ERRIX</strong><span>Find. Learn. Fix.</span></div>
      <a href="#settings">개인정보 및 서비스 정보</a><span>ESE {ENGINE_VERSION} · 데이터 {DATA_VERSION} · EDS 1.0</span>
    </footer>
  </>
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, { updateViaCache: 'none' }).catch(() => {
      // In-memory search remains available on the loaded page.
    })
  }, { once: true })
}
