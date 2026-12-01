import { useMemo, useState } from 'react'
import { getStation, lineOrder, type Station } from '../data/network'
import { searchStations } from '../lib/search'
import { Icon, LineBadge } from './ui'

export function StationRow({ s, onPick, right }: { s: Station; onPick: (id: string) => void; right?: React.ReactNode }) {
  const lineIds = [...new Set(s.platforms.map((p) => p.line))].sort((a, b) => (lineOrder.get(a) ?? 0) - (lineOrder.get(b) ?? 0))
  return (
    <li>
      <button className="row" onClick={() => onPick(s.id)}>
        <span className="row-main">
          <span className="row-title">
            {s.name}
            {s.qualifier && <span className="muted"> ({s.qualifier})</span>}
          </span>
          {(s.sub || s.en) && <span className="row-sub">{[s.sub, s.en].filter(Boolean).join(' · ')}</span>}
        </span>
        <span className="badges">
          {lineIds.map((l) => (
            <LineBadge key={l} id={l} size="sm" />
          ))}
        </span>
        {right}
      </button>
    </li>
  )
}

interface Props {
  placeholder?: string
  value?: string | null
  onPick: (id: string) => void
  autoFocus?: boolean
  onFocusChange?: (focused: boolean) => void
  leading?: React.ReactNode
  trailing?: React.ReactNode
  recent?: string[]
}

export default function SearchBox({ placeholder = '역 이름 검색 (초성 가능)', value, onPick, autoFocus, onFocusChange, leading, trailing, recent = [] }: Props) {
  const [q, setQ] = useState('')
  const [focused, setFocused] = useState(false)
  const results = useMemo(() => searchStations(q), [q])
  const setFocus = (f: boolean) => {
    setFocused(f)
    onFocusChange?.(f)
  }
  const showList = focused && (q.length > 0 || recent.length > 0)
  const current = value ? getStation(value) : null
  return (
    <div className={`search${focused ? ' focused' : ''}`}>
      <div className="search-field">
        {leading ?? (
          <span className="search-icon">
            <Icon name="search" size={18} />
          </span>
        )}
        <input
          type="search"
          inputMode="search"
          enterKeyHint="search"
          autoFocus={autoFocus}
          placeholder={current ? current.name : placeholder}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onFocus={() => setFocus(true)}
          onBlur={() => setTimeout(() => setFocus(false), 150)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && results[0]) {
              onPick(results[0].id)
              setQ('')
              ;(e.target as HTMLInputElement).blur()
            }
          }}
          aria-label={placeholder}
          className={current && !q ? 'has-value' : ''}
        />
        {q && (
          <button className="icon-btn" onClick={() => setQ('')} aria-label="지우기">
            <Icon name="close" size={16} />
          </button>
        )}
        {trailing}
      </div>
      {showList && (
        <ul className="results" onMouseDown={(e) => e.preventDefault()}>
          {q.length === 0 && <li className="results-head">최근 본 역</li>}
          {(q ? results : recent.map(getStation)).map((s) => (
            <StationRow
              key={s.id}
              s={s}
              onPick={(id) => {
                onPick(id)
                setQ('')
                ;(document.activeElement as HTMLElement | null)?.blur()
              }}
            />
          ))}
          {q && results.length === 0 && <li className="empty">검색 결과가 없습니다</li>}
        </ul>
      )}
    </div>
  )
}
