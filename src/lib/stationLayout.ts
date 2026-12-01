// 역 구조 모식도 생성기
//
// 실측(OSM): 노선별 승강장 위치·선로 방향, 지하/지상/고가 구분, 출구 위치·번호
// 실측(서울교통공사): 1~8호선 승강장 층·형식·깊이, 승강장 에스컬레이터 위치(칸-문 번호)
// 생성(일반적인 역 구조 규칙): 층 깊이, 대합실, 개찰구, 계단, 통로
//
// 위상 규칙
// - 대합실은 개찰구 두 줄로 [무료 | 유료 | 무료] 구역으로 나뉜다.
// - 출구 통로는 무료 구역에, 환승 통로·층간 연결 계단은 유료 구역에만 붙는다.
// - 승강장 계단은 유료 구역 바닥의 개구부를 통해 승강장으로 내려간다(고가역은 올라간다).
// - 길 안내 경로는 실제 바닥(격자) 위에서 A*로 찾으므로 개구부·엘리베이터를 가로지르지 않고 개찰구를 지난다.
import { getLine, getStation, measuredTransfer, nameOnLine, type Exit, type Line, type Platform, type Station } from '../data/network'
import { localMeters } from './geo'
import { NavGrid, inRect, nearestInRect, rectLocal, rectPoint, rectsOverlap, segmentRect, type ORect, type P2 } from './navgrid'
import { directionsAt, directionLabel, type Direction } from './topology'
import { trainSpec } from './trainSpec'

export type V3 = [number, number, number]

/** 수평 축척 (실제 m -> 모델 단위). 수직은 층 구분이 잘 보이게 과장 */
const H = 0.45
const LEVEL = 7
const UNDER_Y = -LEVEL // 지하 대합실
const ABOVE_Y = 6 // 지상·고가 대합실
const HOLE_PAD = 0.2
/** 에스컬레이터: 경사 30°(가로 = 높이 × 1.73) + 양 끝 평탄부 */
const ESC_SLOPE = 1.73
export const ESC_LANDING = 2
const escalatorRun = (rise: number) => rise * ESC_SLOPE + ESC_LANDING * 2

export interface Stair {
  /** 대합실(또는 아래·위 층) 쪽 끝 */
  from: V3
  /** 승강장(또는 반대 층) 쪽 끝 */
  to: V3
  width: number
  kind: 'stair' | 'escalator'
}

/** 승강장 계단: 대합실 진입점과 승강장 쪽 착지점 포함 */
export interface PStair extends Stair {
  entry: V3
  foot: V3
  /** 승강장 기준 v 좌표 */
  side: number
  /** 실측 위치에 놓인 계단이면 방향별 칸-문 번호 (방향 key -> '7-2') */
  near: Record<string, string>
}

export interface Concourse {
  line: string
  center: V3
  u: P2
  v: P2
  length: number
  width: number
  /** 개찰구 줄 위치 (중심에서 u 방향 ±gate) */
  gate: number
  rect: ORect
  paid: ORect
  unpaid: [ORect, ORect]
}

export interface PlatformDir {
  dir: Direction
  /** +1 / -1 : v축 기준 열차가 서는 쪽 */
  trackSide: 1 | -1
  /** +1 / -1 : u축 기준 열차 진행 방향 */
  travel: 1 | -1
  label: string
}

export interface PlatformModel {
  line: Line
  platform: Platform
  y: number
  center: [number, number]
  u: [number, number]
  v: [number, number]
  length: number
  type: 'island' | 'side'
  decks: { v0: number; v1: number }[]
  tracks: number[]
  stairs: PStair[]
  elevators: { at: P2; y0: number; y1: number }[]
  concourse: Concourse
  dirs: PlatformDir[]
  levelName: string
  /** 실측 승강장 깊이(m) */
  depthM?: number
  /** 형식이 실측 데이터인지 */
  formMeasured: boolean
  /** 실측 승강장 에스컬레이터 위치 (방향 key -> 칸-문 번호들, 그 방향 열차 기준) */
  escAll: Record<string, string[]>
}

export interface ExitModel {
  exit: Exit
  ground: V3
  stair: Stair
  facing: [number, number]
  concourse: Concourse
  floorY: number
  /** 계단 아래 끝 (대합실 층) */
  bottom: P2
}

export interface Connector {
  stair: Stair
  lowerY: number
  upperY: number
  lowerLanding: P2
  upperLanding: P2
}

export interface Floor {
  y: number
  concourses: Concourse[]
  /** 렌더링용 전체 바닥 조각 */
  pieces: ORect[]
  paid: ORect[]
  unpaid: ORect[]
  /** 바닥 개구부 (아래로 내려가는 계단·엘리베이터 통로) */
  holes: ORect[]
  /** 걸을 수 없는 곳 (엘리베이터 등) */
  blocks: ORect[]
}

export interface StationLayout {
  station: Station
  platforms: PlatformModel[]
  exits: ExitModel[]
  connectors: Connector[]
  floors: Floor[]
  levels: { y: number; label: string }[]
  radius: number
  minY: number
  maxY: number
}

export function levelName(y: number): string {
  if (y <= -LEVEL + 0.5) return `지하 ${Math.round(-y / LEVEL)}층`
  if (y < 3) return '지상'
  return `지상 ${Math.round(y / LEVEL) + 1}층`
}

const xz = (p: V3): P2 => [p[0], p[2]]
const v3 = (p: P2, y: number): V3 => [p[0], y, p[1]]
const dist2 = (a: P2, b: P2) => Math.hypot(a[0] - b[0], a[1] - b[1])

/** 계단이 차지하는 바닥 면적 (전체 길이) */
export function stairRect(s: Stair, pad = HOLE_PAD): ORect {
  return segmentRect(xz(s.from), xz(s.to), s.width / 2 + pad)
}

/** 윗층 바닥 아래로 머리가 닿지 않는 높이 */
const HEADROOM = 3

/**
 * 윗층 바닥 개구부 길이: 윗쪽 평탄부 + 계단이 머리 높이만큼 내려갈 때까지의 경사 구간.
 * 그 아래 구간은 윗층 바닥이 그대로 덮는다 (계단·에스컬레이터 길이와 무관)
 */
export function openingLength(s: Stair): number {
  const run = Math.hypot(s.to[0] - s.from[0], s.to[2] - s.from[2])
  const rise = Math.abs(s.to[1] - s.from[1]) || 1
  const esc = s.kind === 'escalator'
  const slope = esc ? ESC_SLOPE : run / rise
  return Math.min(run, (esc ? ESC_LANDING : 0) + HEADROOM * slope + 0.6)
}

/** 윗층 바닥 개구부 (윗쪽 끝에서 openingLength 만큼) */
export function stairOpening(s: Stair, pad = HOLE_PAD): ORect {
  const up = s.to[1] > s.from[1]
  const hi = xz(up ? s.to : s.from)
  const lo = xz(up ? s.from : s.to)
  const l = dist2(hi, lo) || 1
  const len = openingLength(s)
  const end: P2 = [hi[0] + ((lo[0] - hi[0]) / l) * len, hi[1] + ((lo[1] - hi[1]) / l) * len]
  return segmentRect(hi, end, s.width / 2 + pad)
}

const cache = new Map<string, StationLayout>()

export function getLayout(stationId: string): StationLayout {
  const c = cache.get(stationId)
  if (c) return c
  const l = buildLayout(getStation(stationId))
  cache.set(stationId, l)
  return l
}

