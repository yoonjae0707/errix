import { useState } from 'react'
import { Icon } from './ui/Icon'
import {
  PRODUCTS, STANDARDS, SYSTEMS, sanitizeEnvironment, validVersion,
  type EnvironmentSelection, type Platform, type Product, type Standard,
} from './environment'

const storageKey = 'errix.environment.v1'

export function readEnvironment(): EnvironmentSelection {
  try {
    return sanitizeEnvironment(JSON.parse(localStorage.getItem(storageKey) ?? '{}'))
  } catch {
    return {}
  }
}

export function EnvironmentSettings({ settings, onChange }: {
  settings: EnvironmentSelection
  onChange: (settings: EnvironmentSelection) => void
}) {
  const [draft, setDraft] = useState<EnvironmentSelection>(settings)
  const [notice, setNotice] = useState('')

  function save(selection: EnvironmentSelection) {
    if (selection.version && !validVersion(selection.version.trim())) {
      setNotice('버전은 3.12 또는 14.2.0처럼 숫자로 입력하세요.')
      return
    }
    const cleaned = sanitizeEnvironment(selection)
    onChange(cleaned)
    setDraft(cleaned)
    try {
      if (Object.values(cleaned).some(Boolean)) localStorage.setItem(storageKey, JSON.stringify(cleaned))
      else localStorage.removeItem(storageKey)
      setNotice('실행 환경 설정을 저장했습니다.')
    } catch {
      setNotice('이 탭에 실행 환경을 적용했습니다.')
    }
  }

  return <details className="environment-settings disclosure">
    <summary><Icon name="gear" size={17} />실행 환경 설정</summary>
    <div className="environment-fields">
      <label>실행 도구
        <select value={draft.product ?? ''} onChange={event => {
          const product = event.target.value as Product | ''
          setDraft({ ...draft, product: product || undefined, version: undefined })
        }}>
          <option value="">자동 감지</option>
          {Object.entries(PRODUCTS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>
      <label>도구 버전
        <input type="text" inputMode="decimal" maxLength={25} placeholder="예: 3.12"
          value={draft.version ?? ''} disabled={!draft.product}
          onChange={event => setDraft({ ...draft, version: event.target.value })} />
      </label>
      <label>언어 표준
        <select value={draft.standard ?? ''} onChange={event =>
          setDraft({ ...draft, standard: (event.target.value as Standard) || undefined })
        }>
          <option value="">자동 감지</option>
          {Object.entries(STANDARDS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>
      <label>운영체제
        <select value={draft.os ?? ''} onChange={event => setDraft({ ...draft, os: (event.target.value as Platform) || undefined })}>
          <option value="">전체</option>
          {Object.entries(SYSTEMS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>
    </div>
    <div className="environment-actions">
      <button type="button" className="secondary-button" onClick={() => save(draft)}>환경 저장</button>
      <button type="button" className="quiet-button" onClick={() => save({})}>자동 감지로 초기화</button>
    </div>
    <p role="status">{notice}</p>
  </details>
}
