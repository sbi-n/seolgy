import { getLine, getStation, network } from '../data/network'
import { edgeFrequency, legFrequency, minutesOfDay, pickHeadway, serviceState } from './arrivals'
import { canContinue, directionsAt, lineNeighbors, rideMinutes, segmentOf, serviceRange, type Direction } from './topology'
import { exactTransferMinutes, transferMinutes } from './stationLayout'

// 탐색 상태: `${역}|${노선}|${직전 역}`. 직전 역이 ''이면 승강장에서 기다리는 중(아직 안 탐)
// 직전 역을 기억해서, 갈림목에서 열차가 갈 수 없는 쪽(되돌아가기, 다른 지선으로 꺾기)은 내려서 갈아타게 한다
type State = string
const st = (s: string, l: string, p: string): State => `${s}|${l}|${p}`

/** 같은 노선 다른 열차로 갈아탈 때 걷는 시간(분): 갈림목 역의 다른 승강장 */
const SAME_LINE_TRANSFER = 3

let walks: Map<string, [string, number][]> | null = null
function walkLinks() {
  if (walks) return walks
  walks = new Map()
  for (const [a, b, min] of network.walkLinks) {
    walks.set(a, [...(walks.get(a) ?? []), [b, min]])
    walks.set(b, [...(walks.get(b) ?? []), [a, min]])
  }
  return walks
}

export type RoutePref = 'time' | 'transfer'

export interface Leg {
  line: string
  stations: string[]
  rideMinutes: number
  direction: Direction | null
  /** 이 구간 탑승 전 예상 대기 */
  waitMinutes: number
  /** 이 구간을 타기 전에 하는 환승·도보 (첫 구간이면 출발역에서 걸어가기) */
  before: Transfer | null
}

export interface Transfer {
  station: string
  toStation: string
  fromLine: string
  toLine: string
  walkMinutes: number
  /** same: 같은 노선에서 갈림목 때문에 다른 열차로 갈아타기 */
  kind: 'transfer' | 'walk' | 'same'
}

export interface Route {
  from: string
  to: string
  legs: Leg[]
  /** 탑승 구간 사이의 환승 (역 사이 도보 환승 포함) */
  transfers: Transfer[]
  /** 마지막에 내린 역에서 도착역까지 걸어가기 */
  finalWalk: Transfer | null
  totalMinutes: number
  rideMinutes: number
  waitMinutes: number
  walkMinutes: number
  stops: number
  departAt: Date
  arriveAt: Date | null
}

type Cost = { transfers: number; minutes: number }
const compareCost = (a: Cost, b: Cost) => a.transfers - b.transfers || a.minutes - b.minutes

class MinHeap<T> {
  private a: { k: Cost; v: T }[] = []
  get size() {
    return this.a.length
  }
  push(k: Cost, v: T) {
    const a = this.a
    a.push({ k, v })
    let i = a.length - 1
    while (i > 0) {
      const p = (i - 1) >> 1
      if (compareCost(a[p].k, a[i].k) <= 0) break
      ;[a[p], a[i]] = [a[i], a[p]]
      i = p
    }
  }
  pop(): { k: Cost; v: T } | undefined {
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
        if (l < a.length && compareCost(a[l].k, a[m].k) < 0) m = l
        if (r < a.length && compareCost(a[r].k, a[m].k) < 0) m = r
        if (m === i) break
        ;[a[m], a[i]] = [a[i], a[m]]
        i = m
      }
    }
    return top
  }
}

// 최소 시간에서는 비슷한 시간이면 환승이 적은 경로를 고른다 (표시 시간에는 포함하지 않음)
const TRANSFER_PENALTY = 4

export interface RouteOptions {
  /** KTX·SRT 포함 (예매·별도 요금이 필요해 기본은 제외) */
  highspeed?: boolean
}