function buildLayout(station: Station): StationLayout {
  // ---- 승강장 층 배정 ----
  const plats = station.platforms.map((p) => ({ p, line: getLine(p.line) }))
  // OSM layer 값은 노선 간 기준이 제각각이라, 노선별 깊이 순위를 우선하고 layer는 동률일 때만 쓴다
  // 서울교통공사 역사심도(실측 층)가 있는 승강장은 그 층에, 없는 노선은 그보다 아래층에 차례로 둔다
  const under = plats.filter((x) => x.p.structure === 'underground')
  under.sort((a, b) => a.line.depth - b.line.depth || (b.p.layer ?? 0) - (a.p.layer ?? 0))
  const yOf = new Map<string, number>()
  const known = under.filter((x) => x.p.floor).map((x) => Math.max(2, x.p.floor!))
  for (const x of under) if (x.p.floor) yOf.set(x.p.line, -Math.max(2, x.p.floor) * LEVEL)
  let nextFloor = (known.length ? Math.max(...known) : 1) + 1
  for (const x of under) {
    if (x.p.floor) continue
    let f = nextFloor
    if (x.line.kind === 'express' || x.line.depth >= 9) f = Math.max(f, 5)
    yOf.set(x.p.line, -f * LEVEL)
    nextFloor = f + 1
  }
  let ye = 12
  for (const x of plats) {
    if (x.p.structure === 'ground') yOf.set(x.p.line, 0)
    if (x.p.structure === 'elevated') {
      yOf.set(x.p.line, ye)
      ye += LEVEL
    }
  }

  // ---- 1단계: 승강장 기본 배치 (실측 위치·방향) ----
  /**
   * 승강장 계단 배치. 계단은 두 개(+v 쪽, -v 쪽)이고 둘 다 같은 방향으로 놓는다(나란히·거울 대칭).
   * top: 계단의 위쪽(대합실 쪽) 끝이 승강장 축(u)의 어느 방향에 있는지
   */
  interface StairCfg {
    shift: number
    top: 1 | -1
    /** 계단별(+v 쪽, -v 쪽) 축 방향 오프셋 (상대식에서 양쪽 계단 위치가 엇갈린 경우) */
    off: [number, number]
    /** 계단별 실측 칸-문 번호 (방향 key -> '7-2') */
    near: [Record<string, string>, Record<string, string>]
    /** 낮을수록 선호 (실측 위치가 일반 배치보다 우선) */
    pref: number
  }
  interface Place {
    p: Platform
    line: Line
    center: P2
    u: P2
    v: P2
    py: number
    cy: number
    length: number
    type: 'island' | 'side'
    run: number
    kind: Stair['kind']
    sv: number
    width: number
    dirs: PlatformDir[]
    /** 실측 에스컬레이터 위치에서 나온 계단 배치 후보 */
    dataCfgs: StairCfg[]
    escAll: Record<string, string[]>
    /** 3단계에서 고른 배치 */
    cfg: StairCfg
  }
  const sameName = (a: string, b: string) => {
    const n = (x: string) => x.replace(/\(.*?\)/g, '').replace(/역$/, '').replace(/\s/g, '')
    const [x, y] = [n(a), n(b)]
    return x === y || (Math.min(x.length, y.length) >= 2 && (x.startsWith(y) || y.startsWith(x)))
  }
  const places: Place[] = plats.map(({ p, line }) => {
    const [mx, mz] = localMeters(station, p)
    const th = (p.bearing * Math.PI) / 180
    const u: P2 = [Math.sin(th), -Math.cos(th)]
    const py = yOf.get(p.line) ?? 0
    const cy = p.structure === 'underground' ? UNDER_Y : ABOVE_Y
    // 승강장 형식: 실측(서울교통공사)이 있으면 그대로, 없으면 고가는 상대식·나머지는 섬식으로 가정
    const type: 'island' | 'side' = p.form ?? (p.structure === 'elevated' ? 'side' : 'island')
    const dy = Math.abs(py - cy)
    // 실측상 승강장 에스컬레이터가 있으면 얕아도 에스컬레이터로 그린다
    const esc = dy > 10 || !!p.esc?.length
    const run = esc ? escalatorRun(dy) : dy * 1.5
    // 깊은데 짧은 승강장은 30° 에스컬레이터가 들어가도록 승강장을 늘린다
    const length = Math.max(Math.min(150, Math.max(28, line.cars * 20 * H)), esc ? run + 8 : 0)
    const sv = type === 'island' ? 2.6 : 6.9
    const dirs: PlatformDir[] = directionsAt(station.id, p.line).map((d) => {
      const n = getStation(d.next)
      const [nx, nz] = localMeters(station, n)
      const dot = (nx - mx) * u[0] + (nz - mz) * u[1]
      const travel: 1 | -1 = dot >= 0 ? 1 : -1
      const trackSide = (travel * (line.side === 'right' ? 1 : -1)) as 1 | -1
      return { dir: d, travel, trackSide, label: directionLabel(d) }
    })

    // 실측 에스컬레이터 위치(칸-문) -> 승강장 축 좌표. 열차는 승강장 가운데 서고 진행 방향 맨 앞 칸이 1번, 칸마다 문 4개
    const trainLen = trainSpec(line, length).length
    const cars = Math.max(1, line.cars)
    const labelAt = (uu: number, d: PlatformDir) => {
      const f = Math.min(0.9999, Math.max(0, (trainLen / 2 - d.travel * uu) / trainLen)) * cars
      const car = Math.floor(f) + 1
      return `${car}-${Math.min(4, Math.max(1, Math.floor((f - (car - 1)) * 4) + 1))}`
    }
    const pos: { u: number; side: 1 | -1 }[] = []
    for (const [toward, car, door] of p.esc ?? []) {
      const d = dirs.find((x) => sameName(toward, nameOnLine(getStation(x.dir.next), p.line)))
      if (!d) continue
      const f = Math.min(1, Math.max(0, (car - 1 + (door - 0.5) / 4) / cars))
      pos.push({ u: d.travel * (trainLen / 2 - f * trainLen), side: d.trackSide })
    }
    const servesSide = (d: PlatformDir, side: 1 | -1) => type === 'island' || d.trackSide === side
    const escAll: Record<string, string[]> = {}
    for (const d of dirs) {
      const ls = [...new Set(pos.filter((x) => servesSide(d, x.side)).map((x) => labelAt(x.u, d)))]
      ls.sort((a, b) => parseFloat(a.replace('-', '.')) - parseFloat(b.replace('-', '.')))
      if (ls.length) escAll[d.dir.key] = ls
    }
    // 계단 아래 끝(승강장 쪽)을 실측 위치에 맞추고, 위쪽 끝은 승강장 안에 들어가도록 가운데 쪽을 먼저 시도한다
    const maxC = Math.max(0, length / 2 - run / 2 - 3)
    const nearFor = (uu: number, side: 1 | -1) => Object.fromEntries(dirs.filter((d) => servesSide(d, side)).map((d) => [d.dir.key, labelAt(uu, d)]))
    const dataCfgs: StairCfg[] = []
    const sideP = type === 'island' ? pos : pos.filter((x) => x.side === 1)
    const sideN = type === 'island' ? pos : pos.filter((x) => x.side === -1)
    const pairs: [{ u: number } | null, { u: number } | null][] = []
    if (type === 'island') for (const a of pos) pairs.push([a, a])
    else if (sideP.length && sideN.length) for (const a of sideP) for (const b of sideN) pairs.push([a, b])
    else for (const a of [...sideP, ...sideN]) pairs.push(sideP.length ? [a, null] : [null, a])
    for (const [a, b] of pairs) {
      const ua = a?.u ?? b!.u
      const ub = b?.u ?? a!.u
      const mean = (ua + ub) / 2
      const inward: 1 | -1 = mean > 0 ? -1 : 1
      for (const top of [inward, -inward] as (1 | -1)[]) {
        const ca = ua + (top * run) / 2
        const cb = ub + (top * run) / 2
        if (Math.abs(ca) > maxC || Math.abs(cb) > maxC || Math.abs(ca - cb) > 60) continue
        const shift = (ca + cb) / 2
        dataCfgs.push({
          shift,
          top,
          off: [ca - shift, cb - shift],
          near: [a ? nearFor(ua, 1) : {}, b ? nearFor(ub, -1) : {}],
          pref: Math.abs(ca - cb) * 0.05 + Math.abs(shift) * 0.02 + (top === inward ? 0 : 0.5),
        })
      }
    }
    return {
      p,
      line,
      center: [mx * H, mz * H],
      u,
      v: [-u[1], u[0]],
      py,
      cy,
      length,
      type,
      run,
      kind: esc ? 'escalator' : 'stair',
      sv,
      width: type === 'island' ? 3.2 : 3,
      dirs,
      dataCfgs,
      escAll,
      cfg: { shift: 0, top: 1, off: [0, 0], near: [{}, {}], pref: 0 },
    }
  })

  // ---- 2단계: 겹치는 승강장을 옆으로 벌린다 ----
  // 같은 높이면 선로까지 겹치지 않게, 대합실 층만 같고 나란하면 계단 영역이 겹치지 않게
  const footprint = (q: Place, hw: number): ORect => ({ c: q.center, u: q.u, hl: q.length / 2 + 2, hw })
  for (let i = 0; i < places.length; i++)
    for (let j = 0; j < i; j++) {
      const A = places[j]
      const B = places[i]
      const parallel = Math.abs(A.u[0] * B.u[0] + A.u[1] * B.u[1]) > 0.85
      const hw = A.py === B.py ? 10.6 : A.cy === B.cy && parallel ? 6.2 : 0
      if (!hw) continue
      const dot = (B.center[0] - A.center[0]) * A.v[0] + (B.center[1] - A.center[1]) * A.v[1]
      const sg = dot >= 0 ? 1 : -1
      for (let k = 0; k < 40 && rectsOverlap(footprint(A, hw), footprint(B, hw)); k++) {
        B.center = [B.center[0] + A.v[0] * sg * 1.5, B.center[1] + A.v[1] * sg * 1.5]
      }
    }

  // ---- 3단계: 계단 배치 고르기 ----
  // 실측 에스컬레이터 위치가 있으면 그 배치를 우선하고, 없거나 다른 노선의 개구부·개찰구 줄과 부딪히면
  // 대합실 코어를 승강장 축 방향으로 옮긴 일반 배치(두 계단 나란히·거울 대칭) 중에서 고른다.
  // open: 대합실 바닥 개구부 + 진입 공간, gate: 개찰구 줄, body: 대합실 아래로 내려가는 계단 몸체
  type CoreRect = { r: ORect; kind: 'open' | 'gate' | 'body' }
  const openLen = (q: Place) =>
    Math.min(q.run, q.kind === 'escalator' ? ESC_LANDING + HEADROOM * ESC_SLOPE + 0.6 : HEADROOM * (q.run / Math.max(1, Math.abs(q.py - q.cy))) + 0.6)
  const stairC = (cfg: StairCfg, i: 0 | 1) => cfg.shift + cfg.off[i]
  const gateOf = (q: Place, cfg: StairCfg) => q.run / 2 + 9 + Math.max(Math.abs(cfg.off[0]), Math.abs(cfg.off[1]))
  /** 엘리베이터: 계단 위쪽 끝 너머에 두되, 승강장 밖으로 나가면 아래쪽 끝 너머에 둔다 */
  const elevOf = (q: Place, cfg: StairCfg): { u: number; v: number }[] => {
    const one = (c: number, v: number) => {
      const hi = c + cfg.top * (q.run / 2 + 5.5)
      const lo = c - cfg.top * (q.run / 2 + 5.5)
      return { u: Math.abs(hi) <= q.length / 2 - 2 ? hi : lo, v }
    }
    return q.type === 'island' ? [one(cfg.shift, 0)] : [one(stairC(cfg, 0), q.sv), one(stairC(cfg, 1), -q.sv)]
  }
  const coreRects = (q: Place, cfg: StairCfg): CoreRect[] => {
    const at2 = (du: number, dv: number): P2 => [q.center[0] + q.u[0] * du + q.v[0] * dv, q.center[1] + q.u[1] * du + q.v[1] * dv]
    const out: CoreRect[] = []
    const ol = openLen(q)
    for (const i of [0, 1] as const) {
      const sg = i === 0 ? 1 : -1
      const c = stairC(cfg, i)
      const topU = c + (cfg.top * q.run) / 2
      out.push({ r: segmentRect(at2(topU + cfg.top * 3, sg * q.sv), at2(topU - cfg.top * ol, sg * q.sv), q.width / 2 + 1.2), kind: 'open' })
      out.push({ r: segmentRect(at2(c - q.run / 2, sg * q.sv), at2(c + q.run / 2, sg * q.sv), q.width / 2 + 0.5), kind: 'body' })
    }
    const gate = gateOf(q, cfg)
    for (const sg of [1, -1]) out.push({ r: { c: at2(cfg.shift + sg * gate, 0), u: q.u, hl: 0.8, hw: (q.type === 'island' ? 22 : 24) / 2 }, kind: 'gate' })
    for (const e of elevOf(q, cfg)) out.push({ r: { c: at2(e.u, e.v), u: q.u, hl: 2.2, hw: 2.2 }, kind: 'open' })
    return out
  }
  const platformRect = (q: Place): ORect => ({ c: q.center, u: q.u, hl: q.length / 2, hw: q.type === 'island' ? 10.2 : 9.8 })
  // 같은 대합실 층에서 개구부끼리·개구부와 개찰구 줄이 겹치면 크게 감점 (개찰구 줄끼리는 합쳐져도 됨).
  // 계단 몸체가 중간 층의 다른 승강장을 지나가면 약하게 감점
  const placedCore: { q: Place; c: CoreRect }[] = []
  const maxShift = (q: Place) => Math.max(0, q.length / 2 - q.run / 2 - 3)
  // 옮길 여유가 적은(짧은) 승강장부터 자리를 잡는다
  for (const q of [...places].sort((a, b) => maxShift(a) - maxShift(b))) {
    const maxD = maxShift(q)
    const generic: StairCfg[] = [0, ...[0.2, 0.35, 0.5, 0.65, 0.8, 1].flatMap((f) => [f * maxD, -f * maxD])].map((shift, k) => ({
      shift,
      // 코어가 한쪽 끝으로 치우치면 계단 위쪽 끝이 가운데를 향하게 (승강장 밖으로 나가지 않게)
      top: shift > 0.5 ? -1 : 1,
      off: [0, 0],
      near: [{}, {}],
      // 실측 배치보다 뒤, 일반 배치끼리는 원래 순서(가운데부터)
      pref: (q.dataCfgs.length ? 5 : 0) + k * 0.001,
    }))
    let best = { cfg: generic[0], score: Infinity }
    for (const cfg of [...q.dataCfgs, ...generic]) {
      let score = cfg.pref
      for (const a of coreRects(q, cfg)) {
        if (a.kind === 'body') {
          const lo = Math.min(q.py, q.cy)
          const hi = Math.max(q.py, q.cy)
          for (const o of places) if (o !== q && o.py > lo + 1 && o.py < hi - 1 && rectsOverlap(a.r, platformRect(o))) score += 1
          continue
        }
        for (const o of placedCore) {
          if (o.q.cy !== q.cy || o.c.kind === 'body' || (a.kind === 'gate' && o.c.kind === 'gate')) continue
          if (rectsOverlap(a.r, o.c.r)) score += 10
        }
      }
      if (score < best.score) best = { cfg, score }
    }
    q.cfg = best.cfg
    for (const c of coreRects(q, q.cfg)) placedCore.push({ q, c })
  }

  // ---- 4단계: 승강장 + 대합실 모델 ----
  const models: PlatformModel[] = places.map((q) => {
    const { p, line, center, u, v, py, cy, length, type, run, kind, sv, width, cfg, dirs, escAll } = q
    const { shift, top } = cfg
    const at = (du: number, dv: number, yy: number): V3 => [center[0] + u[0] * du + v[0] * dv, yy, center[1] + u[1] * du + v[1] * dv]
    // 두 계단은 같은 방향으로 나란히(상대식은 양쪽 승강장에 거울 대칭으로) 놓는다. 위쪽 끝이 top 방향
    const mk = (i: 0 | 1): PStair => {
      const sign = i === 0 ? 1 : -1
      const c = stairC(cfg, i)
      const from = at(c + (top * run) / 2, sign * sv, cy)
      const to = at(c - (top * run) / 2, sign * sv, py)
      const d: P2 = [u[0] * top, u[1] * top]
      return {
        from,
        to,
        width,
        kind,
        side: sign * sv,
        entry: [from[0] + d[0] * 1.6, cy, from[2] + d[1] * 1.6],
        foot: [to[0] - d[0] * 2.5, py, to[2] - d[1] * 2.5],
        near: cfg.near[i],
      }
    }
    const stairs = [mk(0), mk(1)]
    const decks = type === 'island' ? [{ v0: -6, v1: 6 }] : [{ v0: 4.2, v1: 9.6 }, { v0: -9.6, v1: -4.2 }]
    const tracks = type === 'island' ? [-8.2, 8.2] : [2.2, -2.2]
    const gate = gateOf(q, cfg)
    const hl = Math.max(Math.min(length * 0.3, 36), gate + 7)
    const cw = type === 'island' ? 22 : 24
    const cc = xz(at(shift, 0, 0))
    const rect: ORect = { c: cc, u, hl, hw: cw / 2 }
    const uh = (hl - gate) / 2
    const concourse: Concourse = {
      line: p.line,
      center: [cc[0], cy, cc[1]],
      u,
      v,
      length: hl * 2,
      width: cw,
      gate,
      rect,
      paid: { c: cc, u, hl: gate, hw: cw / 2 },
      unpaid: [
        { c: rectPoint(rect, gate + uh, 0), u, hl: uh, hw: cw / 2 },
        { c: rectPoint(rect, -gate - uh, 0), u, hl: uh, hw: cw / 2 },
      ],
    }
    const elevAt: P2[] = elevOf(q, cfg).map((e) => xz(at(e.u, e.v, 0)))
    return {
      line,
      platform: p,
      y: py,
      center,
      u,
      v,
      length,
      type,
      decks,
      tracks,
      stairs,
      elevators: elevAt.map((a) => ({ at: a, y0: Math.min(py, cy), y1: Math.max(py, cy) })),
      concourse,
      dirs,
      levelName: levelName(py),
      depthM: p.depth,
      formMeasured: !!p.form,
      escAll,
    }
  })

  // ---- 층별 바닥 ----
  const floorMap = new Map<number, Floor>()
  const floorAt = (yy: number) => {
    let f = floorMap.get(yy)
    if (!f) {
      f = { y: yy, concourses: [], pieces: [], paid: [], unpaid: [], holes: [], blocks: [] }
      floorMap.set(yy, f)
    }
    return f
  }
  for (const m of models) {
    const c = m.concourse
    const f = floorAt(c.center[1])
    f.concourses.push(c)
    f.pieces.push(c.rect)
    f.paid.push(c.paid)
    f.unpaid.push(...c.unpaid)
    for (const s of m.stairs) if (Math.max(s.from[1], s.to[1]) === f.y) f.holes.push(stairOpening(s))
    for (const e of m.elevators) {
      const r: ORect = { c: e.at, u: m.u, hl: 1.4, hw: 1.4 }
      f.blocks.push(r)
      if (c.center[1] > m.y) f.holes.push(r)
    }
  }

  // 같은 층 대합실끼리: 유료 구역 옆면을 환승 통로로 잇는다 (가까운 순서로 모두 연결)
  for (const f of floorMap.values()) {
    const cs = f.concourses
    const linked = new Set([0])
    while (linked.size < cs.length) {
      let best: { i: number; j: number; d: number } | null = null
      for (const i of linked)
        for (let j = 0; j < cs.length; j++) {
          if (linked.has(j)) continue
          const d = dist2(xz(cs[i].center), xz(cs[j].center))
          if (!best || d < best.d) best = { i, j, d }
        }
      if (!best) break
      linked.add(best.j)
      const A = cs[best.i]
      const B = cs[best.j]
      if (rectsOverlap(A.paid, B.paid)) continue
      let pa = sidePortal(A, xz(B.center))
      const pb = sidePortal(B, pa)
      pa = sidePortal(A, pb)
      const corridor = segmentRect(pa, pb, 2.5, 2.5)
      f.pieces.push(corridor)
      f.paid.push(corridor)
    }
  }

  // 지하 대합실 <-> 지상 대합실: 유료 구역끼리 연결 계단
  const connectors: Connector[] = []
  const lower = floorMap.get(UNDER_Y)
  const upper = floorMap.get(ABOVE_Y)
  if (lower && upper) {
    let pair: { L: Concourse; U: Concourse; d: number } | null = null
    for (const L of lower.concourses)
      for (const U of upper.concourses) {
        const d = dist2(xz(L.center), xz(U.center))
        if (!pair || d < pair.d) pair = { L, U, d }
      }
    const { L, U } = pair!
    const rise = ABOVE_Y - UNDER_Y
    const run = escalatorRun(rise)
    const sgn = rectLocal(L.rect, U.center[0], U.center[2])[1] >= 0 ? 1 : -1
    const off = sgn * (L.rect.hw + 3.5)
    const w = 3.4
    type Plan = { l0: P2; s0: P2; s1: P2; l1: P2; route: P2[]; hole: ORect; cost: number; u0: number }
    let best: Plan | null = null
    // 아래 착지점은 유료 구역 범위 안, 에스컬레이터는 대합실 옆으로 뻗는다. 시작 위치·방향 후보 중 간섭이 적은 것
    for (const dirU of [1, -1])
      for (const f of [1, 0.5, 0, -0.5]) {
        const u0 = -dirU * (L.gate - 3) * f
        const at = (k: number) => rectPoint(L.rect, u0 + dirU * k, off)
        const l0 = at(0)
        const s0 = at(3)
        const s1 = at(3 + run)
        const l1 = at(6 + run)
        const pu = sidePortal(U, l1)
        const dir: P2 = [L.u[0] * dirU, L.u[1] * dirU]
        const hole = stairOpening({ from: v3(s0, UNDER_Y), to: v3(s1, ABOVE_Y), width: w, kind: 'escalator' })
        let route: P2[] = [l1, pu]
        if ((pu[0] - s1[0]) * dir[0] + (pu[1] - s1[1]) * dir[1] < 2) {
          // 윗층 대합실이 에스컬레이터 뒤쪽이면 개구부 옆으로 비켜서 돌아간다
          const n: P2 = [-dir[1], dir[0]]
          const side = (pu[0] - s1[0]) * n[0] + (pu[1] - s1[1]) * n[1] >= 0 ? 1 : -1
          const l2: P2 = [l1[0] + n[0] * side * 6, l1[1] + n[1] * side * 6]
          const back = Math.max(0, (l2[0] - pu[0]) * dir[0] + (l2[1] - pu[1]) * dir[1])
          const l3: P2 = [l2[0] - dir[0] * back, l2[1] - dir[1] * back]
          route = [l1, l2, l3, pu]
        }
        let cost = 0
        for (let i = 1; i < route.length; i++) {
          cost += dist2(route[i - 1], route[i])
          if (rectsOverlap(segmentRect(route[i - 1], route[i], 2.5), hole)) cost += 300
        }
        for (const h of upper.holes) if (rectsOverlap(h, hole) || route.some((q, i) => i > 0 && rectsOverlap(segmentRect(route[i - 1], q, 2.5), h))) cost += 200
        for (const h of lower.holes) if (rectsOverlap(h, segmentRect(l0, s0, 2.2))) cost += 200
        // 길 안내는 개찰구 줄 가운데를 지나고(출구를 안 고르면) 대합실 끝에서 출발하므로 그 자리를 막으면 안 된다
        for (const C of upper.concourses)
          for (const sg of [1, -1])
            for (const at of [C.gate, C.rect.hl - 1]) if (rectsOverlap(hole, { c: rectPoint(C.rect, sg * at, 0), u: C.u, hl: 3, hw: 3 })) cost += 250
        if (!best || cost < best.cost) best = { l0, s0, s1, l1, route, hole, cost, u0 }
      }
    const { l0, s0, s1, l1, route, hole, u0 } = best!
    const e0 = rectPoint(L.rect, u0, sgn * (L.rect.hw - 2))
    const stair: Stair = { from: v3(s0, UNDER_Y), to: v3(s1, ABOVE_Y), width: w, kind: 'escalator' }
    const lowPieces = [segmentRect(e0, l0, 2.2, 2.2), segmentRect(l0, s0, 2.2, 0.5)]
    const upPieces = [segmentRect(s1, l1, 2.2, 1), ...route.slice(1).map((q, i) => segmentRect(route[i], q, 2.5, 2.5))]
    lower.pieces.push(...lowPieces)
    lower.paid.push(...lowPieces)
    upper.pieces.push(...upPieces)
    upper.paid.push(...upPieces)
    // 위층 바닥은 에스컬레이터 윗부분(머리 높이가 닿는 구간)만 뚫는다. 그 아래로는 통로가 지나갈 수 있다
    upper.holes.push(hole)
    connectors.push({ stair, lowerY: UNDER_Y, upperY: ABOVE_Y, lowerLanding: l0, upperLanding: l1 })
  }

  // ---- 출구: 가장 가까운 대합실의 무료 구역으로 통로 연결 ----
  let reach = 40
  for (const m of models) reach = Math.max(reach, Math.hypot(m.center[0], m.center[1]) + m.length / 2)
  const maxR = Math.min(reach + 50, 260)
  const allConcourses = models.map((m) => m.concourse)
  const exits: ExitModel[] = station.exits.map((e) => {
    const [ex, ez] = localMeters(station, e)
    let g: P2 = [ex * H, ez * H]
    const r = Math.hypot(g[0], g[1])
    if (r > maxR) g = [(g[0] * maxR) / r, (g[1] * maxR) / r]
    // 무료 구역까지 통로 경로 후보: 직선, 또는 대합실 모서리 바깥을 돌아가는 경로.
    // 다른 노선 유료 구역·계단 개구부를 가로지르면 큰 비용
    const shrink = (r: ORect, dl: number, dw: number): ORect => ({ ...r, hl: Math.max(0.1, r.hl - dl), hw: Math.max(0.1, r.hw - dw) })
    const crossCost = (yc: number, own: Concourse, a: P2, b: P2) => {
      const seg = segmentRect(a, b, 2)
      let n = 0
      for (const o of allConcourses) {
        if (o.center[1] !== yc) continue
        if (rectsOverlap(seg, o === own ? shrink(o.paid, 2.5, 0.5) : shrink(o.paid, 0.5, 0.5))) n++
      }
      for (const h of floorMap.get(yc)?.holes ?? []) if (rectsOverlap(seg, h)) n++
      // 엘리베이터 자리는 사실상 지나갈 수 없다 (출구 계단이 그 위에 내려앉지 않게)
      for (const b of floorMap.get(yc)?.blocks ?? []) if (rectsOverlap(seg, b)) n += 5
      return n * 80
    }
    /** 출구 계단 아래 끝 (아래 배치 규칙과 같게) */
    const stairFoot = (g0: P2, first: P2, yc: number): P2 | null => {
      const run = Math.abs(yc) * 1.5
      const dx = first[0] - g0[0]
      const dz = first[1] - g0[1]
      const dd = Math.hypot(dx, dz)
      if (dd < 0.1) return null
      const d: P2 = [dx / dd, dz / dd]
      const gg: P2 = dd < run + 4 ? [first[0] - d[0] * (run + 4), first[1] - d[1] * (run + 4)] : g0
      return [gg[0] + d[0] * run, gg[1] + d[1] * run]
    }
    let best: { c: Concourse; route: P2[]; cost: number } | null = null
    for (const c of allConcourses) {
      const yc = c.center[1]
      for (const zone of c.unpaid) {
        let p = nearestInRect(zone, g)
        if (inRect(zone, g[0], g[1])) {
          // 출구가 대합실 바로 위면 바깥 끝면으로 뺀다
          const [a] = rectLocal(c.rect, g[0], g[1])
          p = rectPoint(c.rect, Math.sign(a || 1) * c.rect.hl, 0)
        }
        const routes: P2[][] = [[g, p]]
        for (const sa of [1, -1])
          for (const sb of [1, -1]) {
            const k = rectPoint(c.rect, sa * (c.rect.hl + 4), sb * (c.rect.hw + 4))
            routes.push([g, k, nearestInRect(zone, k)])
          }
        for (const route of routes) {
          let cost = Math.abs(yc) * 0.4
          for (let i = 1; i < route.length; i++) cost += dist2(route[i - 1], route[i]) + crossCost(yc, c, route[i - 1], route[i])
          // 출구가 가까우면 계단을 뒤로 물려 아래 끝이 통로 첫 지점 바로 앞에 놓이므로 그 자리도 따진다
          const foot = stairFoot(g, route[1], yc)
          if (foot) cost += crossCost(yc, c, foot, route[1])
          if (!best || cost < best.cost) best = { c, route, cost }
        }
      }
    }
    const { c, route } = best!
    const yc = c.center[1]
    const run = Math.abs(yc) * 1.5
    const first = route[1]
    let dx = first[0] - g[0]
    let dz = first[1] - g[1]
    let dd = Math.hypot(dx, dz)
    if (dd < 0.1) {
      dx = c.u[0]
      dz = c.u[1]
      dd = 1
    }
    const d: P2 = [dx / dd, dz / dd]
    if (dd < run + 4) g = [first[0] - d[0] * (run + 4), first[1] - d[1] * (run + 4)]
    const bottom: P2 = [g[0] + d[0] * run, g[1] + d[1] * run]
    const f = floorAt(yc)
    const pts = [bottom, ...route.slice(1)]
    for (let i = 1; i < pts.length; i++) {
      const corridor = segmentRect(pts[i - 1], pts[i], 2, i === pts.length - 1 ? 2.5 : 2)
      f.pieces.push(corridor)
      f.unpaid.push(corridor)
    }
    return {
      exit: e,
      ground: v3(g, 0),
      stair: { from: v3(g, 0), to: v3(bottom, yc), width: 3, kind: 'stair' },
      facing: d,
      concourse: c,
      floorY: yc,
      bottom,
    }
  })

  // ---- 층 라벨 ----
  const levelMap = new Map<number, string>()
  levelMap.set(0, '지상')
  for (const f of floorMap.values()) levelMap.set(f.y, `${levelName(f.y)} 대합실`)
  for (const m of models) {
    const prev = levelMap.get(m.y)
    if (m.y === 0) levelMap.set(0, `지상 ${m.line.name}`)
    else if (prev && !prev.includes('대합실') && prev !== '지상') levelMap.set(m.y, `${prev} · ${m.line.name}`)
    else levelMap.set(m.y, `${m.levelName} ${m.line.name}`)
  }
  const levels = [...levelMap].map(([yy, label]) => ({ y: yy, label })).sort((a, b) => b.y - a.y)

  let radius = 40
  for (const m of models) radius = Math.max(radius, Math.hypot(m.center[0], m.center[1]) + m.length / 2 + 10)
  for (const e of exits) radius = Math.max(radius, Math.hypot(e.ground[0], e.ground[2]) + 8)
  const ys = models.map((m) => m.y).concat([0, ...[...floorMap.keys()]])
  return {
    station,
    platforms: models,
    exits,
    connectors,
    floors: [...floorMap.values()],
    levels,
    radius,
    minY: Math.min(...ys),
    maxY: Math.max(...ys),
  }
}

