import { getLine, getStation, lines, network } from '../data/network'
import { headwayAt, minutesOfDay } from './arrivals'
import { directionsAt, rideMinutes, type Direction } from './topology'
import { exactTransferMinutes, transferMinutes } from './stationLayout'

type NodeKey = string // `${stationId}|${lineId}`
const nk = (s: string, l: string): NodeKey => `${s}|${l}`

interface Edge {
  to: NodeKey
  kind: 'ride' | 'transfer' | 'walk'
  minutes: number
}

let graph: Map<NodeKey, Edge[]> | null = null

function buildGraph() {
  const g = new Map<NodeKey, Edge[]>()
  const add = (a: NodeKey, e: Edge) => {
    if (!g.has(a)) g.set(a, [])
    const list = g.get(a)!
    if (!list.some((x) => x.to === e.to && x.kind === e.kind)) list.push(e)
  }
  for (const line of lines) {
    const pairs: [string, string, boolean][] = []
    for (const p of line.paths) for (let i = 0; i < p.length - 1; i++) pairs.push([p[i], p[i + 1], true])
    for (const p of line.oneWayPaths ?? []) for (let i = 0; i < p.length - 1; i++) pairs.push([p[i], p[i + 1], false])
    for (const [a, b, both] of pairs) {
      const m = rideMinutes(line, a, b)
      add(nk(a, line.id), { to: nk(b, line.id), kind: 'ride', minutes: m })
      if (both) add(nk(b, line.id), { to: nk(a, line.id), kind: 'ride', minutes: m })
    }
  }
  for (const s of network.stations) {
    for (const p of s.platforms) {
      for (const q of s.platforms) {
        if (p.line === q.line) continue
        add(nk(s.id, p.line), { to: nk(s.id, q.line), kind: 'transfer', minutes: transferMinutes(s.id, p.line, q.line) })
      }
    }
  }
  for (const [a, b, min] of network.walkLinks) {
    for (const p of getStation(a).platforms)
      for (const q of getStation(b).platforms) {
        add(nk(a, p.line), { to: nk(b, q.line), kind: 'walk', minutes: min })
        add(nk(b, q.line), { to: nk(a, p.line), kind: 'walk', minutes: min })
      }
  }
  return g
}

export type RoutePref = 'time' | 'transfer'

export interface Leg {
  line: string
  stations: string[]
  rideMinutes: number
  direction: Direction | null
  /** 이 구간 탑승 전 예상 대기 */
  waitMinutes: number
}

export interface Transfer {
  station: string
  toStation: string
  fromLine: string
  toLine: string
  walkMinutes: number
  kind: 'transfer' | 'walk'
}

export interface Route {
  from: string
  to: string
  legs: Leg[]
  transfers: Transfer[]
  totalMinutes: number
  rideMinutes: number
  waitMinutes: number
  walkMinutes: number
  stops: number
  departAt: Date
  arriveAt: Date
}

class MinHeap<T> {
  private a: { k: number; v: T }[] = []
  get size() {
    return this.a.length
  }
  push(k: number, v: T) {
    const a = this.a
    a.push({ k, v })
    let i = a.length - 1
    while (i > 0) {
      const p = (i - 1) >> 1
      if (a[p].k <= a[i].k) break
      ;[a[p], a[i]] = [a[i], a[p]]
      i = p
    }
  }
  pop(): { k: number; v: T } | undefined {
    const a = this.a
    if (!a.length) return undefined
    const top = a[0]
    const last = a.pop()!
    if (a.length) {
      a[0] = last
      let i = 0
      for (;;) {
        const l = i * 2 + 1
        const r = l + 1
        let m = i
        if (l < a.length && a[l].k < a[m].k) m = l
        if (r < a.length && a[r].k < a[m].k) m = r
        if (m === i) break
        ;[a[m], a[i]] = [a[i], a[m]]
        i = m
      }
    }
    return top
  }
}

// 경로 선택용 가중치(표시 시간에는 포함하지 않음): 비슷한 시간이면 환승이 적은 경로를 고른다
const TRANSFER_PENALTY = { time: 4, transfer: 45 } as const

