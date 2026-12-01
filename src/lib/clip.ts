// polygon-clipping 래퍼 (ESM 기본 내보내기)
import pc from 'polygon-clipping'
import type { MultiPolygon, Pair, Polygon } from 'polygon-clipping'
import { rectCorners, type ORect } from './navgrid'

export type { MultiPolygon }

const rectPoly = (r: ORect, pad = 0): Polygon => {
  const cs = rectCorners(r, pad) as Pair[]
  return [[...cs, cs[0]]]
}

/** 바닥 조각들의 합집합에서 개구부를 뺀 다각형 */
export function floorShape(pieces: ORect[], holes: ORect[]): MultiPolygon {
  if (!pieces.length) return []
  const [first, ...rest] = pieces.map((p) => rectPoly(p))
  const merged = rest.length ? pc.union(first, ...rest) : [first]
  if (!holes.length) return merged
  return pc.difference(merged, ...holes.map((h) => rectPoly(h)))
}
