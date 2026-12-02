import { getLine, getStation, nameOnLine } from '../data/network'
import { formatClock, formatFrequency, legFrequency } from '../lib/arrivals'
import type { Route, RoutePref } from '../lib/routing'
import { directionLabel, legService, terminalLabel, terminalsText } from '../lib/topology'
import SearchBox from './SearchBox'
import { Icon, LineBadge } from './ui'

interface Props {
  from: string | null
  to: string | null
  pref: RoutePref
  route: Route | null
  now: Date
  recent: string[]
  onFrom: (id: string) => void
  onTo: (id: string) => void
  onSwap: () => void
  onPref: (p: RoutePref) => void
  onClose: () => void
  onOpenTransfer: (stationId: string, fromLine: string, toDirKey: string | null) => void
  onOpenBoarding: (stationId: string, dirKey: string | null) => void
  onFocusChange?: (f: boolean) => void
  /** KTX·SRT 포함 */
  highspeed: boolean
  onHighspeed: (v: boolean) => void
  /** 고속열차를 넣어야만 경로가 있는 경우 */
  highspeedOnly: boolean
}

const fmtMin = (m: number) => {
  const r = Math.round(m)
  return r >= 60 ? `${Math.floor(r / 60)}시간 ${r % 60}분` : `${r}분`
}

