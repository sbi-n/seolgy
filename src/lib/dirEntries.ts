// 도착 정보 목록의 한 줄: 방향 하나, 또는 갈림목을 앞둔 방향이면 행선지(갈래)마다 한 줄
import { getStation, nameOnLine } from '../data/network'
import { matchRealtime, type RealtimeItem } from './realtime'
import { branchGroups, directionLabel, findOnLine, terminalLabel, type Direction } from './topology'

export interface DirEntry {
  key: string
  dir: Direction
  /** '인천행' (갈래 줄) 또는 '시청 방면' */
  title: string
  sub: string
  /** 이 줄의 실시간 열차 (실시간 정보를 못 받았으면 null) */
  realtime: RealtimeItem[] | null
  /** 같은 방향에 실시간 열차가 하나라도 있는지 (이 갈래만 목록에 없는 경우를 구분) */
  dirHasRealtime: boolean
  /** 배차 계산용: 이 역부터 이 줄의 열차가 지나는 역들 */
  path: string[]
  /** 갈래 줄인지 */
  branch: boolean
}

/** 방향 하나를 도착 정보 줄들로. 신도림 1호선 구로 방면이면 인천행·신창행·서동탄행·광명행 (+ 실시간에 구로행처럼 갈라지기 전에 끝나는 열차가 있으면 그 줄) */
export function directionEntries(dir: Direction, items: RealtimeItem[] | null): DirEntry[] {
  const matched = items ? matchRealtime(items, dir) : null
  const dirHasRealtime = !!matched?.length
  const groups = branchGroups(dir)
  const base = directionLabel(dir)
  if (!groups) return [{ key: dir.key, dir, title: base, sub: terminalLabel(dir), realtime: matched, dirHasRealtime, path: [dir.station, dir.next], branch: false }]
  const name = (id: string) => nameOnLine(getStation(id), dir.line)
  const used = new Set<RealtimeItem>()
  const entries: DirEntry[] = groups.map((g) => {
    const rt = matched
      ? matched.filter((it) => {
          const id = findOnLine(dir.line, it.terminalName)
          return !!id && g.own.has(id)
        })
      : null
    rt?.forEach((x) => used.add(x))
    return { key: `${dir.key}|${g.end}`, dir, title: `${name(g.end)}행`, sub: base, realtime: rt, dirHasRealtime, path: g.path, branch: true }
  })
  // 갈라지기 전에 끝나는 열차(구로행 등)는 행선지별로 따로
  const rest = new Map<string, RealtimeItem[]>()
  for (const it of matched ?? []) {
    if (used.has(it)) continue
    const k = it.terminalName.replace(/행$/, '')
    rest.set(k, [...(rest.get(k) ?? []), it])
  }
  for (const [t, list] of rest)
    entries.push({ key: `${dir.key}|~${t}`, dir, title: `${t}행`, sub: `${base} · 갈라지기 전 종착`, realtime: list, dirHasRealtime, path: [dir.station, dir.next], branch: true })
  return entries
}