/** 유료 구역 옆면(개찰구 줄이 아닌 긴 변)에서 target 쪽 지점 */
function sidePortal(c: Concourse, target: P2): P2 {
  const [a, b] = rectLocal(c.paid, target[0], target[1])
  const aa = Math.max(-c.gate + 3, Math.min(c.gate - 3, a))
  return rectPoint(c.paid, aa, (b >= 0 ? 1 : -1) * c.paid.hw)
}

// ======================= 길 찾기 =======================

const grids = new WeakMap<Floor, { paid?: NavGrid | null; unpaid?: NavGrid | null }>()

function gridOf(f: Floor, kind: 'paid' | 'unpaid'): NavGrid | null {
  let g = grids.get(f)
  if (!g) {
    g = {}
    grids.set(f, g)
  }
  if (g[kind] === undefined) {
    const pieces = kind === 'paid' ? f.paid : f.unpaid
    const obstacles = [...f.blocks.map((r) => ({ r, pad: 0.4 })), ...f.holes.map((r) => ({ r, pad: 0.35 }))]
    g[kind] = NavGrid.build(pieces, obstacles, 0.8)
  }
  return g[kind]!
}

function floorOf(layout: StationLayout, y: number): Floor | undefined {
  return layout.floors.find((f) => f.y === y)
}

