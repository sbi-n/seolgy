// 서울 열린데이터광장 실시간 도착정보 (선택 사항)
// - 배포판: VITE_REALTIME_URL = Cloudflare Worker 프록시 주소 (worker/ 폴더, API 키는 Worker 비밀값)
// - 로컬 개발: VITE_SEOUL_API_KEY 를 .env.local 에 넣으면 dev 서버 프록시(/seoul-api)로 직접 조회
//   (이 값은 빌드에 그대로 들어가므로 배포 빌드에는 쓰지 말 것)
import { getStation, nameOnLine } from '../data/network'
import { goesToward, normStationName, type Direction } from './topology'

const PROXY = (import.meta.env.VITE_REALTIME_URL as string | undefined)?.replace(/\/+$/, '')
const KEY = import.meta.env.VITE_SEOUL_API_KEY as string | undefined
export const realtimeEnabled = !!(PROXY || KEY)

const SUBWAY_ID: Record<string, string> = {
  '1001': '1', '1002': '2', '1003': '3', '1004': '4', '1005': '5', '1006': '6', '1007': '7', '1008': '8', '1009': '9',
  '1061': 'K', '1063': 'K', '1065': 'A', '1067': 'G', '1075': 'SB', '1077': 'S', '1081': 'KK', '1092': 'UI',
  '1093': 'WS', '1094': 'SL', '1032': 'GTXA',
}

export interface RealtimeItem {
  line: string
  towardName: string
  terminalName: string
  /** 급행·ITX 등 (일반 열차면 빈 문자열) */
  kind: string
  /** 몇 번째 전역에 있는지 (0 = 이 역 도착·출발, 모르면 null) */
  away: number | null
  seconds: number | null
  message: string
  receivedAt: number
}

interface RawItem {
  subwayId: string
  ordkey?: string
  trainLineNm: string
  bstatnNm: string
  barvlDt: string
  arvlMsg2: string
  recptnDt: string
}

const cache = new Map<string, { at: number; items: RealtimeItem[] }>()

export async function fetchRealtime(stationName: string): Promise<RealtimeItem[]> {
  if (!realtimeEnabled) return []
  const name = stationName === '서울역' ? '서울' : stationName
  const hit = cache.get(name)
  if (hit && Date.now() - hit.at < 20_000) return hit.items
  const url = PROXY
    ? `${PROXY}/arrivals/${encodeURIComponent(name)}`
    : `/seoul-api/${KEY}/json/realtimeStationArrival/0/40/${encodeURIComponent(name)}`
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) })
  if (!res.ok) throw new Error(`realtime ${res.status}`)
  const items = parseArrivals((await res.json()) as { realtimeArrivalList?: RawItem[] })
  cache.set(name, { at: Date.now(), items })
  return items
}

/** API 응답 -> 도착 목록. trainLineNm 예: '신창행 - 남영방면', '인천공항2터미널행 - 공덕방면 (급행)', '문산행 - 신촌(경의중앙선)방면' */
export function parseArrivals(json: { realtimeArrivalList?: RawItem[] }): RealtimeItem[] {
  return (json.realtimeArrivalList ?? []).flatMap((r): RealtimeItem[] => {
    const line = SUBWAY_ID[r.subwayId]
    if (!line) return []
    const part = (r.trainLineNm.split(' - ')[1] ?? '').trim()
    // 끝에 붙는 '(급행)' 등은 열차 종류로 떼어 내고, 역 이름 안의 괄호('신촌(경의중앙선)')는 matchRealtime에서 처리
    const kind = part.match(/\(([^)]*)\)\s*$/)?.[1] ?? ''
    const toward = part
      .replace(/\s*\([^)]*\)\s*$/, '')
      .replace(/방면$/, '')
      .trim()
    const secs = parseInt(r.barvlDt, 10)
    // ordkey: 상하행(1) + 순번(1) + 몇 번째 전역(3) + 종착역 + 급행 여부. 예: '11004인천0'
    const awayM = r.ordkey?.match(/^\d\d(\d{3})/)
    return [
      {
        line,
        towardName: toward,
        terminalName: r.bstatnNm,
        kind,
        away: awayM ? Number(awayM[1]) : null,
        seconds: Number.isFinite(secs) && secs > 0 ? secs : null,
        message: r.arvlMsg2,
        receivedAt: Date.parse(r.recptnDt.replace(' ', 'T')) || Date.now(),
      },
    ]
  })
}

/** 이 방향으로 이 역에 오는 열차들 (가까운 순).
 *  - 방면 이름은 '서울'/'서울역'처럼 표기가 달라도 같은 역으로 본다
 *  - 종착역이 이 역에서 그 방향으로 갈 수 없는 곳이면 뺀다 (예: 서울역 남영 방면 목록에 끼어 오는 광운대행) */
export function matchRealtime(items: RealtimeItem[], dir: Direction): RealtimeItem[] {
  const nextName = normStationName(nameOnLine(getStation(dir.next), dir.line))
  return items
    .filter((it) => it.line === dir.line && normStationName(it.towardName) === nextName)
    .filter((it) => goesToward(dir.line, dir.station, dir.next, it.terminalName) !== false)
    .sort((a, b) => (a.away ?? 999) - (b.away ?? 999) || (a.seconds ?? 1e9) - (b.seconds ?? 1e9))
}
