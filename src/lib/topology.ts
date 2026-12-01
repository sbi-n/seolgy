import { getLine, getStation, lines, nameOnLine, type Line } from '../data/network'
import { distM, project } from './geo'

/** 한 역에서 특정 노선의 진행 방향 */
export interface Direction {
  key: string
  line: string
  station: string
  /** 바로 다음 역 */
  next: string
  /** 종착역 id (순환선이면 null) */
  terminal: string | null
  /** '내선순환', '외선순환', '응암순환' 등 */
  loopLabel?: string
  /** 기점 -> 이 역 까지의 운행 순서 (시간 추정용) */
  sequence: string[]
  index: number
}

const DETOUR = 1.1

/** 인접 역 간 주행 시간(분) */
export function rideMinutes(line: Line, a: string, b: string): number {
  const d = distM(getStation(a), getStation(b)) / 1000
  return Math.max(1, (d * DETOUR * 60) / line.speed + line.dwell)
}

const isLoopPath = (line: Line, pi: number) => !!line.loop && pi === 0

// 지선 끝에서 본선으로 이어지는 방향의 종착역을 찾는다 (직진 방향 우선)
function continueTerminal(line: Line, path: string[], toEnd: boolean, depth = 0): string {
  const endId = toEnd ? path[path.length - 1] : path[0]
  const prevId = toEnd ? path[path.length - 2] : path[1]
  if (depth > 4 || !prevId) return endId
  const [ex, ez] = project(getStation(endId).lat, getStation(endId).lng)
  const [px, pz] = project(getStation(prevId).lat, getStation(prevId).lng)
  const vx = ex - px
  const vz = ez - pz
  let best: { dot: number; path: string[]; toEnd: boolean } | null = null
  line.paths.forEach((q, qi) => {
    if (q === path || isLoopPath(line, qi)) return
    const j = q.indexOf(endId)
    if (j <= 0 || j >= q.length - 1) return
    for (const [nb, forward] of [
      [q[j + 1], true],
      [q[j - 1], false],
    ] as const) {
      if (nb === prevId) continue
      const [nx, nz] = project(getStation(nb).lat, getStation(nb).lng)
      const wx = nx - ex
      const wz = nz - ez
      const dot = (vx * wx + vz * wz) / (Math.hypot(vx, vz) * Math.hypot(wx, wz) || 1)
      if (!best || dot > best.dot) best = { dot, path: forward ? q.slice(j - 1) : q.slice(0, j + 2), toEnd: forward }
    }
  })
  if (!best) return endId
  const b = best as { dot: number; path: string[]; toEnd: boolean }
  if (b.dot < -0.2) return endId
  return continueTerminal(line, b.path, b.toEnd, depth + 1)
}

const dirCache = new Map<string, Direction[]>()

/** 역의 모든 진행 방향 */
export function directionsAt(stationId: string, lineId?: string): Direction[] {
  const ck = `${stationId}|${lineId ?? ''}`
  const cached = dirCache.get(ck)
  if (cached) return cached
  const out: Direction[] = []
  const station = getStation(stationId)
  const lineIds = lineId ? [lineId] : station.platforms.map((p) => p.line)
  for (const lid of lineIds) {
    const line = getLine(lid)
    const seen = new Set<string>()
    const push = (d: Omit<Direction, 'key' | 'line' | 'station'>) => {
      if (seen.has(d.next)) return
      seen.add(d.next)
      out.push({ key: `${lid}>${d.next}`, line: lid, station: stationId, ...d })
    }
    line.paths.forEach((p, pi) => {
      const i = p.indexOf(stationId)
      if (i < 0) return
      if (isLoopPath(line, pi)) {
        const cyc = p.slice(0, -1)
        const n = cyc.length
        const ci = cyc.indexOf(stationId)
        push({ next: cyc[(ci + 1) % n], terminal: null, loopLabel: '내선순환', sequence: cyc, index: ci })
        const rev = [...cyc].reverse()
        const ri = rev.indexOf(stationId)
        push({ next: rev[(ri + 1) % n], terminal: null, loopLabel: '외선순환', sequence: rev, index: ri })
        return
      }
      if (i < p.length - 1) push({ next: p[i + 1], terminal: continueTerminal(line, p, true), sequence: p, index: i })
      if (i > 0) {
        const rev = [...p].reverse()
        push({ next: p[i - 1], terminal: continueTerminal(line, p, false), sequence: rev, index: p.length - 1 - i })
      }
    })
    line.oneWayPaths?.forEach((p) => {
      const i = p.indexOf(stationId)
      if (i < 0 || i >= p.length - 1) return
      push({ next: p[i + 1], terminal: null, loopLabel: `${getStation(p[0]).name}순환`, sequence: p, index: i })
    })
  }
  dirCache.set(ck, out)
  return out
}

export function directionLabel(d: Direction): string {
  return `${nameOnLine(getStation(d.next), d.line)} 방면`
}

export function terminalLabel(d: Direction): string {
  if (d.loopLabel) return d.loopLabel
  if (!d.terminal || d.terminal === d.station) return ''
  return `${nameOnLine(getStation(d.terminal), d.line)}행`
}

/** 역을 지나는 노선 경로들의 이웃 (지도 그리기용 간선 목록) */
export function allEdges(): { line: string; a: string; b: string }[] {
  const out: { line: string; a: string; b: string }[] = []
  for (const l of lines) {
    for (const p of [...l.paths, ...(l.oneWayPaths ?? [])]) {
      for (let i = 0; i < p.length - 1; i++) out.push({ line: l.id, a: p[i], b: p[i + 1] })
    }
  }
  return out
}