function polyLen(pts: P2[]) {
  let s = 0
  for (let i = 1; i < pts.length; i++) s += dist2(pts[i - 1], pts[i])
  return s
}

/** 한 층 안에서의 경로. 바닥이 이어져 있지 않으면 null (loose면 직선으로 대체) */
function walkOnFloor(layout: StationLayout, y: number, kind: 'paid' | 'unpaid', a: P2, b: P2, loose = false): P2[] | null {
  const f = floorOf(layout, y)
  const g = f ? gridOf(f, kind) : null
  const p = g ? g.path(a, b) : null
  return p ?? (loose ? [a, b] : null)
}

interface PaidRoute {
  points: V3[]
  length: number
  connector: Connector | null
}

/** 유료 구역 안 경로. 층이 다르면 연결 계단을 거친다. 이어져 있지 않으면 null */
function routePaid(layout: StationLayout, ay: number, a: P2, by: number, b: P2, loose = false): PaidRoute | null {
  if (ay === by) {
    const p = walkOnFloor(layout, ay, 'paid', a, b, loose)
    return p ? { points: p.map((q) => v3(q, ay)), length: polyLen(p), connector: null } : null
  }
  const c = layout.connectors.find((k) => (k.lowerY === ay && k.upperY === by) || (k.lowerY === by && k.upperY === ay))
  if (!c) return loose ? { points: [v3(a, ay), v3(b, by)], length: dist2(a, b), connector: null } : null
  const up = c.lowerY === ay
  const [la, lb] = up ? [c.lowerLanding, c.upperLanding] : [c.upperLanding, c.lowerLanding]
  const sp = up ? stairPts(c.stair) : rev(stairPts(c.stair))
  const [sa, sb] = [sp[0], sp[sp.length - 1]]
  const p1 = walkOnFloor(layout, ay, 'paid', a, la, loose)
  const p2 = walkOnFloor(layout, by, 'paid', lb, b, loose)
  if (!p1 || !p2) return null
  const points = [...p1.map((q) => v3(q, ay)), ...sp, ...p2.map((q) => v3(q, by))]
  return { points, length: polyLen(p1) + polyLen(p2) + dist2(xz(sa), xz(sb)), connector: c }
}

