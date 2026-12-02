import { getLine, getStation, lines, nameOnLine, type Line, type LineSegment } from '../data/network'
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
  const speed = segmentOf(line, a, b)?.speed ?? line.speed
  return Math.max(1, (d * DETOUR * 60) / speed + line.dwell)
}

// ---------- 운행 계통 보정 구간 (지선·말단 배차, 셔틀, 주요 종착역) ----------
const segCache = new Map<string, Map<string, LineSegment>>()

/** 선로 a-b 가 속한 보정 구간 (없으면 null) */
export function segmentOf(line: Line, a: string, b: string): LineSegment | null {
  let m = segCache.get(line.id)
  if (!m) {
    m = new Map()
    for (const g of line.segments ?? []) {
      const set = new Set(g.stations)
      for (const p of [...line.paths, ...(line.oneWayPaths ?? [])])
        for (let i = 0; i < p.length - 1; i++) if (set.has(p[i]) && set.has(p[i + 1])) m.set(`${p[i]}|${p[i + 1]}`, g).set(`${p[i + 1]}|${p[i]}`, g)
    }
    segCache.set(line.id, m)
  }
  return m.get(`${a}|${b}`) ?? null
}

/** 구간에서 본선과 맞닿는 역 (구간 밖 이웃이 있는 역) */
function isSegmentJunction(lineId: string, g: LineSegment, id: string): boolean {
  return g.stations.includes(id) && lineNeighbors(lineId, id).some((n) => !g.stations.includes(n))
}

/** 셔틀 구간(runsTo)에서 열차가 실제로 다니는 범위: 구간 + runsTo 까지 이어지는 역들 */
const rangeCache = new Map<LineSegment, Set<string>>()
export function serviceRange(lineId: string, g: LineSegment): Set<string> {
  const hit = rangeCache.get(g)
  if (hit) return hit
  const range = new Set(g.stations)
  if (g.runsTo) {
    // runsTo 에서 구간까지 가장 짧은 길 (노선 이웃 따라 BFS)
    const prev = new Map<string, string | null>([[g.runsTo, null]])
    const q = [g.runsTo]
    let hitId: string | null = null
    while (q.length) {
      const a = q.shift()!
      if (g.stations.includes(a)) {
        hitId = a
        break
      }
      for (const b of lineNeighbors(lineId, a))
        if (!prev.has(b)) {
          prev.set(b, a)
          q.push(b)
        }
    }
    for (let x = hitId; x; x = prev.get(x) ?? null) range.add(x)
  }
  rangeCache.set(g, range)
  return range
}

/** 이 노선의 셔틀 구간들 */
export function shuttleSegments(lineId: string): LineSegment[] {
  return (getLine(lineId).segments ?? []).filter((g) => g.runsTo)
}

/** a -> b 로 가는 열차의 종착역 표시.
 *  - 셔틀 구간 안(갈림역 제외)에서 본선 쪽으로 나가면 그 셔틀의 끝 역 (예: 광명 -> 영등포)
 *  - 하루 몇 회뿐인 말단은 구간 밖에서 볼 때 주요 종착역으로 (예: 임진강 -> 문산). dest가 그 말단 안이면 그대로 */
export function endsToward(lineId: string, a: string, b: string, dest?: string): string[] {
  const out: string[] = []
  for (const t of terminalsToward(lineId, a, b, dest)) if (!out.includes(t.shown)) out.push(t.shown)
  return out
}

/** endsToward 의 자세한 버전: 실제 노선 끝(raw)과 표시할 종착역(shown) */
function terminalsToward(lineId: string, a: string, b: string, dest?: string): { raw: string; shown: string }[] {
  const line = getLine(lineId)
  const reach = reachFrom(lineId, a, b)
  for (const g of line.segments ?? []) {
    if (!g.runsTo || !g.stations.includes(a) || isSegmentJunction(lineId, g, a)) continue
    if ([...reach.stations].some((x) => !g.stations.includes(x))) return [{ raw: g.runsTo, shown: g.runsTo }]
  }
  const out: { raw: string; shown: string }[] = []
  for (const t of reach.terminals) {
    const g = (line.segments ?? []).find((x) => x.main && x.stations.includes(t))
    let shown = t
    if (g && g.main) {
      const inside = (id?: string) => !!id && g.stations.includes(id) && id !== g.main
      // 구간 안에 있거나, 구간으로 들어가는 역(main 자신)이거나, 목적지가 구간 안이면 실제 끝 역
      if (!inside(a) && !inside(dest) && a !== g.main) shown = g.main
    }
    // 주요 종착역으로 바뀌지 않은 셔틀 구간 끝은 셔틀이 다니는 범위 안에서만 탈 수 있다 (서울역에는 광명행이 없다)
    const shuttle = (line.segments ?? []).find((x) => x.runsTo && x.stations.includes(t) && !isSegmentJunction(lineId, x, t))
    if (shown === t && shuttle && !serviceRange(lineId, shuttle).has(a)) continue
    out.push({ raw: t, shown })
  }
  return out
}

/** a -> b 로 출발한 열차가 target 까지 지나는 역들 (b 부터 target 까지). 갈 수 없으면 null */
export function pathToward(lineId: string, a: string, b: string, target: string): string[] | null {
  const seen = new Set<string>()
  const walk = (p: string, s: string): string[] | null => {
    if (s === target) return [s]
    const k = `${p}>${s}`
    if (seen.has(k)) return null
    seen.add(k)
    for (const n of lineNeighbors(lineId, s)) {
      if (!canContinue(lineId, p, s, n)) continue
      const rest = walk(s, n)
      if (rest) return [s, ...rest]
    }
    return null
  }
  return walk(a, b)
}

