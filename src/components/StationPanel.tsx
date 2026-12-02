import { useMemo } from 'react'
import { getLine, getStation, lineOrder } from '../data/network'
import { dirFrequency, formatFrequency, serviceState } from '../lib/arrivals'
import { useNow, useRealtime } from '../lib/hooks'
import { matchRealtime, type RealtimeItem } from '../lib/realtime'
import { directionLabel, directionsAt, terminalLabel, type Direction } from '../lib/topology'
import { Icon, LineBadge } from './ui'

/** 실시간 열차 위치 문구: 남은 시간을 모르면 '[10]번째 전역 (회기)' -> '10번째 전역 (회기)' */
function realtimeWhen(r: RealtimeItem, now: Date): string {
  const secs = r.seconds != null ? Math.max(0, r.seconds - (now.getTime() - r.receivedAt) / 1000) : null
  if (secs != null) return secs < 45 ? '곧 도착' : `${Math.round(secs / 60)}분 후`
  return r.message.replace(/\[(\d+)\]/, '$1')
}

/** 방향 하나의 다음 열차들 (실시간 키가 있으면 실시간 우선).
 *  행선지가 섞여 오는 방향(갈림목을 앞둔 방향, 또는 청량리·소요산·용산행처럼 도중에 끝나는 열차가 섞인 방향)은
 *  어느 열차를 탈지 고를 수 있게 실시간 열차를 4대까지 보여 준다 */
export function ArrivalCell({ dir, now, realtime }: { dir: Direction; now: Date; realtime: RealtimeItem[] | null }) {
  const rt = realtime ? matchRealtime(realtime, dir) : []
  if (rt.length) {
    const mixed = dir.terminals.length > 1 || new Set(rt.map((r) => `${r.terminalName}|${r.kind}`)).size > 1
    return (
      <span className="arr">
        {rt.slice(0, mixed ? 4 : 2).map((r, i) => {
          return (
            <span key={i} className={i === 0 ? 'arr-1' : 'arr-2'}>
              {realtimeWhen(r, now)}
              {/* 갈림목이 있는 방향이면 행선지로 어느 열차인지 구분한다 */}
              {r.terminalName && (
                <small className="arr-term">
                  {r.terminalName.replace(/행$/, '')}행{r.kind ? ` ${r.kind}` : ''}
                </small>
              )}
              {i === 0 && <em className="live">실시간</em>}
            </span>
          )
        })}
      </span>
    )
  }
  // 실시간 정보가 없으면 시각을 지어내지 않고 평균 배차 간격만 보여 준다
  if (getLine(dir.line).kind === 'highspeed')
    return (
      <span className="arr">
        <span className="arr-1">예매 열차</span>
        <span className="arr-2">시간표 확인</span>
      </span>
    )
  const state = serviceState(now)
  if (state === 'closed') return <span className="arr muted">운행 시간 아님</span>
  const f = dirFrequency(dir, now)
  return (
    <span className="arr">
      <span className="arr-1">
        {formatFrequency(f)}
        {(f.sparse || f.rare) && <em className="sparse">배차 드묾</em>}
      </span>
      <span className="arr-2">{state === 'late' ? '막차 시간대 · 실시간 정보 없음' : '실시간 정보 없음'}</span>
    </span>
  )
}

interface Props {
  stationId: string
  onClose: () => void
  onOpen3D: () => void
  onSetFrom: () => void
  onSetTo: () => void
}

export default function StationPanel({ stationId, onClose, onOpen3D, onSetFrom, onSetTo }: Props) {
  const s = getStation(stationId)
  const now = useNow(15_000)
  const realtime = useRealtime(stationId)
  const byLine = useMemo(() => {
    const ids = [...new Set(s.platforms.map((p) => p.line))].sort((a, b) => (lineOrder.get(a) ?? 0) - (lineOrder.get(b) ?? 0))
    return ids.map((id) => ({ id, dirs: directionsAt(s.id, id) }))
  }, [s])
  const elevatorExits = s.exits.filter((e) => e.elevator).length
  return (
    <div className="panel">
      <header className="panel-head">
        <div>
          <h2>
            {s.name}
            {s.qualifier && <span className="muted"> ({s.qualifier})</span>}
          </h2>
          <p className="sub">{[s.sub, s.en].filter(Boolean).join(' · ') || ' '}</p>
        </div>
        <button className="icon-btn" onClick={onClose} aria-label="닫기">
          <Icon name="close" />
        </button>
      </header>
      <div className="actions">
        <button className="btn primary" onClick={onOpen3D}>
          <Icon name="cube" size={18} />
          3D 역 구조
        </button>
        <button className="btn" onClick={onSetFrom}>
          출발
        </button>
        <button className="btn" onClick={onSetTo}>
          도착
        </button>
      </div>
      <h3 className="section-title">
        <Icon name="clock" size={16} /> 도착 정보
      </h3>
      <ul className="arrivals">
        {byLine.map(({ id, dirs }) => (
          <li key={id} className="arr-line">
            <div className="arr-line-head">
              <LineBadge id={id} />
              <span>{getLine(id).name}</span>
            </div>
            <ul>
              {dirs.map((d) => (
                <li key={d.key} className="arr-row">
                  <span className="arr-dir">
                    {directionLabel(d)}
                    {terminalLabel(d) && <small>{terminalLabel(d)}</small>}
                  </span>
                  <ArrivalCell dir={d} now={now} realtime={realtime} />
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
      <p className="note">
        {realtime
          ? '실시간 정보가 없는 노선은 평균 배차 간격만 표시합니다. 정확한 시각은 시간표를 확인하세요.'
          : '실시간 정보를 받지 못해 평균 배차 간격만 표시합니다. 정확한 시각은 시간표를 확인하세요.'}
      </p>
      <h3 className="section-title">출구</h3>
      {s.exits.length > 0 ? (
        <>
          <div className="exit-chips">
            {s.exits.map((e) => (
              <span key={e.ref} className="chip static">
                {e.ref}
                {e.elevator && <span className="ev">♿</span>}
              </span>
            ))}
          </div>
          <p className="note">
            출구 {s.exits.length}개{elevatorExits > 0 ? ` · 휠체어 접근 가능 표시 ${elevatorExits}개` : ''}
          </p>
        </>
      ) : (
        <p className="note">등록된 출구 정보가 없습니다.</p>
      )}
    </div>
  )
}