export function findRoute(from: string, to: string, pref: RoutePref, now = new Date()): Route | null {
  if (from === to) return null
  graph ??= buildGraph()
  const t0 = minutesOfDay(now)
  const wait = (lineId: string) => headwayAt(getLine(lineId), t0) / 2
  const dist = new Map<NodeKey, number>()
  const prev = new Map<NodeKey, { from: NodeKey; edge: Edge | null }>()
  const heap = new MinHeap<NodeKey>()
  for (const p of getStation(from).platforms) {
    const k = nk(from, p.line)
    const c = wait(p.line)
    dist.set(k, c)
    prev.set(k, { from: '', edge: null })
    heap.push(c, k)
  }
  const goalLines = new Set(getStation(to).platforms.map((p) => p.line))
  let goal: NodeKey | null = null
  while (heap.size) {
    const { k: d, v: u } = heap.pop()!
    if (d > (dist.get(u) ?? Infinity)) continue
    const [sid, lid] = u.split('|')
    if (sid === to && goalLines.has(lid)) {
      goal = u
      break
    }
    for (const e of graph.get(u) ?? []) {
      let c = e.minutes
      if (e.kind !== 'ride') {
        c += wait(e.to.split('|')[1])
        c += TRANSFER_PENALTY[pref]
      }
      const nd = d + c
      if (nd < (dist.get(e.to) ?? Infinity)) {
        dist.set(e.to, nd)
        prev.set(e.to, { from: u, edge: e })
        heap.push(nd, e.to)
      }
    }
  }
  if (!goal) return null

  // 경로 복원
  const chain: { node: NodeKey; edge: Edge | null }[] = []
  for (let k: NodeKey = goal; k; ) {
    const p = prev.get(k)!
    chain.unshift({ node: k, edge: p.edge })
    k = p.from
  }
  const legs: Leg[] = []
  const transfers: Transfer[] = []
  let cur: Leg | null = null
  for (let i = 0; i < chain.length; i++) {
    const { node, edge } = chain[i]
    const [sid, lid] = node.split('|')
    if (!edge) {
      cur = { line: lid, stations: [sid], rideMinutes: 0, direction: null, waitMinutes: wait(lid) }
      continue
    }
    if (edge.kind === 'ride') {
      cur!.stations.push(sid)
      cur!.rideMinutes += edge.minutes
    } else {
      const [psid, plid] = chain[i - 1].node.split('|')
      transfers.push({ station: psid, toStation: sid, fromLine: plid, toLine: lid, walkMinutes: edge.minutes, kind: edge.kind === 'walk' ? 'walk' : 'transfer' })
      legs.push(cur!)
      cur = { line: lid, stations: [sid], rideMinutes: 0, direction: null, waitMinutes: wait(lid) }
    }
  }
  if (cur) legs.push(cur)
  // 탑승하지 않는 구간(출발역에서 바로 환승 등) 정리
  const cleanLegs = legs.filter((l) => l.stations.length > 1)
  for (const l of cleanLegs) {
    l.direction = directionsAt(l.stations[0], l.line).find((d) => d.next === l.stations[1]) ?? null
  }
  const cleanTransfers = transfers.filter((t) => cleanLegs.some((l) => l.line === t.toLine && l.stations[0] === t.toStation))
  // 표시용 환승 시간은 실제 환승 경로(역 3D 구조의 길 안내와 같은 값)로 다시 계산
  for (const t of cleanTransfers) {
    if (t.kind !== 'transfer') continue
    const next = cleanLegs.find((l) => l.line === t.toLine && l.stations[0] === t.toStation)
    const exact = next?.direction ? exactTransferMinutes(t.station, t.fromLine, next.direction.key) : null
    if (exact != null) t.walkMinutes = exact
  }
  const ride = cleanLegs.reduce((a, l) => a + l.rideMinutes, 0)
  const waitTotal = cleanLegs.reduce((a, l) => a + l.waitMinutes, 0)
  const walkTotal = cleanTransfers.reduce((a, t) => a + t.walkMinutes, 0)
  const total = ride + waitTotal + walkTotal
  return {
    from,
    to,
    legs: cleanLegs,
    transfers: cleanTransfers,
    totalMinutes: total,
    rideMinutes: ride,
    waitMinutes: waitTotal,
    walkMinutes: walkTotal,
    stops: cleanLegs.reduce((a, l) => a + l.stations.length - 1, 0),
    departAt: now,
    arriveAt: new Date(now.getTime() + total * 60000),
  }
}