/** 갈림목 앞 방향을 행선지별로 나눈 갈래 */
export interface BranchGroup {
  /** 표시할 종착역 */
  end: string
  /** 이 역(포함)부터 그 종착역까지 지나는 역들 */
  path: string[]
  /** 이 갈래에만 있는 역 (다른 갈래와 겹치지 않는 부분). 실시간 열차를 갈래에 나눌 때 쓴다 */
  own: Set<string>
}

/** 방향에 행선지가 둘 이상이면(갈림목을 앞둔 방향) 갈래 목록, 아니면 null */
export function branchGroups(d: Direction): BranchGroup[] | null {
  if (d.loopLabel) return null
  const ts = terminalsToward(d.line, d.station, d.next)
  const ends = [...new Set(ts.map((t) => t.shown))]
  if (ends.length < 2) return null
  const groups = ends.map((end) => {
    const stations = new Set<string>()
    let path: string[] = [d.station]
    for (const t of ts.filter((x) => x.shown === end)) {
      const p = pathToward(d.line, d.station, d.next, t.raw)
      if (!p) continue
      p.forEach((x) => stations.add(x))
      if (p.length + 1 > path.length) path = [d.station, ...p]
    }
    // 표시 종착역이 실제 끝보다 앞이면(main) 그 역까지만
    const cut = path.indexOf(end)
    if (cut > 0) path = path.slice(0, cut + 1)
    return { end, path, stations }
  })
  return groups.map((g) => ({
    end: g.end,
    path: g.path,
    own: new Set([...g.stations].filter((x) => !groups.some((o) => o !== g && o.stations.has(x)))),
  }))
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
  /** 갈림역과 그곳에서 다른 방향으로 가는 열차의 종착역 */
  splits: { station: string; terminals: string[] }[]
}

export function legService(lineId: string, legStations: string[]): LegService | null {
  if (legStations.length < 2) return null
  const dest = legStations[legStations.length - 1]
  const first = endsToward(lineId, legStations[0], legStations[1], dest)
  if (!first.length) return null // 순환선
  // 셔틀 구간에서 출발: 그 셔틀만 탄다
  const shuttle = shuttleSegments(lineId).find((g) => first.length === 1 && first[0] === g.runsTo && g.stations.includes(legStations[0]))
  if (shuttle) return { ok: first, splits: [] }
  let cur = first
  const splits: LegService['splits'] = []
  for (let i = 1; i < legStations.length - 1; i++) {
    const station = legStations[i]
    const onward = endsToward(lineId, station, legStations[i + 1], dest)
    const leaving = cur.filter((t) => !onward.includes(t))
    if (leaving.length) {
      splits.push({ station, terminals: leaving })
      cur = cur.filter((t) => onward.includes(t))
    }
  }
  return { ok: cur, splits }
}

/** 역 이름 비교용: 괄호 설명과 끝의 '역'을 뗀다 (API는 '서울', 노선 데이터는 '서울역') */
export const normStationName = (s: string) => s.replace(/\(.*?\)/g, '').replace(/역$/, '').trim()

/** p -> s 로 달리는 이 노선 열차가 이름이 terminalName 인 종착역으로 가는 열차일 수 있는지. 그런 역을 모르면 null */
export function goesToward(lineId: string, p: string, s: string, terminalName: string): boolean | null {
  const name = normStationName(terminalName)
  const match = (id: string) => normStationName(nameOnLine(getStation(id), lineId)) === name || normStationName(getStation(id).name) === name
  if ([...reachFrom(lineId, p, s).stations].some(match)) return true
  return [...lineNet(getLine(lineId)).nb.keys()].some(match) ? false : null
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
      const terminals = d.loopLabel ? [] : endsToward(lid, stationId, d.next)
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

/** 종착역 이름 목록 -> '인천·신창·서동탄행 등' (suffix '방면'이면 '인천·신창·서동탄 방면') */
export function terminalsText(ids: string[], lineId: string, max = 3, suffix: '행' | ' 방면' = '행'): string {
  if (!ids.length) return ''
  const names = ids.slice(0, max).map((id) => nameOnLine(getStation(id), lineId))
  return `${names.join('·')}${suffix}${ids.length > max ? ' 등' : ''}`
}

/** 방향 아래 작은 글씨: 이 방향 열차가 향하는 종점 쪽 ('소요산 방면', '인천·신창·서동탄 방면').
 *  열차마다 행선지는 다르므로 '…행'이라고 하지 않는다 (실제 행선지는 실시간 정보에서) */
export function terminalLabel(d: Direction): string {
  if (d.loopLabel) return d.loopLabel
  return terminalsText(
    d.terminals.filter((t) => t !== d.station),
    d.line,
    3,
    ' 방면',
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

/** 이 노선에서 이름이 name 인 역 id ('서울'/'서울역'처럼 표기가 달라도 찾는다) */
export function findOnLine(lineId: string, name: string): string | null {
  const want = normStationName(name)
  for (const id of lineNet(getLine(lineId)).nb.keys()) {
    if (normStationName(nameOnLine(getStation(id), lineId)) === want || normStationName(getStation(id).name) === want) return id
  }
  return null
}