export type StepIcon = 'exit' | 'down' | 'up' | 'gate' | 'walk' | 'board' | 'transfer' | 'elevator'

export interface Step {
  icon: StepIcon
  text: string
  /** 이 단계에서 걷는 구간 (3D에서 단계별로 강조) */
  points: V3[]
}

/** 경로가 지나는 구조물 (나머지는 흐리게 그린다) */
export interface Involved {
  lines: string[]
  /** 지나가는 대합실(노선 id) */
  concourses: string[]
  exits: string[]
  floors: number[]
  connector: boolean
}

export interface WalkPath {
  points: V3[]
  steps: Step[]
  meters: number
  minutes: number
  color: string
  involved: Involved
  /** 거리·시간이 실측 데이터(서울교통공사 환승거리)인지 */
  measured?: boolean
}

function walkMeters(points: V3[]): { horiz: number; vert: number } {
  let horiz = 0
  let vert = 0
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]
    const b = points[i]
    horiz += Math.hypot(a[0] - b[0], a[2] - b[2]) / H
    vert += Math.abs(a[1] - b[1]) * 0.85 // 과장된 층고를 실제 높이로 환산
  }
  return { horiz, vert }
}

function dedupe(points: V3[]): V3[] {
  const out: V3[] = []
  for (const p of points) {
    const q = out[out.length - 1]
    if (!q || Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) > 0.05) out.push(p)
  }
  return out
}

