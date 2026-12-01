import { useEffect, useState } from 'react'
import { getStation } from '../data/network'
import { fetchRealtime, realtimeEnabled, type RealtimeItem } from './realtime'

/** 일정 간격으로 현재 시각 갱신 */
export function useNow(ms = 10_000): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), ms)
    return () => clearInterval(t)
  }, [ms])
  return now
}

/** 실시간 도착정보 (API 키가 설정된 경우에만) */
export function useRealtime(stationId: string | null): RealtimeItem[] | null {
  const [state, setState] = useState<{ id: string; items: RealtimeItem[] } | null>(null)
  useEffect(() => {
    if (!realtimeEnabled || !stationId) return
    let alive = true
    const load = () =>
      fetchRealtime(getStation(stationId).name)
        .then((items) => alive && setState({ id: stationId, items }))
        .catch(() => alive && setState(null))
    load()
    const t = setInterval(load, 30_000)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [stationId])
  return state && state.id === stationId ? state.items : null
}
