import raw from './network.json'

export type Structure = 'underground' | 'ground' | 'elevated'
export type LineKind = 'metro' | 'commuter' | 'light' | 'express' | 'highspeed'

export interface Platform {
  line: string
  /** 노선별로 역명이 다를 때 (예: 7호선 '이수') */
  localName?: string
  lat: number
  lng: number
  /** 선로 방위각 (북=0, 시계방향) */
  bearing: number
  structure: Structure
  /** OSM layer 값 (작을수록 깊음) */
  layer?: number
  code?: string
  /** 서울교통공사 역사심도: 승강장 형식 */
  form?: 'island' | 'side'
  /** 서울교통공사 역사심도: 지하 층 (B2 -> 2) */
  floor?: number
  /** 서울교통공사 역사심도: 승강장 깊이(m, 고가는 음수 = 높이) */
  depth?: number
  /** 서울교통공사 에스컬레이터 설치현황: 승강장 에스컬레이터 [방면 역명, 칸, 문] (칸은 진행 방향 맨 앞이 1) */
  esc?: [string, number, number][]
}

export interface Exit {
  ref: string
  lat: number
  lng: number
  /** OSM wheelchair=yes 출입구 (엘리베이터/경사로) */
  elevator?: boolean
}

export interface Station {
  id: string
  name: string
  sub?: string
  /** 같은 이름의 다른 역을 구분하는 노선명 */
  qualifier?: string
  en?: string
  lat: number
  lng: number
  platforms: Platform[]
  exits: Exit[]
}

export interface Line {
  id: string
  name: string
  short: string
  color: string
  kind: LineKind
  /** [출퇴근, 평시] 배차 간격(분) */
  headway: [number, number]
  speed: number
  dwell: number
  side: 'left' | 'right'
  depth: number
  cars: number
  loop?: boolean
  paths: string[][]
  oneWayPaths?: string[][]
  /** 운행 계통 보정 (지선·말단 구간 배차, 셔틀 구간, 주요 종착역) */
  segments?: LineSegment[]
}

export interface LineSegment {
  /** 구간에 속한 역 id (이 역들끼리 잇는 선로가 대상) */
  stations: string[]
  /** 이 구간 배차 [출퇴근, 평시](분) */
  headway?: [number, number]
  /** 하루 몇 회뿐인 구간의 안내 문구 */
  rare?: string
  /** 이 구간 열차가 오가는 반대쪽 끝 역 (그 너머로는 직통하지 않음) */
  runsTo?: string
  /** 노선 끝이 이 구간 안에 있을 때 구간 밖에서 보여 줄 주요 종착역 */
  main?: string
  speed?: number
}

interface NetworkData {
  generatedAt: string
  attribution: string
  lines: Line[]
  stations: Station[]
  walkLinks: [string, string, number][]
  /** 실측 환승거리 [역, 출발노선, 도착노선, 거리(m), 소요(초)] (서울교통공사) */
  transfers: [string, string, string, number, number][]
}

export const network = raw as unknown as NetworkData
export const lines = network.lines
export const stations = network.stations
export const lineById = new Map(lines.map((l) => [l.id, l]))
export const stationById = new Map(stations.map((s) => [s.id, s]))
export const lineOrder = new Map(lines.map((l, i) => [l.id, i]))

const measured = new Map(network.transfers.map(([s, a, b, m, sec]) => [`${s}|${a}|${b}`, { meters: m, seconds: sec }]))

/** 서울교통공사 실측 환승거리·소요시간 (없으면 null) */
export function measuredTransfer(stationId: string, fromLine: string, toLine: string): { meters: number; seconds: number } | null {
  return measured.get(`${stationId}|${fromLine}|${toLine}`) ?? null
}

export function getStation(id: string): Station {
  const s = stationById.get(id)
  if (!s) throw new Error(`unknown station ${id}`)
  return s
}

export function getLine(id: string): Line {
  const l = lineById.get(id)
  if (!l) throw new Error(`unknown line ${id}`)
  return l
}

/** 노선 기준 역 표시명 (예: 7호선의 총신대입구 -> 이수) */
export function nameOnLine(station: Station, lineId?: string): string {
  if (lineId) {
    const p = station.platforms.find((x) => x.line === lineId)
    if (p?.localName) return p.localName
  }
  return station.name
}

export function isTransfer(s: Station): boolean {
  return s.platforms.length > 1
}