export default function RoutePanel(p: Props) {
  const { route, now } = p
  return (
    <div className="panel route-panel">
      <header className="panel-head">
        <h2>길찾기</h2>
        <button className="icon-btn" onClick={p.onClose} aria-label="길찾기 닫기">
          <Icon name="close" />
        </button>
      </header>
      <div className="route-inputs">
        <div className="route-fields">
          <SearchBox value={p.from} onPick={p.onFrom} placeholder="출발역" leading={<span className="dot dot-from" />} recent={p.recent} onFocusChange={p.onFocusChange} />
          <SearchBox value={p.to} onPick={p.onTo} placeholder="도착역" leading={<span className="dot dot-to" />} recent={p.recent} onFocusChange={p.onFocusChange} />
        </div>
        <button className="icon-btn swap" onClick={p.onSwap} aria-label="출발·도착 바꾸기">
          <Icon name="swap" />
        </button>
      </div>
      <div className="segmented" role="tablist">
        <button role="tab" aria-selected={p.pref === 'time'} className={p.pref === 'time' ? 'on' : ''} onClick={() => p.onPref('time')}>
          최소 시간
        </button>
        <button role="tab" aria-selected={p.pref === 'transfer'} className={p.pref === 'transfer' ? 'on' : ''} onClick={() => p.onPref('transfer')}>
          최소 환승
        </button>
      </div>
      <label className="check-row">
        <input type="checkbox" checked={p.highspeed} onChange={(e) => p.onHighspeed(e.target.checked)} />
        KTX·SRT 포함 <span className="muted">(예매·별도 요금)</span>
      </label>

      {p.from && p.to && !route && (
        <p className="empty">
          {p.highspeedOnly ? (
            <>
              지하철·전철로 가는 경로가 없습니다.{' '}
              <button className="link" onClick={() => p.onHighspeed(true)}>
                KTX·SRT 포함해서 찾기
              </button>
            </>
          ) : (
            '경로를 찾을 수 없습니다.'
          )}
        </p>
      )}
      {route && (
        <>
          <div className="summary">
            <div className="summary-time">{fmtMin(route.totalMinutes)}</div>
            <div className="summary-meta">
              <span>{route.arriveAt ? `예상 도착 ${formatClock(route.arriveAt)}` : '열차 운행 종료 시간대'}</span>
              <span>환승 {route.transfers.length}회</span>
              <span>{route.stops}개 역</span>
            </div>
            <div className="summary-bar">
              {route.legs.map((l, i) => (
                <span key={i} style={{ flex: Math.max(1, l.rideMinutes), background: getLine(l.line).color }} />
              ))}
            </div>
            <p className="note">
              탑승 {fmtMin(route.rideMinutes)} · 대기 {fmtMin(route.waitMinutes)} · 도보 {fmtMin(route.walkMinutes)}
            </p>
          </div>
          <ol className="timeline">
            {route.legs.map((leg, i) => {
              const line = getLine(leg.line)
              const start = getStation(leg.stations[0])
              const end = getStation(leg.stations[leg.stations.length - 1])
              const tr = leg.before
              const highspeedLeg = line.kind === 'highspeed'
              const freq = legFrequency(leg.line, leg.stations, now)
              // 갈림목을 지나는 구간: 탈 열차(행선지)와 도중에 갈라지는 열차.
              // 갈림목이 없으면 열차마다 행선지가 달라도 다 탈 수 있으므로 '…행' 대신 종점 방면만
              const sv = legService(leg.line, leg.stations)
              const names = (ids: string[]) => ids.map((id) => nameOnLine(getStation(id), leg.line)).join('·')
              const board = sv ? terminalsText(sv.ok, leg.line, 3, sv.splits.length ? '행' : ' 방면') : leg.direction ? terminalLabel(leg.direction) : ''
              return (
                <li key={i} className="leg" style={{ ['--c' as string]: line.color }}>
                  {tr && (
                    <div className="transfer-box">
                      <Icon name={tr.kind === 'walk' ? 'walk' : 'transfer'} size={16} />
                      <span>
                        {tr.kind === 'walk'
                          ? `${getStation(tr.station).name} → ${getStation(tr.toStation).name} 도보`
                          : tr.kind === 'same'
                            ? `${getStation(tr.station).name}에서 같은 노선 다른 열차로 갈아타기`
                            : `${getStation(tr.station).name}에서 환승`}{' '}
                        · 약 {Math.round(tr.walkMinutes)}분
                      </span>
                      {tr.kind === 'transfer' && (
                        <button className="link" onClick={() => p.onOpenTransfer(tr.station, tr.fromLine, leg.direction?.key ?? null)}>
                          3D 환승 경로
                        </button>
                      )}
                      {tr.kind === 'same' && (
                        <button className="link" onClick={() => p.onOpenBoarding(tr.station, leg.direction?.key ?? null)}>
                          3D 타는 곳
                        </button>
                      )}
                    </div>
                  )}
                  <div className="leg-head">
                    <LineBadge id={leg.line} />
                    <div>
                      <b>{nameOnLine(start, leg.line)}</b> 승차
                      <div className="leg-sub">
                        {leg.direction ? directionLabel(leg.direction) : ''}
                        {board ? ` · ${board}` : ''}
                        {highspeedLeg ? ' · 예매 필요' : ` · ${formatFrequency(freq)}`}
                        {!highspeedLeg && (freq.sparse || freq.rare) && <em className="sparse">배차 드묾</em>}
                      </div>
                      {sv?.splits.map((split) => (
                        <div className="leg-warn" key={split.station}>
                          {names(split.terminals)}행은 {nameOnLine(getStation(split.station), leg.line)}에서 다른 곳으로 갈라져요
                        </div>
                      ))}
                    </div>
                    {i === 0 && (
                      <button className="link" onClick={() => p.onOpenBoarding(start.id, leg.direction?.key ?? null)}>
                        3D 타는 곳
                      </button>
                    )}
                  </div>
                  <details className="leg-stops">
                    <summary>
                      {leg.stations.length - 1}개 역 이동 · {fmtMin(leg.rideMinutes)}
                    </summary>
                    <ul>
                      {leg.stations.slice(1, -1).map((id) => (
                        <li key={id}>{nameOnLine(getStation(id), leg.line)}</li>
                      ))}
                    </ul>
                  </details>
                  <div className="leg-end">
                    <b>{nameOnLine(end, leg.line)}</b> {i === route.legs.length - 1 && !route.finalWalk ? '하차 (도착)' : '하차'}
                  </div>
                </li>
              )
            })}
            {route.finalWalk && (
              <li className="leg leg-walk">
                <div className="transfer-box">
                  <Icon name="walk" size={16} />
                  <span>
                    {getStation(route.finalWalk.station).name} → {getStation(route.finalWalk.toStation).name} 도보 · 약 {Math.round(route.finalWalk.walkMinutes)}분 (도착)
                  </span>
                </div>
              </li>
            )}
          </ol>
          <p className="note">소요 시간은 역간 거리와 평균 배차 간격(기다리는 시간은 간격의 절반)으로 계산한 추정치이며, 시간표·급행·지연은 반영하지 않습니다.</p>
        </>
      )}
      {(!p.from || !p.to) && <p className="hint">지도에서 역을 누르거나 검색해서 출발역과 도착역을 고르세요.</p>}
    </div>
  )
}
