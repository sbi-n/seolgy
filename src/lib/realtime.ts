// 서울 열린데이터광장 실시간 도착정보 (선택 사항)
// .env.local 에 VITE_SEOUL_API_KEY=발급키 를 넣으면 dev/preview 서버 프록시(/seoul-api)로 조회한다.
import { getStation, nameOnLine } from '../data/network'
import type { Direction } from './topology'

const KEY = import.meta.env.VITE_SEOUL_API_KEY as string | undefined
export const realtimeEnabled = !!KEY

const SUBWAY_ID: Record<string, string> = {
  '1001': '1', '1002': '2', '1003': '3', '1004': '4', '1005': '5', '1006': '6', '1007': '7', '1008': '8', '1009': '9',
  '1061': 'K', '1063': 'K', '1065': 'A', '1067': 'G', '1075': 'SB', '1077': 'S', '1081': 'KK', '1092': 'UI',
  '1093': 'WS', '1094': 'SL', '1032': 'GTXA',
}

export interface RealtimeItem {
  line: string
  towardName: string
  terminalName: string
  seconds: number | null
  message: string
  receivedAt: number
}

interface RawItem {
  subwayId: string
  trainLineNm: string
  bstatnNm: string
  barvlDt: string
  arvlMsg2: string
  recptnDt: string
}

const cache = new Map<string, { at: number; items: RealtimeItem[] }>()

export async function fetchRealtime(stationName: string): Promise<RealtimeItem[]> {
  if (!KEY) return []
  const name = stationName === '서울역' ? '서울' : stationName
  const hit = cache.get(name)
  if (hit && Date.now() - hit.at < 20_000) return hit.items
  const res = await fetch(`/seoul-api/${KEY}/json/realtimeStationArrival/0/40/${encodeURIComponent(name)}`, {
    signal: AbortSignal.timeout(8000),
  })
  if (!res.ok) throw new Error(`realtime ${res.status}`)
  const json = (await res.json()) as { realtimeArrivalList?: RawItem[] }
  const items = (json.realtimeArrivalList ?? []).flatMap((r): RealtimeItem[] => {
    const line = SUBWAY_ID[r.subwayId]
    if (!line) return []
    const toward = (r.trainLineNm.split(' - ')[1] ?? '').replace(/방면$/, '').trim()
    const secs = parseInt(r.barvlDt, 10)
    return [
      {
        line,
        towardName: toward,
        terminalName: r.bstatnNm,
        seconds: Number.isFinite(secs) && secs > 0 ? secs : null,
        message: r.arvlMsg2,
        receivedAt: Date.parse(r.recptnDt.replace(' ', 'T')) || Date.now(),
      },
    ]
  })
  cache.set(name, { at: Date.now(), items })
  return items
}

export function matchRealtime(items: RealtimeItem[], dir: Direction): RealtimeItem[] {
  const nextName = nameOnLine(getStation(dir.next), dir.line)
  return items.filter((it) => it.line === dir.line && it.towardName.replace(/\(.*\)/, '') === nextName)
}