function finish(steps: Step[], color: string, involved: Involved, extraMin = 0): WalkPath {
  const clean = dedupe(steps.flatMap((s) => s.points))
  const { horiz, vert } = walkMeters(clean)
  // 평지 70m/분, 계단·에스컬레이터 수직 1m당 약 4초
  const minutes = horiz / 70 + (vert * 4) / 60 + extraMin
  return {
    points: clean,
    steps: steps.map((s) => ({ ...s, points: dedupe(s.points) })),
    meters: Math.round(horiz + vert * 1.6),
    minutes: Math.max(1, Math.round(minutes)),
    color,
    involved,
  }
}

function vertWord(fromY: number, toY: number) {
  return toY < fromY ? '내려가' : '올라가'
}

function stairWord(s: Stair) {
  return s.kind === 'escalator' ? '에스컬레이터·계단' : '계단'
}

/**
 * 실측 위치에 놓인 계단이면 '7-2 부근 ' 꼴 (뒤에 공백 포함), 아니면 ''.
 * dirKey가 없으면(내릴 열차 방향을 모를 때) 섬식은 방향별로 함께 적는다
 */
function nearText(m: PlatformModel, s: PStair, dirKey?: string): string {
  if (dirKey) return s.near[dirKey] ? `${s.near[dirKey]} 부근 ` : ''
  const e = Object.entries(s.near)
  if (!e.length) return ''
  if (e.length === 1) return `${e[0][1]} 부근 `
  return `${e.map(([k, l]) => `${m.dirs.find((d) => d.dir.key === k)?.label ?? ''} ${l}`).join(' / ')} 부근 `
}

