import { getLine, getStation, lines, nameOnLine, type Line } from '../data/network'
import { distM } from './geo'

/** 한 역에서 특정 노선의 진행 방향 */
export interface Direction {
  key: string
  line: string
  station: string
  /** 바로 다음 역 */
  next: string
  /** 대표 종착역 id (직진 방향, 순환선이면 null) */
  terminal: string | null
  /** 이 방향 열차가 갈 수 있는 노선 끝 종착역들 (갈림목이 있으면 여러 개, 직진 방향 먼저) */
  terminals: string[]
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

// ---------- 열차가 실제로 달릴 수 있는 길 (갈림목 규칙) ----------
// 노선 데이터는 본선/지선 경로 목록이다. 한 경로를 따라 지나가는 것은 언제나 가능하고,
// 지선 끝(갈림목)에서는 지선 열차가 본선의 "직진 방향" 한쪽으로만 이어진다
// (예: 1호선 신창 쪽 지선은 구로에서 신도림 쪽으로 이어지고, 구일(인천) 쪽으로는 갈 수 없다).
// 2호선 순환선과 지선은 서로 이어 달리지 않는다(지선은 셔틀).

/** a->b->c 로 갈 때 꺾이는 정도 (1 = 직진, -1 = 되돌아감). 지도 투영은 먼 곳을 압축하므로 실제 경위도로 잰다 */
const angle = (a: string, b: string, c: string) => {
  const A = getStation(a)
  const B = getStation(b)
  const C = getStation(c)
  const k = Math.cos((B.lat * Math.PI) / 180)
  const vx = (B.lng - A.lng) * k
  const vz = B.lat - A.lat
  const wx = (C.lng - B.lng) * k
  const wz = C.lat - B.lat
  return (vx * wx + vz * wz) / (Math.hypot(vx, vz) * Math.hypot(wx, wz) || 1)
}

interface LineNet {
  /** 역 -> 열차가 갈 수 있는 다음 역 후보 (일방향 구간은 진행 방향만) */
  nb: Map<string, string[]>
  /** `p>s>n`: p에서 s로 들어온 열차가 n으로 계속 갈 수 있는지 */
  ok: Map<string, boolean>
  /** 지선 끝 `path|end` -> 본선으로 이어지는 이웃 */
  trunk: Map<string, string | null>
}

const nets = new Map<string, LineNet>()

function lineNet(line: Line): LineNet {
  let n = nets.get(line.id)
  if (n) return n
  const nb = new Map<string, string[]>()
  const add = (a: string, b: string) => {
    const l = nb.get(a) ?? []
    if (!l.includes(b)) l.push(b)
    nb.set(a, l)
  }
  for (const p of line.paths)
    for (let i = 0; i < p.length - 1; i++) {
      add(p[i], p[i + 1])
      add(p[i + 1], p[i])
    }
  for (const p of line.oneWayPaths ?? []) for (let i = 0; i < p.length - 1; i++) add(p[i], p[i + 1])
  n = { nb, ok: new Map(), trunk: new Map() }
  nets.set(line.id, n)
  return n
}

/** 지선 경로 pi의 끝 end에서 본선으로 이어지는 이웃 (직진 방향, 없으면 null) */
function trunkNeighbor(line: Line, pi: number, end: string): string | null {
  const net = lineNet(line)
  const key = `${pi}|${end}`
  if (net.trunk.has(key)) return net.trunk.get(key)!
  const path = line.paths[pi]
  const inner = path[0] === end ? path[1] : path[path.length - 2]
  let best: { dot: number; id: string } | null = null
  line.paths.forEach((q, qi) => {
    if (qi === pi || isLoopPath(line, qi)) return
    const j = q.indexOf(end)
    if (j <= 0 || j >= q.length - 1) return
    for (const c of [q[j - 1], q[j + 1]]) {
      if (c === inner) continue
      const dot = angle(inner, end, c)
      if (!best || dot > best.dot) best = { dot, id: c }
    }
  })
  const b = best as { dot: number; id: string } | null
  const res = b && b.dot >= -0.2 ? b.id : null
  net.trunk.set(key, res)
  return res
}

/** p에서 s로 들어온 열차가 갈아타지 않고 n으로 갈 수 있는지 */
export function canContinue(lineId: string, p: string, s: string, n: string): boolean {
  if (p === n) return false
  const line = getLine(lineId)
  const net = lineNet(line)
  const key = `${p}>${s}>${n}`
  const hit = net.ok.get(key)
  if (hit != null) return hit
  let res = false
  // 한 경로를 따라 지나가기 (순환선은 끝과 처음이 이어진다)
  line.paths.forEach((path, pi) => {
    if (res) return
    const loop = isLoopPath(line, pi)
    const arr = loop ? path.slice(0, -1) : path
    const L = arr.length
    const i = arr.indexOf(s)
    if (i < 0) return
    const a = loop ? arr[(i - 1 + L) % L] : arr[i - 1]
    const b = loop ? arr[(i + 1) % L] : arr[i + 1]
    if ((a === p && b === n) || (a === n && b === p)) res = true
  })
  // 지선 끝에서 본선 직진 방향으로
  if (!res)
    line.paths.forEach((path, pi) => {
      if (res || isLoopPath(line, pi) || path.length < 2) return
      if (path[0] !== s && path[path.length - 1] !== s) return
      const inner = path[0] === s ? path[1] : path[path.length - 2]
      const t = trunkNeighbor(line, pi, s)
      if (t && ((p === inner && n === t) || (p === t && n === inner))) res = true
    })
  // 일방향 순환 구간 (6호선 응암순환): 구간 안은 진행 방향대로, 시작·끝 역에서는 본선과 이어진다
  if (!res)
    for (const w of line.oneWayPaths ?? []) {
      for (let i = 1; i < w.length - 1; i++) if (w[i - 1] === p && w[i] === s && w[i + 1] === n) res = true
      const closed = w[0] === w[w.length - 1]
      if (closed && w[0] === s && !w.includes(p) && n === w[1]) res = true
      if (closed && w[0] === s && p === w[w.length - 2] && !w.includes(n)) res = true
    }
  net.ok.set(key, res)
  return res
}

/** 역 s에서 이 노선 열차가 갈 수 있는 다음 역들 */
export function lineNeighbors(lineId: string, s: string): string[] {
  return lineNet(getLine(lineId)).nb.get(s) ?? []
}

const reachCache = new Map<string, { stations: Set<string>; terminals: string[] }>()

/** p -> s 로 달리는 열차가 갈아타지 않고 갈 수 있는 역들과, 갈 수 있는 노선 끝(종착역)들. 직진 방향 종착역이 먼저 */
export function reachFrom(lineId: string, p: string, s: string): { stations: Set<string>; terminals: string[] } {
  const key = `${lineId}|${p}>${s}`
  const hit = reachCache.get(key)
  if (hit) return hit
  const stations = new Set<string>()
  const terminals: string[] = []
  const seen = new Set<string>()
  const walk = (a: string, b: string) => {
    const k = `${a}>${b}`
    if (seen.has(k)) return
    seen.add(k)
    stations.add(b)
    const next = lineNeighbors(lineId, b)
      .filter((c) => canContinue(lineId, a, b, c))
      .sort((x, y) => angle(a, b, y) - angle(a, b, x))
    if (!next.length) {
      if (!terminals.includes(b)) terminals.push(b)
      return
    }
    for (const c of next) walk(b, c)
  }
  walk(p, s)
  const res = { stations, terminals }
  reachCache.set(key, res)
  return res
}

/** 한 번에 타고 가는 구간에서 탈 열차 고르기 */
export interface LegService {
  /** 타도 되는 열차의 종착역 (노선 끝 기준) */
  ok: string[]
  /** 같은 방향이지만 도중에 다른 곳으로 갈라지는 열차의 종착역 */
  avoid: string[]
  /** 그 열차들이 갈라지는 역 */
  splits: string[]
}

export function legService(lineId: string, legStations: string[]): LegService | null {
  if (legStations.length < 2) return null
  const first = reachFrom(lineId, legStations[0], legStations[1]).terminals
  if (!first.length) return null // 순환선
  let cur = first
  const splits: string[] = []
  for (let i = 1; i < legStations.length - 1; i++) {
    const f = reachFrom(lineId, legStations[i], legStations[i + 1]).terminals
    if (f.length < cur.length) splits.push(legStations[i])
    cur = f
  }
  return { ok: cur, avoid: first.filter((t) => !cur.includes(t)), splits }
}

/** 실시간 정보의 열차 종착역 이름이 이 구간을 끝까지 가는 열차인지 (모르면 null) */
export function servesLeg(lineId: string, legStations: string[], terminalName: string): boolean | null {
  const name = terminalName.replace(/\(.*\)/, '').replace(/역$/, '').trim()
  const n = legStations.length
  if (n < 2) return null
  const last = legStations[n - 1]
  const { stations } = reachFrom(lineId, legStations[n - 2], last)
  const cand = [last, ...stations]
  if (cand.some((id) => nameOnLine(getStation(id), lineId) === name || getStation(id).name === name)) return true
  const all = [...lineNet(getLine(lineId)).nb.keys()]
  return all.some((id) => nameOnLine(getStation(id), lineId) === name || getStation(id).name === name) ? false : null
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
    const push = (d: Omit<Direction, 'key' | 'line' | 'station' | 'terminal' | 'terminals'>) => {
      if (seen.has(d.next)) return
      seen.add(d.next)
      const terminals = d.loopLabel ? [] : reachFrom(lid, stationId, d.next).terminals
      out.push({ key: `${lid}>${d.next}`, line: lid, station: stationId, terminal: terminals[0] ?? null, terminals, ...d })
    }
    line.paths.forEach((p, pi) => {
      const i = p.indexOf(stationId)
      if (i < 0) return
      if (isLoopPath(line, pi)) {
        const cyc = p.slice(0, -1)
        const n = cyc.length
        const ci = cyc.indexOf(stationId)
        push({ next: cyc[(ci + 1) % n], loopLabel: '내선순환', sequence: cyc, index: ci })
        const rev = [...cyc].reverse()
        const ri = rev.indexOf(stationId)
        push({ next: rev[(ri + 1) % n], loopLabel: '외선순환', sequence: rev, index: ri })
        return
      }
      if (i < p.length - 1) push({ next: p[i + 1], sequence: p, index: i })
      if (i > 0) {
        const rev = [...p].reverse()
        push({ next: p[i - 1], sequence: rev, index: p.length - 1 - i })
      }
    })
    line.oneWayPaths?.forEach((p) => {
      const i = p.indexOf(stationId)
      if (i < 0 || i >= p.length - 1) return
      push({ next: p[i + 1], loopLabel: `${getStation(p[0]).name}순환`, sequence: p, index: i })
    })
  }
  dirCache.set(ck, out)
  return out
}

export function directionLabel(d: Direction): string {
  return `${nameOnLine(getStation(d.next), d.line)} 방면`
}

/** 종착역 이름 목록 -> '인천·신창·서동탄행 등' */
export function terminalsText(ids: string[], lineId: string, max = 3): string {
  if (!ids.length) return ''
  const names = ids.slice(0, max).map((id) => nameOnLine(getStation(id), lineId))
  return `${names.join('·')}행${ids.length > max ? ' 등' : ''}`
}

export function terminalLabel(d: Direction): string {
  if (d.loopLabel) return d.loopLabel
  return terminalsText(
    d.terminals.filter((t) => t !== d.station),
    d.line,
  )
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