export function findRoute(from: string, to: string, pref: RoutePref, now = new Date(), opts: RouteOptions = {}): Route | null {
  if (from === to) return null
  const t0 = minutesOfDay(now)
  const usable = (lineId: string) => opts.highspeed || getLine(lineId).kind !== 'highspeed'
  // 상태: `${역}|${노선}|${직전 역}|${셔틀}` - 셔틀은 그 노선 segments 중 runsTo 구간 번호 (''이면 일반 열차)
  type Step = { from: State; kind: 'ride' | 'transfer' | 'walk' | 'same' | 'start'; minutes: number }
  const key = (s: string, l: string, p: string, svc: string) => `${st(s, l, p)}|${svc}`
  const dist = new Map<State, Cost>()
  const prev = new Map<State, Step>()
  const heap = new MinHeap<State>()
  const relax = (u: State, d: Cost, v: State, cost: number, kind: Step['kind'], minutes: number, transfer = false) => {
    const nd = {
      transfers: d.transfers + (transfer && pref === 'transfer' ? 1 : 0),
      minutes: d.minutes + cost + (transfer && pref === 'time' ? TRANSFER_PENALTY : 0),
    }
    const best = dist.get(v)
    if (!best || compareCost(nd, best) < 0) {
      dist.set(v, nd)
      prev.set(v, { from: u, kind, minutes })
      heap.push(nd, v)
    }
  }
  const start = { transfers: 0, minutes: 0 }
  for (const p of getStation(from).platforms) {
    const k = key(from, p.line, '', '')
    if (dist.has(k)) continue
    dist.set(k, start)
    prev.set(k, { from: '', kind: 'start', minutes: 0 })
    heap.push(start, k)
  }
  const freq = (lid: string, a: string, b: string) => edgeFrequency(lid, a, b, t0).minutes
  let goal: State | null = null
  while (heap.size) {
    const { k: d, v: u } = heap.pop()!
    if (d !== dist.get(u)) continue
    const [sid, lid, pv, svc] = u.split('|')
    // 타고 들어왔거나, 가까운 역에서 걸어서 도착
    if (sid === to && (pv || prev.get(u)?.kind === 'walk')) {
      goal = u
      break
    }
    // 출발·도착역의 도보는 해당 역에서 탈 수 있는 열차나 환승 횟수와 무관하다.
    for (const [b, min] of walkLinks().get(sid) ?? []) {
      for (const q of new Set(getStation(b).platforms.map((p) => p.line))) {
        if (usable(q) || b === to) relax(u, d, key(b, q, '', ''), min, 'walk', min, sid !== from && b !== to)
      }
    }
    if (!usable(lid)) continue
    const line = getLine(lid)
    const shuttles = line.segments ?? []
    const isShuttleEdge = (a: string, b: string) => !!segmentOf(line, a, b)?.runsTo
    // 타고 가기 (갈림목 규칙을 지키는 쪽으로만). 대기 시간은 열차를 탈 때 더한다
    for (const n of lineNeighbors(lid, sid)) {
      if (pv && !canContinue(lid, pv, sid, n)) continue
      const m = rideMinutes(line, sid, n)
      if (!pv) {
        // 승강장에서 탄다: 일반 열차, 또는 이 역이 셔틀 범위 안이면 셔틀
        if (!isShuttleEdge(sid, n)) relax(u, d, key(n, lid, sid, ''), m + freq(lid, sid, n) / 2, 'ride', m)
        shuttles.forEach((g, gi) => {
          if (!g.runsTo || !g.headway) return
          const range = serviceRange(lid, g)
          if (range.has(sid) && range.has(n)) relax(u, d, key(n, lid, sid, String(gi)), m + pickHeadway(g.headway, t0) / 2, 'ride', m)
        })
      } else if (svc === '') {
        // 일반 열차는 셔틀 구간에 못 들어간다. 더 드문 구간으로 들어가면 그만큼 더 기다린 셈
        if (isShuttleEdge(sid, n)) continue
        const extra = Math.max(0, freq(lid, sid, n) - freq(lid, pv, sid)) / 2
        // 셔틀로 갈아탈 거라면 일찍 갈아타는 쪽을 고르도록 일반 열차 구간에 아주 작은 값을 더한다
        relax(u, d, key(n, lid, sid, ''), m + extra + 0.01, 'ride', m)
      } else {
        // 셔틀은 자기 범위 안에서만
        const g = shuttles[Number(svc)]
        if (!serviceRange(lid, g).has(n)) continue
        relax(u, d, key(n, lid, sid, svc), m, 'ride', m)
      }
    }
    if (!pv) continue
    // 다른 노선으로 환승
    for (const q of new Set(getStation(sid).platforms.map((p) => p.line))) {
      if (q === lid || !usable(q)) continue
      const m = transferMinutes(sid, lid, q)
      relax(u, d, key(sid, q, '', ''), m, 'transfer', m, true)
    }
    // 같은 노선 다른 열차로 (갈림목에서 다른 방향·지선으로, 셔틀로)
    relax(u, d, key(sid, lid, '', ''), SAME_LINE_TRANSFER, 'same', SAME_LINE_TRANSFER, true)
  }
  if (!goal) return null

  // 경로 복원
  const chain: { node: State; step: Step }[] = []
  for (let k: State = goal; k; ) {
    const step = prev.get(k)!
    chain.unshift({ node: k, step })
    k = step.from
  }
  // 구간과 그 앞의 환승을 차례로 모은다. 타지 않은 구간(출발역에서 바로 걷기 등)은 버리고, 그 앞 환승은 다음 구간으로 넘긴다
  const wait = (lid: string, stations: string[]) => legFrequency(lid, stations, now).minutes / 2
  const cleanLegs: Leg[] = []
  let cur: Leg | null = null
  let pending: Transfer | null = null
  const close = () => {
    if (cur && cur.stations.length > 1) {
      cur.waitMinutes = wait(cur.line, cur.stations)
      cur.direction = directionsAt(cur.stations[0], cur.line).find((d) => d.next === cur!.stations[1]) ?? null
      cleanLegs.push(cur)
    }
  }
  for (let i = 0; i < chain.length; i++) {
    const { node, step } = chain[i]
    const [sid, lid] = node.split('|')
    if (step.kind === 'start') {
      cur = { line: lid, stations: [sid], rideMinutes: 0, direction: null, waitMinutes: 0, before: null }
      continue
    }
    if (step.kind === 'ride') {
      if (cur!.stations.length === 1 && pending) {
        cur!.before = pending
        pending = null
      }
      cur!.stations.push(sid)
      cur!.rideMinutes += step.minutes
    } else {
      const [psid, plid] = chain[i - 1].node.split('|')
      close()
      pending = { station: psid, toStation: sid, fromLine: plid, toLine: lid, walkMinutes: step.minutes, kind: step.kind }
      cur = { line: lid, stations: [sid], rideMinutes: 0, direction: null, waitMinutes: 0, before: null }
    }
  }
  close()
  const finalWalk = pending && pending.kind === 'walk' ? pending : null
  const cleanTransfers = cleanLegs.slice(1).flatMap((l) => (l.before ? [l.before] : []))
  // 표시용 환승 시간은 실제 환승 경로(역 3D 구조의 길 안내와 같은 값)로 다시 계산
  for (const l of cleanLegs) {
    const t = l.before
    if (!t || t.kind !== 'transfer' || !l.direction) continue
    const exact = exactTransferMinutes(t.station, t.fromLine, l.direction.key)
    if (exact != null) t.walkMinutes = exact
  }
  const ride = cleanLegs.reduce((a, l) => a + l.rideMinutes, 0)
  const waitTotal = cleanLegs.reduce((a, l) => a + l.waitMinutes, 0)
  const walkTotal = cleanLegs.reduce((a, l) => a + (l.before?.walkMinutes ?? 0), 0) + (finalWalk?.walkMinutes ?? 0)
  const total = ride + waitTotal + walkTotal
  return {
    from,
    to,
    legs: cleanLegs,
    transfers: cleanTransfers,
    finalWalk,
    totalMinutes: total,
    rideMinutes: ride,
    waitMinutes: waitTotal,
    walkMinutes: walkTotal,
    stops: cleanLegs.reduce((a, l) => a + l.stations.length - 1, 0),
    departAt: now,
    arriveAt: cleanLegs.length > 0 && serviceState(now) === 'closed' ? null : new Date(now.getTime() + total * 60000),
  }
}