/** 같은 방향의 다른 실측 에스컬레이터 위치 안내 (2곳 이상일 때) */
function otherEscText(m: PlatformModel, dirKey: string): string {
  const all = m.escAll[dirKey]
  return all && all.length > 1 ? ` (이 방향 에스컬레이터: ${all.join(', ')})` : ''
}

function boardPoint(m: PlatformModel, d: PlatformDir, s: PStair): V3 {
  const [fu] = rectLocal({ c: m.center, u: m.u, hl: 0, hw: 0 }, s.foot[0], s.foot[2])
  const dv = m.type === 'island' ? d.trackSide * 4.8 : d.trackSide * 4.9
  return [m.center[0] + m.u[0] * fu + m.v[0] * dv, m.y, m.center[1] + m.u[1] * fu + m.v[1] * dv]
}

/** 승강장에서 탈 수 있는 계단 (상대식은 해당 방향 승강장의 계단만) */
function stairsFor(m: PlatformModel, d?: PlatformDir): PStair[] {
  if (!d || m.type === 'island') return m.stairs
  return m.stairs.filter((s) => Math.sign(s.side) === d.trackSide)
}

interface Entry {
  /** 출구 계단 아래 ~ 개찰구 바깥 */
  unpaid: V3[]
  /** 개찰구 안쪽 ~ 승강장 계단 진입점 */
  paid: V3[]
  length: number
  stair: PStair
  connector: Connector | null
  viaOtherConcourse: boolean
}

/** 출구(없으면 대합실 끝) -> 개찰구 -> 유료 구역 -> 승강장 계단 진입점. 가장 짧은 조합 */
function fromExitToStair(layout: StationLayout, ex: ExitModel | null, m: PlatformModel, stairs: PStair[]): Entry | null {
  return fromExitToStairTry(layout, ex, m, stairs, false) ?? fromExitToStairTry(layout, ex, m, stairs, true)
}

function fromExitToStairTry(layout: StationLayout, ex: ExitModel | null, m: PlatformModel, stairs: PStair[], loose: boolean): Entry | null {
  const sc = ex ? ex.concourse : m.concourse
  const sy = sc.center[1]
  let best: Entry | null = null
  for (const side of [1, -1]) {
    const go = rectPoint(sc.rect, side * (sc.gate + 1.4), 0)
    const gi = rectPoint(sc.rect, side * (sc.gate - 1.4), 0)
    const start = ex ? ex.bottom : rectPoint(sc.rect, side * (sc.rect.hl - 1), 0)
    // 출구 통로가 닿은 쪽 무료 구역에서만 개찰구로 갈 수 있다
    const p1 = walkOnFloor(layout, sy, 'unpaid', start, go, loose)
    if (!p1) continue
    for (const s of stairs) {
      const r = routePaid(layout, sy, gi, m.concourse.center[1], xz(s.entry), loose)
      if (!r) continue
      const len = polyLen(p1) + 2.8 + r.length
      if (best && len >= best.length) continue
      best = {
        unpaid: p1.map((q) => v3(q, sy)),
        paid: r.points,
        length: len,
        stair: s,
        connector: r.connector,
        viaOtherConcourse: sc !== m.concourse,
      }
    }
  }
  return best
}

const last = <T,>(a: T[]) => a[a.length - 1]

/** 계단을 from -> to 로 지나는 점들 (에스컬레이터는 양 끝 평탄부 포함) */
function stairPts(s: Stair): V3[] {
  if (s.kind !== 'escalator') return [s.from, s.to]
  const dx = s.to[0] - s.from[0]
  const dz = s.to[2] - s.from[2]
  const l = Math.hypot(dx, dz) || 1
  const ux = (dx / l) * ESC_LANDING
  const uz = (dz / l) * ESC_LANDING
  return [s.from, [s.from[0] + ux, s.from[1], s.from[2] + uz], [s.to[0] - ux, s.to[1], s.to[2] - uz], s.to]
}
const rev = (a: V3[]) => [...a].reverse()

/** 출구(또는 대합실)에서 특정 방향 승강장까지 */
export function boardingPath(layout: StationLayout, exitRef: string | null, dirKey: string): WalkPath | null {
  const m = layout.platforms.find((p) => p.dirs.some((d) => d.dir.key === dirKey))
  if (!m) return null
  const d = m.dirs.find((x) => x.dir.key === dirKey)!
  const ex = exitRef ? (layout.exits.find((e) => e.exit.ref === exitRef) ?? null) : null
  const r = fromExitToStair(layout, ex, m, stairsFor(m, d))
  if (!r) return null
  const s = r.stair
  const cy = m.concourse.center[1]
  const steps: Step[] = []
  if (ex) {
    steps.push({
      icon: 'exit',
      text: `${ex.exit.ref}번 출구로 들어가 계단으로 ${levelName(ex.floorY)} 대합실까지 ${vertWord(0, ex.floorY)}기${ex.exit.elevator ? ' (휠체어 접근 가능 출구)' : ''}`,
      points: [ex.stair.from, ex.stair.to, ...r.unpaid],
    })
    steps.push({ icon: 'gate', text: '개찰구 통과', points: [last(r.unpaid), r.paid[0]] })
  } else {
    steps.push({ icon: 'gate', text: '개찰구 통과', points: [...r.unpaid, r.paid[0]] })
  }
  steps.push({
    icon: r.connector ? 'up' : r.viaOtherConcourse ? 'transfer' : 'walk',
    text: r.connector
      ? `연결 에스컬레이터로 ${levelName(cy)} 대합실로 이동 후 '${m.line.name} 타는 곳' 쪽으로`
      : `'${m.line.name} ${d.label}' 표지를 따라 ${r.viaOtherConcourse ? '통로로 ' : ''}계단 입구까지 이동`,
    points: [...r.paid, s.entry],
  })
  steps.push({
    icon: m.y < cy ? 'down' : 'up',
    text:
      (m.type === 'side'
        ? `상대식 승강장이라 방향마다 계단이 따로 있어요. '${d.label}' 표시 ${stairWord(s)}으로 ${m.levelName} 승강장까지 ${vertWord(cy, m.y)}기`
        : `${stairWord(s)}으로 ${m.levelName} 승강장${m.formMeasured ? '(섬식, 양방향 공용)' : ''}까지 ${vertWord(cy, m.y)}기`) + otherEscText(m, d.dir.key),
    points: [s.entry, ...stairPts(s), s.foot],
  })
  const near = s.near[d.dir.key]
  steps.push({
    icon: 'board',
    text: `${d.label} 열차 탑승 (${d.trackSide === 1 ? '오른쪽' : '왼쪽'} 선로)${near ? ` · ${s.kind === 'escalator' ? '에스컬레이터' : '계단'}에서 내리면 ${near} 부근` : ''}`,
    points: [s.foot, boardPoint(m, d, s)],
  })
  const floors = [...new Set([ex?.floorY ?? cy, cy, ...(r.connector ? [r.connector.lowerY, r.connector.upperY] : [])])]
  return finish(steps, m.line.color, { lines: [m.line.id], concourses: [...new Set([ex?.concourse.line ?? m.line.id, m.line.id])], exits: ex ? [ex.exit.ref] : [], floors, connector: !!r.connector }, 0.3)
}

