import { getLine, type Line } from '../data/network'
import { rideMinutes, type Direction } from './topology'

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

export function headwayAt(line: Line, m: number): number {
  const h = (m % 1440) / 60
  const peak = (h >= 7 && h < 9) || (h >= 18 && h < 20)
  return peak ? line.headway[0] : line.headway[1]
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
  const h = headwayAt(line, t)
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

export function formatArrival(a: Arrival): string {
  if (a.seconds < 45) return '곧 도착'
  const m = Math.round(a.seconds / 60)
  return `${m}분 후`
}

export function formatAway(a: Arrival): string {
  if (a.seconds < 45) return '진입'
  if (a.stationsAway === 0) return '전역 출발'
  return `${a.stationsAway + 1}번째 전역`
}

export function formatClock(d: Date): string {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}
