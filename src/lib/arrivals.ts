import { getLine, type Line } from '../data/network'
import { rideMinutes, segmentOf, type Direction } from './topology'

// 시간표 데이터가 없으므로 노선별 배차 간격과 역간 주행 시간으로 도착 시각을 추정한다.
export const SERVICE_START = 5 * 60 + 30 // 05:30 첫차 출발
export const SERVICE_END = 24 * 60 // 24:00 막차 출발

export function minutesOfDay(d: Date): number {
  return d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60 + d.getMilliseconds() / 60000
}

/** 서비스 기준 시각 (자정 이후 새벽 1시까지는 전날 연장으로 본다) */
function serviceMinutes(d: Date): number {
  const m = minutesOfDay(d)
  return m < 60 ? m + 1440 : m
}

const isPeak = (m: number) => {
  const h = (m % 1440) / 60
  return (h >= 7 && h < 9) || (h >= 18 && h < 20)
}

/** [출퇴근, 평시] 배차 중 m(하루 중 분) 시각의 값 */
export function pickHeadway(h: [number, number], m: number): number {
  return isPeak(m) ? h[0] : h[1]
}

export function headwayAt(line: Line, m: number): number {
  return pickHeadway(line.headway, m)
}

/** 배차 정보: 지선·말단처럼 드문 구간은 그 구간 값 */
export interface Frequency {
  /** 평균 배차 간격(분) */
  minutes: number
  /** 하루 몇 회뿐인 구간의 안내 문구 */
  rare?: string
  /** 20분 이상 간격 (본선보다 확연히 드묾) */
  sparse: boolean
}

/** 선로 a-b 를 지나는 열차의 배차 */
export function edgeFrequency(lineId: string, a: string, b: string, m: number): Frequency {
  const line = getLine(lineId)
  const g = segmentOf(line, a, b)
  const minutes = g?.headway ? pickHeadway(g.headway, m) : headwayAt(line, m)
  return { minutes, ...(g?.rare ? { rare: g.rare } : {}), sparse: minutes >= 20 }
}

/** 방향(이 역에서 다음 역으로) 열차의 배차 */
export function dirFrequency(dir: Direction, now: Date): Frequency {
  return edgeFrequency(dir.line, dir.station, dir.next, serviceMinutes(now))
}

/** 한 번에 타고 가는 구간의 배차: 지나는 선로 중 가장 드문 곳 (그 구간까지 가는 열차만 탈 수 있으므로) */
export function legFrequency(lineId: string, legStations: string[], now: Date): Frequency {
  const m = serviceMinutes(now)
  let worst: Frequency | null = null
  for (let i = 0; i < legStations.length - 1; i++) {
    const f = edgeFrequency(lineId, legStations[i], legStations[i + 1], m)
    if (!worst || f.minutes > worst.minutes) worst = f
  }
  return worst ?? { minutes: headwayAt(getLine(lineId), m), sparse: false }
}

/** 운행 시간대: 노선마다 첫차·막차가 달라 정확히는 모르므로 넓게 잡는다 */
export function serviceState(now: Date): 'open' | 'late' | 'closed' {
  const m = minutesOfDay(now)
  if (m >= 60 && m < 5 * 60) return 'closed'
  if (m < 60) return 'late'
  return 'open'
}

/** '약 5분 간격' / '평일 하루 2회·주말 4회' */
export function formatFrequency(f: Frequency): string {
  if (f.rare) return f.rare
  return `약 ${f.minutes < 10 ? Math.round(f.minutes * 2) / 2 : Math.round(f.minutes)}분 간격`
}

function hash(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return (h >>> 0) / 4294967295
}

const offsetCache = new Map<string, number[]>()
/** 기점부터 각 역까지 누적 주행 시간 */
function cumulative(line: Line, seq: string[]): number[] {
  const k = `${line.id}|${seq[0]}|${seq[seq.length - 1]}|${seq.length}`
  const c = offsetCache.get(k)
  if (c) return c
  const out = [0]
  for (let i = 1; i < seq.length; i++) out.push(out[i - 1] + rideMinutes(line, seq[i - 1], seq[i]))
  offsetCache.set(k, out)
  return out
}

export interface Arrival {
  /** 도착까지 남은 시간(초). 음수면 이미 도착해 정차 중 */
  seconds: number
  /** 몇 번째 전 역에 있는지 (0 = 진입/도착) */
  stationsAway: number
  /** 이전 열차 도착 후 경과(초) - 3D 열차 애니메이션용 */
  sincePrev: number
  headway: number
}

/** 방향별 다음 열차 도착 추정. 운행 시간이 아니면 null */
export function estimateArrivals(dir: Direction, now: Date, count = 2): Arrival[] | null {
  const line = getLine(dir.line)
  const cum = cumulative(line, dir.sequence)
  const offset = cum[dir.index]
  const t = serviceMinutes(now)
  const h = edgeFrequency(line.id, dir.station, dir.next, t).minutes
  const phase = hash(`${dir.line}|${dir.sequence[0]}|${dir.sequence[dir.sequence.length - 1]}`) * h
  const base = SERVICE_START + phase + offset
  const last = SERVICE_END + phase + offset
  const out: Arrival[] = []
  let k = t <= base ? 0 : Math.ceil((t - base) / h)
  const prevArr = base + (k - 1) * h
  const sincePrev = k > 0 ? (t - prevArr) * 60 : Infinity
  for (let n = 0; n < count; n++, k++) {
    const arr = base + k * h
    if (arr > last) break
    const minutes = arr - t
    out.push({ seconds: minutes * 60, stationsAway: stationsAway(cum, dir.index, minutes), sincePrev, headway: h })
  }
  if (out.length === 0) return null
  return out
}

function stationsAway(cum: number[], idx: number, minutes: number): number {
  let n = 0
  for (let i = idx - 1; i >= 0; i--) {
    if (cum[idx] - cum[i] > minutes) break
    n++
  }
  return n
}

export function formatClock(d: Date): string {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}