/** 승강장 A(노선) -> 승강장 B(방향) 환승 */
export function transferPath(layout: StationLayout, fromLine: string, toDirKey: string): WalkPath | null {
  const a = layout.platforms.find((p) => p.line.id === fromLine)
  const b = layout.platforms.find((p) => p.dirs.some((d) => d.dir.key === toDirKey))
  if (!a || !b || a === b) return null
  const d = b.dirs.find((x) => x.dir.key === toDirKey)!
  let best = null as { r: PaidRoute; sa: PStair; sb: PStair } | null
  for (const loose of [false, true]) {
    for (const sa of a.stairs)
      for (const sb of stairsFor(b, d)) {
        const r = routePaid(layout, a.concourse.center[1], xz(sa.entry), b.concourse.center[1], xz(sb.entry), loose)
        if (r && (!best || r.length < best.r.length)) best = { r, sa, sb }
      }
    if (best) break
  }
  if (!best) return null
  const { r, sa, sb } = best
  const ac = a.concourse.center[1]
  const bc = b.concourse.center[1]
  const real = measuredTransfer(layout.station.id, a.line.id, b.line.id)
  const { horiz } = walkMeters(r.points)
  const corridorM = real ? `실측 환승거리 ${real.meters}m` : `약 ${Math.max(10, Math.round(horiz / 10) * 10)}m`
  const steps: Step[] = [
    {
      icon: ac > a.y ? 'up' : 'down',
      text: `${a.line.name} 승강장에서 ${nearText(a, sa)}${stairWord(sa)}으로 ${levelName(ac)} 대합실까지 ${vertWord(a.y, ac)}기`,
      points: [sa.foot, ...rev(stairPts(sa)), sa.entry],
    },
    {
      icon: 'transfer',
      text: r.connector
        ? `'${b.line.name} 갈아타는 곳' 표지를 따라 연결 에스컬레이터로 ${levelName(bc)}까지 이동`
        : `'${b.line.name} 갈아타는 곳' 표지를 따라 환승 통로 이동 (${corridorM})`,
      points: [sa.entry, ...r.points, sb.entry],
    },
    {
      icon: b.y < bc ? 'down' : 'up',
      text: `${stairWord(sb)}으로 ${b.levelName} ${b.line.name} 승강장까지 ${vertWord(bc, b.y)}기${otherEscText(b, d.dir.key)}`,
      points: [sb.entry, ...stairPts(sb), sb.foot],
    },
    {
      icon: 'board',
      text: `${d.label} 열차 탑승 (${d.trackSide === 1 ? '오른쪽' : '왼쪽'} 선로)${sb.near[d.dir.key] ? ` · ${sb.kind === 'escalator' ? '에스컬레이터' : '계단'}에서 내리면 ${sb.near[d.dir.key]} 부근` : ''}`,
      points: [sb.foot, boardPoint(b, d, sb)],
    },
  ]
  const floors = [...new Set([ac, bc, ...(r.connector ? [r.connector.lowerY, r.connector.upperY] : [])])]
  const path = finish(steps, b.line.color, { lines: [a.line.id, b.line.id], concourses: [a.line.id, b.line.id], exits: [], floors, connector: !!r.connector })
  // 3D 경로 모양은 모식도지만, 거리·시간은 실측값이 있으면 그것을 쓴다
  if (real) return { ...path, meters: real.meters, minutes: Math.max(1, Math.round(real.seconds / 60)), measured: true }
  return path
}

/** 하차 후 출구로 나가기 */
export function exitPath(layout: StationLayout, fromLine: string, exitRef: string): WalkPath | null {
  const m = layout.platforms.find((p) => p.line.id === fromLine)
  const ex = layout.exits.find((e) => e.exit.ref === exitRef)
  if (!m || !ex) return null
  const r = fromExitToStair(layout, ex, m, m.stairs)
  if (!r) return null
  const s = r.stair
  const cy = m.concourse.center[1]
  const paid = [...r.paid].reverse()
  const unpaid = [...r.unpaid].reverse()
  const steps: Step[] = [
    {
      icon: cy > m.y ? 'up' : 'down',
      text: `하차 후 ${nearText(m, s)}${stairWord(s)}으로 ${levelName(cy)} 대합실까지 ${vertWord(m.y, cy)}기`,
      points: [s.foot, ...rev(stairPts(s)), s.entry],
    },
    {
      icon: r.connector ? 'down' : 'walk',
      text: r.connector ? `연결 에스컬레이터로 ${levelName(ex.floorY)} 대합실로 이동 후 '나가는 곳' 쪽으로` : `'${ex.exit.ref}번 출구' 표지를 따라 개찰구까지 이동`,
      points: [s.entry, ...paid],
    },
    { icon: 'gate', text: '개찰구로 나가기', points: [last(paid), unpaid[0]] },
    { icon: 'exit', text: `${ex.exit.ref}번 출구 계단으로 지상까지 ${vertWord(ex.floorY, 0)}기`, points: [...unpaid, ex.stair.to, ex.stair.from] },
  ]
  const floors = [...new Set([ex.floorY, cy, ...(r.connector ? [r.connector.lowerY, r.connector.upperY] : [])])]
  return finish(steps, m.line.color, { lines: [m.line.id], concourses: [...new Set([ex.concourse.line, m.line.id])], exits: [ex.exit.ref], floors, connector: !!r.connector }, 0.3)
}

/** 노선 간 환승 보행 시간 추정(분) - 길찾기 그래프용 빠른 계산 */
export function transferMinutes(stationId: string, fromLine: string, toLine: string): number {
  const real = measuredTransfer(stationId, fromLine, toLine)
  if (real) return Math.max(1, real.seconds / 60)
  const layout = getLayout(stationId)
  const a = layout.platforms.find((p) => p.line.id === fromLine)
  const b = layout.platforms.find((p) => p.line.id === toLine)
  if (!a || !b) return 3
  const ac = a.concourse.center[1]
  const bc = b.concourse.center[1]
  const horiz = dist2(a.center, b.center) / H + 60
  const vert = (Math.abs(a.y - ac) + Math.abs(ac - bc) + Math.abs(bc - b.y)) * 0.85
  return Math.min(15, Math.max(2, Math.round(horiz / 70 + (vert * 4) / 60)))
}

/** 실제 환승 경로 기준 보행 시간(분) - 표시용 */
export function exactTransferMinutes(stationId: string, fromLine: string, toDirKey: string): number | null {
  const p = transferPath(getLayout(stationId), fromLine, toDirKey)
  return p ? p.minutes : null
}
