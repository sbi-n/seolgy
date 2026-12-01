import { Line, OrbitControls } from '@react-three/drei'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import * as THREE from 'three'
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js'
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js'
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js'
import { estimateArrivals } from '../lib/arrivals'
import { AnchorLayer, AnchorProjector, type Anchor, type AnchorRegistry } from './anchors'
import { DeformeTrain } from './Train3D'
import { trainSpec } from '../lib/trainSpec'
import { floorShape } from '../lib/clip'
import { ESC_LANDING, openingLength, type Concourse, type ExitModel, type Floor, type PlatformModel, type Stair, type StationLayout, type V3, type WalkPath } from '../lib/stationLayout'

const EDGE = '#a3a3a3'
const EDGE_SOFT = '#c8c8c8'

interface Props {
  layout: StationLayout
  path: WalkPath | null
  activeExit: string | null
  activeDir: string | null
  /** 강조할 안내 단계 (null이면 전체 경로) */
  activeStep: number | null
  /** 경로와 무관한 구조물을 흐리게 */
  focus: boolean
  onExit: (ref: string) => void
  onDir: (key: string) => void
  onStep: (i: number) => void
}

// 경로와 무관한 구조물은 흐리게(ghost) 그려서 복잡한 역에서도 경로만 따라갈 수 있게 한다
const GhostCtx = createContext(false)
const GHOST_OPACITY = 0.07

function Mat({ color = '#ffffff', opacity = 1, side }: { color?: string; opacity?: number; side?: THREE.Side }) {
  const ghost = useContext(GhostCtx)
  const o = ghost ? Math.min(opacity, GHOST_OPACITY) : opacity
  return <meshLambertMaterial color={color} transparent={o < 1} opacity={o} depthWrite={o >= 1} side={side} />
}

// ---- 외곽선 배치 ----
// 부재마다 외곽선을 따로 그리면 draw call이 부재 수만큼 늘어난다 (복잡한 역은 170개 이상).
// Edge는 부모 메시를 등록만 하고, EdgeBatch가 월드 좌표 외곽선을 색깔별로 하나의 선 묶음으로 합쳐 그린다.
// 외곽선이 붙는 구조물은 움직이지 않으므로 등록·색·지오메트리·위치가 바뀔 때만 다시 합친다.
interface EdgeReg {
  obj: THREE.Mesh
  color: string
  threshold: number
  geo: THREE.BufferGeometry | null
  mw: THREE.Matrix4
}
interface EdgeBatchApi {
  add: (r: EdgeReg) => () => void
}
const EdgeBatchCtx = createContext<EdgeBatchApi | null>(null)
const EDGE_CELL = 64
/** 지오메트리별 외곽선 (색만 바뀌어 다시 합칠 때는 다시 계산하지 않는다) */
const edgeCache = new WeakMap<THREE.BufferGeometry, Map<number, ArrayLike<number>>>()
function edgesOf(geo: THREE.BufferGeometry, threshold: number): ArrayLike<number> {
  let m = edgeCache.get(geo)
  if (!m) edgeCache.set(geo, (m = new Map()))
  let a = m.get(threshold)
  if (!a) {
    const eg = new THREE.EdgesGeometry(geo, threshold)
    a = eg.attributes.position.array
    eg.dispose()
    m.set(threshold, a)
  }
  return a
}

function EdgeBatch({ children }: { children: ReactNode }) {
  const group = useRef<THREE.Group>(null)
  const regs = useRef(new Set<EdgeReg>())
  const dirty = useRef(false)
  const mats = useRef(new Map<string, LineMaterial>())
  const size = useThree((st) => st.size)
  const api = useMemo<EdgeBatchApi>(
    () => ({
      add: (r) => {
        regs.current.add(r)
        dirty.current = true
        return () => {
          regs.current.delete(r)
          dirty.current = true
        }
      },
    }),
    [],
  )
  const rebuild = () => {
    const g = group.current
    if (!g || !dirty.current) return
    dirty.current = false
    for (const c of [...g.children]) {
      g.remove(c)
      ;(c as LineSegments2).geometry.dispose()
    }
    // 색 + 공간 구역(가로 EDGE_CELL, 층 단위)별로 묶는다: 한 덩어리로 합치면 화면 밖 외곽선까지 매 프레임 처리하게 되므로
    // 구역으로 나눠 three.js의 화면 밖 컬링이 계속 동작하게 한다
    const groups = new Map<string, { color: string; list: EdgeReg[] }>()
    const v = new THREE.Vector3()
    for (const r of regs.current) {
      const geo = r.obj.geometry
      if (!geo) continue
      r.obj.updateWorldMatrix(true, false)
      if (!geo.boundingSphere) geo.computeBoundingSphere()
      v.copy(geo.boundingSphere!.center).applyMatrix4(r.obj.matrixWorld)
      const key = `${r.color}|${Math.floor(v.x / EDGE_CELL)}|${Math.round(v.y / 7)}|${Math.floor(v.z / EDGE_CELL)}`
      const gr = groups.get(key)
      if (gr) gr.list.push(r)
      else groups.set(key, { color: r.color, list: [r] })
    }
    for (const { color, list } of groups.values()) {
      let n = 0
      const parts = list.map((r) => {
        r.geo = r.obj.geometry
        r.mw.copy(r.obj.matrixWorld)
        const e = edgesOf(r.obj.geometry, r.threshold)
        n += e.length
        return { e, m: r.mw }
      })
      const out = new Float32Array(n)
      let o = 0
      for (const { e, m } of parts) {
        for (let i = 0; i < e.length; i += 3, o += 3) v.set(e[i], e[i + 1], e[i + 2]).applyMatrix4(m).toArray(out, o)
      }
      let mat = mats.current.get(color)
      if (!mat) mats.current.set(color, (mat = new LineMaterial({ color: new THREE.Color(color).getHex(), linewidth: 1 })))
      mat.resolution.set(size.width, size.height)
      const line = new LineSegments2(new LineSegmentsGeometry().setPositions(out), mat)
      line.raycast = () => {}
      g.add(line)
    }
  }
  // 자식들이 등록을 마친 뒤(자식 layout effect가 먼저 돈다) 같은 커밋 안에서 합쳐, 외곽선이 한 프레임 늦게 뜨지 않게 한다
  useLayoutEffect(rebuild)
  useFrame(() => {
    // 등록된 메시의 지오메트리나 위치가 바뀌었으면 다시 합친다 (평소에는 비교만)
    for (const r of regs.current) {
      if (r.obj.geometry !== r.geo || !r.obj.matrixWorld.equals(r.mw)) {
        dirty.current = true
        break
      }
    }
    rebuild()
  })
  useEffect(() => {
    for (const m of mats.current.values()) m.resolution.set(size.width, size.height)
  }, [size.width, size.height])
  useEffect(() => {
    const g = group.current
    const ms = mats.current
    return () => {
      for (const c of g?.children ?? []) (c as LineSegments2).geometry.dispose()
      for (const m of ms.values()) m.dispose()
    }
  }, [])
  return (
    <EdgeBatchCtx.Provider value={api}>
      <group ref={group} />
      {children}
    </EdgeBatchCtx.Provider>
  )
}

function Edge({ color = EDGE, threshold = 20 }: { color?: string; threshold?: number }) {
  const ghost = useContext(GhostCtx)
  const batch = useContext(EdgeBatchCtx)
  const ref = useRef<THREE.Group>(null)
  const c = ghost ? '#ededed' : color
  useLayoutEffect(() => {
    const parent = ref.current?.parent
    if (!batch || !(parent instanceof THREE.Mesh)) return
    return batch.add({ obj: parent, color: c, threshold, geo: null, mw: new THREE.Matrix4() })
  }, [batch, c, threshold])
  return <group ref={ref} />
}

function angleOf(u: [number, number]) {
  return Math.atan2(-u[1], u[0])
}

/** u 방향으로 정렬된 박스 */
function OBox({
  center,
  u,
  size,
  color = '#ffffff',
  opacity = 1,
  edge = EDGE,
  edges = true,
}: {
  center: V3
  u: [number, number]
  size: [number, number, number]
  color?: string
  opacity?: number
  edge?: string
  edges?: boolean
}) {
  return (
    <mesh position={center} rotation={[0, angleOf(u), 0]}>
      <boxGeometry args={size} />
      <Mat color={color} opacity={opacity} />
      {edges && <Edge color={edge} />}
    </mesh>
  )
}

// ---------- 계단 / 에스컬레이터 ----------
// 아래층 끝 -> 위층 끝 방향의 로컬 좌표(x: 진행, y: 높이, z: 폭)로 만든다.
const RAIL_H = 0.95
const RAIL_T = 0.18

function stairFrame(s: Stair) {
  const up = s.to[1] >= s.from[1]
  const lo = up ? s.from : s.to
  const hi = up ? s.to : s.from
  const dx = hi[0] - lo[0]
  const dz = hi[2] - lo[2]
  return { lo, hi, run: Math.hypot(dx, dz), rise: hi[1] - lo[1], angle: Math.atan2(-dz, dx) }
}

function extrudeXY(points: [number, number][], depth: number) {
  const shape = new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y)))
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false })
  g.translate(0, 0, -depth / 2)
  return g
}

type XY = [number, number]

/**
 * 옆벽(난간벽) 단면: 몸체 아랫선 ~ 손잡이 높이.
 * openLen > 0 이면 위층 개구부(윗쪽 끝에서 openLen 길이) 둘레 난간까지 한 도형으로 합친다
 */
function wallProfile(run: number, rise: number, T: number, L1: number, openLen: number): XY[] {
  const sr = run - 2 * L1
  const x0 = L1 + (T * sr) / rise
  const xa = L1 + ((rise - RAIL_H) * sr) / rise // 경사 난간 윗선이 위층 바닥 높이와 만나는 지점
  const xh = Math.max(0, run - openLen) // 개구부가 시작되는 지점
  const bottom: XY[] = L1 > 0 ? [[0, 0], [x0, 0], [run - L1, rise - T], [run, rise - T]] : [[0, 0], [x0, 0], [run, rise - T]]
  if (openLen > 0 && xa > L1 + 0.2 && xh < xa - 0.1) {
    const lowTop: XY[] = L1 > 0 ? [[L1, RAIL_H], [0, RAIL_H]] : [[0, RAIL_H]]
    return [...bottom, [run, rise + RAIL_H], [xh, rise + RAIL_H], [xh, rise], [xa, rise], ...lowTop]
  }
  return [...bottom, [run, rise + RAIL_H], ...(L1 > 0 ? ([[run - L1, rise + RAIL_H], [L1, RAIL_H]] as XY[]) : []), [0, RAIL_H]]
}

function useStairGeometry(s: Stair, upperRails: boolean) {
  return useMemo(() => {
    const { run, rise } = stairFrame(s)
    const T = 0.8 // 계단 몸체 두께
    // 챌판부터 시작해 마지막 디딤판이 위층 바닥과 맞닿는 계단 단면
    const n = Math.max(6, Math.min(44, Math.round(rise / 0.42)))
    const sx = run / n
    const sy = rise / n
    const body: XY[] = [[0, 0]]
    for (let i = 0; i < n; i++) body.push([i * sx, (i + 1) * sy], [(i + 1) * sx, (i + 1) * sy])
    body.push([run, rise - T], [(T * run) / rise, 0])
    return { tread: extrudeXY(body, s.width), wall: extrudeXY(wallProfile(run, rise, T, 0, upperRails ? openingLength(s) : 0), RAIL_T) }
  }, [s, upperRails])
}

/** 일반 계단 + 옆벽 + (위층이 슬래브면) 개구부 난간 + 아래 착지면 */
function FlightStair({ s, upperRails, tint }: { s: Stair; upperRails: boolean; tint?: string }) {
  const { tread, wall } = useStairGeometry(s, upperRails)
  const { lo, run, rise, angle } = stairFrame(s)
  const zw = s.width / 2 + RAIL_T / 2
  const railLen = Math.hypot(run, rise)
  const railAng = Math.atan2(rise, run)
  return (
    <group position={lo} rotation={[0, angle, 0]}>
      <mesh geometry={tread}>
        <Mat color={tint ?? '#ffffff'} />
        <Edge color={EDGE} threshold={25} />
      </mesh>
      {[-zw, zw].map((z) => (
        <group key={z}>
          <mesh geometry={wall} position={[0, 0, z]}>
            <Mat />
            <Edge color={EDGE} threshold={25} />
          </mesh>
          {/* 손잡이 */}
          <mesh position={[run / 2, rise / 2 + RAIL_H + 0.05, z]} rotation={[0, 0, railAng]}>
            <boxGeometry args={[railLen, 0.12, 0.22]} />
            <Mat color="#c9c9c9" />
          </mesh>
        </group>
      ))}
      <UpperEndRail s={s} upperRails={upperRails} rise={rise} />
      <LandingMat s={s} />
    </group>
  )
}

/** 위층 개구부의 안쪽 끝(계단 반대편)을 막는 난간 */
function UpperEndRail({ s, upperRails, rise }: { s: Stair; upperRails: boolean; rise: number }) {
  if (!upperRails) return null
  const { run } = stairFrame(s)
  const xh = Math.max(0, run - openingLength(s))
  return (
    <mesh position={[xh - RAIL_T / 2, rise + RAIL_H / 2 - 0.01, 0]}>
      <boxGeometry args={[RAIL_T, RAIL_H - 0.02, s.width + RAIL_T * 2 - 0.02]} />
      <Mat />
      <Edge color={EDGE} threshold={25} />
    </mesh>
  )
}

function LandingMat({ s }: { s: Stair }) {
  return (
    <mesh position={[-1.3, 0.03, 0]}>
      <boxGeometry args={[2.6, 0.06, s.width + RAIL_T * 2]} />
      <Mat color="#ededed" />
    </mesh>
  )
}

// ---------- 에스컬레이터 ----------
// 상·하행 두 줄 + 가운데 칸막이, 양 끝 평탄부(콤 플레이트), 유리 난간, 끝이 말린 손잡이
const ESC_GAP = 0.34

function useEscalatorGeometry(s: Stair, upperRails: boolean) {
  return useMemo(() => {
    const { run, rise } = stairFrame(s)
    const L1 = ESC_LANDING
    const sr = run - 2 * L1
    const T = 0.8
    const n = Math.max(8, Math.min(90, Math.round(rise / 0.3)))
    const sx = sr / n
    const sy = rise / n
    const body: XY[] = [
      [0, 0],
      [L1, 0],
    ]
    for (let i = 0; i < n; i++) body.push([L1 + i * sx, (i + 1) * sy], [L1 + (i + 1) * sx, (i + 1) * sy])
    body.push([run, rise], [run, rise - T], [run - L1, rise - T], [L1 + (T * sr) / rise, 0])
    const laneW = (s.width - ESC_GAP) / 2
    const lane = extrudeXY(body, laneW)
    const side = extrudeXY(wallProfile(run, rise, T, L1, upperRails ? openingLength(s) : 0), RAIL_T)
    const divider = extrudeXY(wallProfile(run, rise, T, L1, 0), ESC_GAP)
    // 손잡이: 평탄부 - 경사 - 평탄부를 따라가고 양 끝은 아래로 말린다
    const k = rise / sr
    const h = RAIL_H + 0.08
    const pts = [
      [-0.5, h - 0.6],
      [-0.35, h - 0.12],
      [0.1, h],
      [L1 - 0.5, h],
      [L1 + 0.5, h + 0.5 * k],
      [run - L1 - 0.5, rise + h - 0.5 * k],
      [run - L1 + 0.5, rise + h],
      [run - 0.1, rise + h],
      [run + 0.35, rise + h - 0.12],
      [run + 0.5, rise + h - 0.6],
    ].map(([x, y]) => new THREE.Vector3(x, y, 0))
    const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal')
    // 호 길이 균등 분할은 긴 직선부에 분할을 낭비하고 짧은 말림부를 각지게 만든다.
    // 제어점 구간마다 같은 수로 나누면 삼각형은 1/3로 줄고 말림부는 더 둥글다
    curve.getUtoTmapping = (u: number) => u
    const rail = new THREE.TubeGeometry(curve, (pts.length - 1) * 6, 0.11, 8, false)
    return { lane, laneW, side, divider, rail, run, rise }
  }, [s, upperRails])
}

function Escalator({ s, upperRails }: { s: Stair; upperRails: boolean }) {
  const { lane, laneW, side, divider, rail, run, rise } = useEscalatorGeometry(s, upperRails)
  const { lo, angle } = stairFrame(s)
  const zw = s.width / 2 + RAIL_T / 2
  const zl = ESC_GAP / 2 + laneW / 2
  return (
    <group position={lo} rotation={[0, angle, 0]}>
      {[-zl, zl].map((z) => (
        <mesh key={z} geometry={lane} position={[0, 0, z]}>
          <Mat color="#e7e8ea" />
          <Edge color="#b9bcc0" threshold={25} />
        </mesh>
      ))}
      {/* 콤 플레이트 (타고 내리는 곳) */}
      {[
        [ESC_LANDING / 2, 0.04],
        [run - ESC_LANDING / 2, rise + 0.04],
      ].map(([x, y]) => (
        <mesh key={x} position={[x, y, 0]}>
          <boxGeometry args={[ESC_LANDING - 0.1, 0.05, s.width - 0.05]} />
          <Mat color="#c4c7cb" />
        </mesh>
      ))}
      {[-zw, zw].map((z) => (
        <mesh key={z} geometry={side} position={[0, 0, z]}>
          <Mat color="#f6f8fa" opacity={0.6} />
          <Edge color={EDGE} threshold={25} />
        </mesh>
      ))}
      <mesh geometry={divider}>
        <Mat color="#f6f8fa" opacity={0.6} />
        <Edge color={EDGE} threshold={25} />
      </mesh>
      {[-zw, 0, zw].map((z) => (
        <mesh key={z} geometry={rail} position={[0, 0, z]}>
          <Mat color="#4f5459" />
        </mesh>
      ))}
      <UpperEndRail s={s} upperRails={upperRails} rise={rise} />
      <LandingMat s={s} />
    </group>
  )
}

/** 계단 또는 에스컬레이터. upperRails: 위층 바닥에 뚫린 개구부 둘레 난간을 그릴지 */
function StairMesh({ s, upperRails = true, tint }: { s: Stair; upperRails?: boolean; tint?: string }) {
  return s.kind === 'escalator' ? <Escalator s={s} upperRails={upperRails} /> : <FlightStair s={s} upperRails={upperRails} tint={tint} />
}

// ---------- 개구부가 있는 바닥판 ----------
interface Hole {
  u0: number
  u1: number
  v0: number
  v1: number
}

function localUV(cx: number, cz: number, u: [number, number], v: [number, number], p: V3): [number, number] {
  const dx = p[0] - cx
  const dz = p[2] - cz
  return [dx * u[0] + dz * u[1], dx * v[0] + dz * v[1]]
}

/** 계단이 윗층 바닥을 뚫는 자리 (바닥판 로컬 좌표, 윗쪽 끝에서 openingLength 만큼) */
function stairHole(cx: number, cz: number, u: [number, number], v: [number, number], s: Stair): Hole {
  const up = s.to[1] > s.from[1]
  const hi = localUV(cx, cz, u, v, up ? s.to : s.from)
  const lo = localUV(cx, cz, u, v, up ? s.from : s.to)
  const end = hi[0] + Math.sign(lo[0] - hi[0]) * openingLength(s)
  const half = s.width / 2 + RAIL_T
  const vm = (hi[1] + lo[1]) / 2
  return { u0: Math.min(hi[0], end), u1: Math.max(hi[0], end), v0: vm - half, v1: vm + half }
}

function HoledSlab({
  cx,
  cz,
  top,
  u,
  length,
  width,
  thickness,
  holes,
  opacity = 1,
}: {
  cx: number
  cz: number
  top: number
  u: [number, number]
  length: number
  width: number
  thickness: number
  holes: Hole[]
  opacity?: number
}) {
  const geom = useMemo(() => {
    const hl = length / 2
    const hw = width / 2
    const shape = new THREE.Shape([new THREE.Vector2(-hl, -hw), new THREE.Vector2(hl, -hw), new THREE.Vector2(hl, hw), new THREE.Vector2(-hl, hw)])
    const inset = 0.3
    for (const h of holes) {
      const u0 = Math.max(h.u0, -hl + inset)
      const u1 = Math.min(h.u1, hl - inset)
      const v0 = Math.max(h.v0, -hw + inset)
      const v1 = Math.min(h.v1, hw - inset)
      if (u1 - u0 < 0.5 || v1 - v0 < 0.5) continue
      shape.holes.push(new THREE.Path([new THREE.Vector2(u0, v0), new THREE.Vector2(u0, v1), new THREE.Vector2(u1, v1), new THREE.Vector2(u1, v0)]))
    }
    const g = new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false })
    g.rotateX(Math.PI / 2) // 도형 y -> +z(v축), 두께는 아래로
    return g
  }, [length, width, thickness, holes])
  return (
    <mesh geometry={geom} position={[cx, top, cz]} rotation={[0, angleOf(u), 0]}>
      <Mat opacity={opacity} side={THREE.DoubleSide} />
      <Edge color={EDGE} threshold={20} />
    </mesh>
  )
}

// ---------- 승강장 ----------
function at(m: PlatformModel, du: number, dv: number, y: number): V3 {
  return [m.center[0] + m.u[0] * du + m.v[0] * dv, y, m.center[1] + m.u[1] * du + m.v[1] * dv]
}

function PlatformBlock({ m }: { m: PlatformModel }) {
  const y = m.y
  const trackLen = m.length + 36
  const concourseAbove = m.concourse.center[1] > y

  // 고가역(대합실이 아래층)은 승강장 바닥에 계단·엘리베이터 개구부를 뚫는다
  const deckHoles = useMemo(
    () =>
      m.decks.map((d) => {
        if (concourseAbove) return []
        const dv = (d.v0 + d.v1) / 2
        const cx = m.center[0] + m.v[0] * dv
        const cz = m.center[1] + m.v[1] * dv
        const hs = m.stairs.map((s) => stairHole(cx, cz, m.u, m.v, s)).filter((h) => h.v1 > d.v0 - dv && h.v0 < d.v1 - dv)
        for (const e of m.elevators) {
          const [eu, evv] = localUV(cx, cz, m.u, m.v, [e.at[0], 0, e.at[1]])
          if (evv > d.v0 - dv && evv < d.v1 - dv) hs.push({ u0: eu - 1.4, u1: eu + 1.4, v0: evv - 1.4, v1: evv + 1.4 })
        }
        return hs
      }),
    [m, concourseAbove],
  )

  return (
    <group>
      {/* 승강장 바닥 */}
      {m.decks.map((d, i) => {
        const dv = (d.v0 + d.v1) / 2
        const p = at(m, 0, dv, y)
        return (
          <group key={i}>
            <HoledSlab cx={p[0]} cz={p[2]} top={y} u={m.u} length={m.length} width={d.v1 - d.v0} thickness={1} holes={deckHoles[i]} />
            {/* 노선색 안전선 */}
            {[d.v0 + 0.35, d.v1 - 0.35]
              .filter((v) => m.tracks.some((t) => Math.abs(t - v) < 3.5))
              .map((v, j) => (
                <OBox key={j} center={at(m, 0, v, y + 0.04)} u={m.u} size={[m.length - 0.4, 0.06, 0.5]} color={m.line.color} edges={false} />
              ))}
          </group>
        )
      })}
      {/* 선로 */}
      {m.tracks.map((t, i) => (
        <group key={i}>
          <OBox center={at(m, 0, t, y - 1.8)} u={m.u} size={[trackLen, 0.3, 3.8]} color="#f4f4f4" edge={EDGE_SOFT} />
          {[-0.75, 0.75].map((r) => (
            <OBox key={r} center={at(m, 0, t + r, y - 1.55)} u={m.u} size={[trackLen, 0.18, 0.16]} color="#9b9b9b" edges={false} />
          ))}
        </group>
      ))}
      {/* 고가 구조 기둥 */}
      {m.y > 3 &&
        [-0.38, 0, 0.38].map((k) => (
          <OBox key={k} center={at(m, k * m.length, 0, (m.y - 2) / 2)} u={m.u} size={[1.8, m.y - 2, 1.8]} color="#f6f6f6" edge={EDGE_SOFT} />
        ))}
      {m.stairs.map((s, i) => (
        <StairMesh key={i} s={s} />
      ))}
      {/* 엘리베이터 */}
      {m.elevators.map((ev, i) => (
        <mesh key={i} position={[ev.at[0], (ev.y0 + ev.y1) / 2 + 0.6, ev.at[1]]} rotation={[0, angleOf(m.u), 0]}>
          <boxGeometry args={[2.6, ev.y1 - ev.y0 + 1.2, 2.6]} />
          <Mat opacity={0.55} />
          <Edge />
        </mesh>
      ))}
    </group>
  )
}

// ---------- 대합실 층 바닥 (대합실 + 통로를 합친 한 장, 계단 개구부 제외) ----------
function FloorBlock({ f, ghostConcourse }: { f: Floor; ghostConcourse: (line: string) => boolean }) {
  const geoms = useMemo(
    () =>
      floorShape(f.pieces, f.holes).map((poly) => {
        const [outer, ...holes] = poly
        const shape = new THREE.Shape(outer.slice(0, -1).map(([x, z]) => new THREE.Vector2(x, z)))
        for (const h of holes) shape.holes.push(new THREE.Path(h.slice(0, -1).map(([x, z]) => new THREE.Vector2(x, z))))
        const g = new THREE.ExtrudeGeometry(shape, { depth: 0.6, bevelEnabled: false })
        g.rotateX(Math.PI / 2) // 도형 y -> 월드 z, 두께는 아래로
        return g
      }),
    [f],
  )
  return (
    <group position={[0, f.y, 0]}>
      {geoms.map((g, i) => (
        <mesh key={i} geometry={g}>
          <Mat opacity={0.82} side={THREE.DoubleSide} />
          <Edge color={EDGE} threshold={20} />
        </mesh>
      ))}
      {f.concourses.map((c) => (
        <GhostCtx.Provider key={c.line} value={ghostConcourse(c.line)}>
          <GateLines c={c} />
        </GhostCtx.Provider>
      ))}
    </group>
  )
}

/** 개찰구 두 줄: 가운데는 개찰기, 양옆은 펜스 (유료/무료 구역 경계) */
function GateLines({ c }: { c: Concourse }) {
  const hw = c.width / 2
  const fenceLen = hw - 4.6
  const pt = (a: number, b: number, yy: number): V3 => [c.center[0] + c.u[0] * a + c.v[0] * b, yy, c.center[2] + c.u[1] * a + c.v[1] * b]
  return (
    <>
      {[-1, 1].map((sg) => (
        <group key={sg}>
          {[-2, -1, 0, 1, 2].map((k) => (
            <OBox key={k} center={pt(sg * c.gate, k * 1.8, 0.55)} u={c.u} size={[1.2, 1.1, 0.35]} color="#e6e6e6" edge={EDGE_SOFT} />
          ))}
          {[-1, 1].map((sv) => (
            <OBox key={sv} center={pt(sg * c.gate, sv * (4.6 + fenceLen / 2), 0.5)} u={c.v} size={[fenceLen, 1.0, 0.18]} color="#f2f2f2" edge={EDGE_SOFT} />
          ))}
        </group>
      ))}
    </>
  )
}

// ---------- 출구 ----------
function ExitBlock({ e, active }: { e: ExitModel; active: boolean }) {
  return (
    <group>
      <OBox center={[e.ground[0] - e.facing[0] * 1.5, 1.4, e.ground[2] - e.facing[1] * 1.5]} u={e.facing} size={[6, 2.8, 4]} opacity={0.9} />
      <StairMesh s={e.stair} tint={active ? '#f3f3f3' : undefined} />
    </group>
  )
}

// ---------- 길 안내 경로 ----------
const lift = (ps: V3[]) => ps.map((p) => new THREE.Vector3(p[0], p[1] + 0.9, p[2]))

function PathView({ path, activeStep }: { path: WalkPath; activeStep: number | null }) {
  const pts = useMemo(() => lift(path.points), [path])
  const act = useMemo(() => (activeStep != null && path.steps[activeStep] ? lift(path.steps[activeStep].points) : null), [path, activeStep])
  const moving = act && act.length > 1 ? act : pts
  const { curve, lens } = useMemo(() => {
    const c = new THREE.CurvePath<THREE.Vector3>()
    for (let i = 0; i < moving.length - 1; i++) c.add(new THREE.LineCurve3(moving[i], moving[i + 1]))
    return { curve: c, lens: Math.max(1, c.getLength()) }
  }, [moving])
  const dots = useRef<(THREE.Mesh | null)[]>([])
  useFrame(({ clock }) => {
    if (!curve.curves.length) return
    const speed = 20 // 단위/초
    const n = dots.current.length
    dots.current.forEach((d, i) => {
      if (!d) return
      const t = ((clock.elapsedTime * speed) / lens + i / n) % 1
      d.position.copy(curve.getPointAt(t))
    })
  })
  return (
    <group>
      <Line points={pts} color="#ffffff" lineWidth={10} depthTest={false} depthWrite={false} transparent opacity={0.95} renderOrder={1000} />
      <Line points={pts} color={path.color} lineWidth={act ? 4 : 5.5} depthTest={false} depthWrite={false} transparent opacity={act ? 0.35 : 1} renderOrder={1001} />
      {act && act.length > 1 && (
        <>
          <Line points={act} color="#ffffff" lineWidth={13} depthTest={false} depthWrite={false} transparent renderOrder={1002} />
          <Line points={act} color={path.color} lineWidth={7.5} depthTest={false} depthWrite={false} transparent renderOrder={1003} />
        </>
      )}
      {[0, 1, 2, 3].map((i) => (
        <mesh key={i} ref={(el) => (dots.current[i] = el)} renderOrder={1004}>
          <sphereGeometry args={[1.1, 16, 12]} />
          <meshBasicMaterial color="#111111" depthTest={false} depthWrite={false} transparent />
        </mesh>
      ))}
      <mesh position={pts[0]} renderOrder={1005}>
        <sphereGeometry args={[1.7, 16, 12]} />
        <meshBasicMaterial color="#111111" depthTest={false} depthWrite={false} transparent />
      </mesh>
      <mesh position={pts[pts.length - 1]} renderOrder={1005}>
        <sphereGeometry args={[2, 16, 12]} />
        <meshBasicMaterial color={path.color} depthTest={false} depthWrite={false} transparent />
      </mesh>
    </group>
  )
}

// ---------- 예상 도착에 맞춰 열차 표시 ----------
// 개발 중 열차 모양 확인용: ?trains 를 붙이면 모든 열차를 정차 상태로 표시
const FORCE_TRAINS = import.meta.env.DEV && typeof location !== 'undefined' && new URLSearchParams(location.search).has('trains')

function Train({ m, d }: { m: PlatformModel; d: PlatformModel['dirs'][number] }) {
  const ref = useRef<THREE.Group>(null)
  const track = m.tracks.reduce((a, b) => (Math.sign(b) === d.trackSide ? b : a), m.tracks[0])
  const len = useMemo(() => trainSpec(m.line, m.length).length, [m.line, m.length])
  const DWELL = 30
  useFrame(() => {
    const g = ref.current
    if (!g) return
    const arr = estimateArrivals(d.dir, new Date(), 1)
    if (!arr) {
      g.visible = false
      return
    }
    // s > 0: 진입 중, -DWELL < s <= 0: 정차, 그 이전: 출발
    let s = arr[0].seconds
    if (arr[0].sincePrev < DWELL + 25) s = -arr[0].sincePrev
    if (FORCE_TRAINS) s = -1
    let du: number
    if (s > 35 || s < -(DWELL + 25)) du = Infinity
    else if (s >= 0) du = -d.travel * s * s * 0.09
    else if (s > -DWELL) du = 0
    else du = d.travel * (-s - DWELL) ** 2 * 0.09
    if (!Number.isFinite(du) || Math.abs(du) > m.length / 2 + len / 2 + 30) {
      g.visible = false
      return
    }
    g.visible = true
    // 레일 윗면 높이에 놓는다
    const c = at(m, du, track, m.y - 1.46)
    g.position.set(c[0], c[1], c[2])
  })
  return (
    <group ref={ref} visible={false}>
      <group rotation={[0, angleOf(m.u) + (d.travel === -1 ? Math.PI : 0), 0]}>
        <DeformeTrain line={m.line} platformLength={m.length} />
      </group>
    </group>
  )
}

function Trains({ layout, hidden }: { layout: StationLayout; hidden: (line: string) => boolean }) {
  return <>{layout.platforms.flatMap((m) => (hidden(m.line.id) ? [] : m.dirs.map((d) => <Train key={d.dir.key} m={m} d={d} />)))}</>
}

/** 모델 전체(또는 경로)의 경계 */
function boundsOf(points: V3[]) {
  const box = new THREE.Box3()
  for (const p of points) box.expandByPoint(new THREE.Vector3(p[0], p[1], p[2]))
  return box
}

function layoutPoints(layout: StationLayout): V3[] {
  const pts: V3[] = [[0, 0, 0]]
  for (const m of layout.platforms) {
    for (const s of [-1, 1]) pts.push([m.center[0] + (m.u[0] * s * m.length) / 2, m.y, m.center[1] + (m.u[1] * s * m.length) / 2])
  }
  for (const e of layout.exits) pts.push(e.ground)
  return pts
}

function CameraRig({ layout, focus }: { layout: StationLayout; focus: V3[] | null }) {
  const { camera, size, controls } = useThree()
  const anim = useRef<{ fromP: THREE.Vector3; toP: THREE.Vector3; fromT: THREE.Vector3; toT: THREE.Vector3; t: number } | null>(null)
  const first = useRef(true)
  const focusKey = focus ? focus.map((p) => p.map((x) => x.toFixed(1)).join(',')).join('|') : ''
  useEffect(() => {
    const cam = camera as THREE.PerspectiveCamera
    const ctrl = controls as unknown as { target: THREE.Vector3; update: () => void } | null
    if (!ctrl) return
    const box = boundsOf(focus && focus.length > 1 ? focus : layoutPoints(layout))
    const center = box.getCenter(new THREE.Vector3())
    const sphere = box.getBoundingSphere(new THREE.Sphere())
    const R = Math.max(focus ? 30 : 40, sphere.radius * (focus ? 1.3 : 1.08))
    const vHalf = THREE.MathUtils.degToRad(cam.fov / 2)
    const hHalf = Math.atan(Math.tan(vHalf) * (size.width / size.height))
    const dist = R / Math.sin(Math.min(vHalf, hHalf))
    // 처음에는 남동쪽 위에서, 이후에는 사용자가 돌려 놓은 방향을 유지
    const dir = first.current ? new THREE.Vector3(0.5, 0.66, 0.8).normalize() : camera.position.clone().sub(ctrl.target).normalize()
    if (dir.y < 0.35) dir.setY(0.35).normalize()
    first.current = false
    anim.current = { fromP: camera.position.clone(), toP: center.clone().add(dir.multiplyScalar(dist)), fromT: ctrl.target.clone(), toT: center, t: 0 }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout, controls, focusKey, size.width, size.height])
  useFrame((_, dt) => {
    const a = anim.current
    const ctrl = controls as unknown as { target: THREE.Vector3; update: () => void } | null
    if (!a || !ctrl) return
    a.t = Math.min(1, a.t + dt / 0.6)
    const e = 1 - Math.pow(1 - a.t, 3)
    camera.position.lerpVectors(a.fromP, a.toP, e)
    ctrl.target.lerpVectors(a.fromT, a.toT, e)
    ctrl.update()
    if (a.t >= 1) anim.current = null
    // 컨트롤처럼 먼저 실행해 같은 프레임의 라벨이 움직인 카메라 기준으로 놓이게 한다
  }, -1)
  return null
}

/** 꺾은선의 길이 기준 중간 지점 */
function midpoint(pts: V3[]): V3 | null {
  if (!pts.length) return null
  let total = 0
  for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2])
  let acc = 0
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]
    const b = pts[i]
    const d = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])
    if (acc + d >= total / 2 && d > 0) {
      const t = (total / 2 - acc) / d
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
    }
    acc += d
  }
  return pts[0]
}

interface AnchorOpts {
  layout: StationLayout
  path: WalkPath | null
  focus: boolean
  activeExit: string | null
  activeDir: string | null
  activeStep: number | null
  onExit: (r: string) => void
  onDir: (k: string) => void
  onStep: (i: number) => void
}

function useAnchors({ layout, path, focus, activeExit, activeDir, activeStep, onExit, onDir, onStep }: AnchorOpts): Anchor[] {
  return useMemo(() => {
    const out: Anchor[] = []
    const inv = focus && path ? path.involved : null
    const lineDim = (id: string) => !!inv && !inv.lines.includes(id)
    const levelsOn = inv
      ? new Set([...inv.floors, ...layout.platforms.filter((m) => inv.lines.includes(m.line.id)).map((m) => m.y), ...(inv.exits.length ? [0] : [])])
      : null
    const wrap = (node: React.ReactNode, dim: boolean) => (dim ? <div className="anchor-dim">{node}</div> : node)
    const box = boundsOf(layoutPoints(layout))
    const ringR = layout.radius + 12
    out.push({ id: 'north', priority: 5, pos: [0, 0.5, -ringR - 4], node: <div className="north">N</div> })
    for (const l of layout.levels) {
      const dim = !!levelsOn && !levelsOn.has(l.y)
      out.push({ id: `lv${l.y}`, priority: dim ? 20 : 60, pos: [box.min.x - 14, l.y + 0.5, box.max.z * 0.2], node: wrap(<div className="level-tag">{l.label}</div>, dim) })
    }
    for (const m of layout.platforms) {
      const dim = lineDim(m.line.id)
      const atp = (du: number, dv: number, y: number): [number, number, number] => [m.center[0] + m.u[0] * du + m.v[0] * dv, y, m.center[1] + m.u[1] * du + m.v[1] * dv]
      out.push({
        id: `ln${m.line.id}`,
        priority: dim ? 30 : 80,
        pos: atp(-m.length * 0.3, m.type === 'island' ? 0 : 7, m.y + 3.4),
        node: wrap(
          <div className="tag line-tag" style={{ ['--c' as string]: m.line.color }}>
            <b>{m.line.name}</b> {m.levelName}
            {m.formMeasured && ` · ${m.type === 'side' ? '상대식' : '섬식'}`}
            {m.depthM != null && (m.depthM >= 0 ? ` · 깊이 ${Math.round(m.depthM)}m` : ` · 높이 ${Math.round(-m.depthM)}m`)}
          </div>,
          dim,
        ),
      })
      for (const d of m.dirs) {
        const track = m.tracks.reduce((a, b) => (Math.sign(b) === d.trackSide ? b : a), m.tracks[0])
        const active = activeDir === d.dir.key
        out.push({
          id: `d${d.dir.key}`,
          priority: active ? 1001 : dim ? 25 : 70,
          pos: atp(d.travel * (m.length / 2 + 6), track, m.y + 2.2),
          node: wrap(
            <button className={`tag dir-tag${active ? ' active' : ''}`} style={{ ['--c' as string]: m.line.color }} onClick={() => onDir(d.dir.key)}>
              <span className="tag-dot" />
              {d.label}
            </button>,
            dim && !active,
          ),
        })
      }
    }
    for (const e of layout.exits) {
      const active = activeExit === e.exit.ref
      const dim = !!inv && !inv.exits.includes(e.exit.ref)
      out.push({
        id: `x${e.exit.ref}`,
        priority: active ? 1002 : dim ? 35 : 90,
        pos: [e.ground[0] - e.facing[0] * 1.5, 5.4, e.ground[2] - e.facing[1] * 1.5],
        node: wrap(
          <button className={`exit-tag${active ? ' active' : ''}`} onClick={() => onExit(e.exit.ref)} aria-label={`${e.exit.ref}번 출구`}>
            {e.exit.ref}
            {e.exit.elevator && <span className="exit-ev">♿</span>}
          </button>,
          dim && !active,
        ),
      })
    }
    // 단계 번호 (경로 위)
    path?.steps.forEach((st, i) => {
      // 마지막(탑승·출구) 단계는 도착 지점에, 나머지는 구간 중간에 번호를 단다
      const p = i === path.steps.length - 1 ? st.points[st.points.length - 1] : midpoint(st.points)
      if (!p) return
      out.push({
        id: `step${i}`,
        priority: 1100 - i,
        pos: [p[0], p[1] + 3.2, p[2]],
        node: (
          <button
            className={`step-marker${activeStep === i ? ' active' : ''}`}
            style={{ ['--c' as string]: path.color }}
            onClick={() => onStep(i)}
            aria-label={`${i + 1}단계: ${st.text}`}
          >
            {i + 1}
          </button>
        ),
      })
    })
    return out
  }, [layout, path, focus, activeExit, activeDir, activeStep, onExit, onDir, onStep])
}

export default function StationScene({ layout, path, activeExit, activeDir, activeStep, focus, onExit, onDir, onStep }: Props) {
  const ringR = layout.radius + 12
  const [registry] = useState<AnchorRegistry>(() => ({ els: new Map() }))
  const anchors = useAnchors({ layout, path, focus, activeExit, activeDir, activeStep, onExit, onDir, onStep })
  const inv = focus && path ? path.involved : null
  const ghostLine = (id: string) => !!inv && !inv.lines.includes(id)
  const camFocus = path ? (activeStep != null && path.steps[activeStep] ? path.steps[activeStep].points : path.points) : null
  return (
    <div className="scene-wrap">
      <Canvas
        dpr={[1, 2]}
        camera={{ fov: 40, near: 2, far: 6000 }}
        gl={{ antialias: true }}
        onCreated={({ gl }) => {
          gl.setClearColor('#ffffff')
          // 셰이더 컴파일 결과를 동기로 확인하지 않는다 (배포판에서 첫 화면의 메인 스레드 멈춤 방지)
          gl.debug.checkShaderErrors = import.meta.env.DEV
        }}
      >
        <EdgeBatch>
          <ambientLight intensity={2.1} />
          <directionalLight position={[60, 120, 80]} intensity={1.3} />
          <OrbitControls makeDefault enableDamping dampingFactor={0.12} maxDistance={ringR * 8} minDistance={8} />
          <CameraRig layout={layout} focus={camFocus} />
          {/* 지상면: 격자선과 외곽선만 */}
          <gridHelper args={[ringR * 2, Math.round((ringR * 2) / 10), '#e6e6e6', '#f0f0f0']} />
          <Line
            points={Array.from({ length: 65 }, (_, i) => {
              const a = (i / 64) * Math.PI * 2
              return [Math.cos(a) * ringR, 0, Math.sin(a) * ringR] as [number, number, number]
            })}
            color="#d0d0d0"
            lineWidth={1}
          />
          {layout.platforms.map((m) => (
            <GhostCtx.Provider key={m.line.id} value={ghostLine(m.line.id)}>
              <PlatformBlock m={m} />
            </GhostCtx.Provider>
          ))}
          {layout.floors.map((f) => (
            <GhostCtx.Provider key={f.y} value={!!inv && !inv.floors.includes(f.y)}>
              <FloorBlock f={f} ghostConcourse={(line) => !!inv && (!inv.floors.includes(f.y) || !inv.concourses.includes(line))} />
            </GhostCtx.Provider>
          ))}
          <GhostCtx.Provider value={!!inv && !inv.connector}>
            {layout.connectors.map((c, i) => (
              <StairMesh key={i} s={c.stair} upperRails={false} />
            ))}
          </GhostCtx.Provider>
          {layout.exits.map((e) => (
            <GhostCtx.Provider key={e.exit.ref} value={!!inv && !inv.exits.includes(e.exit.ref)}>
              <ExitBlock e={e} active={activeExit === e.exit.ref} />
            </GhostCtx.Provider>
          ))}
          <Trains layout={layout} hidden={ghostLine} />
          {path && <PathView path={path} activeStep={activeStep} />}
          <AnchorProjector anchors={anchors} registry={registry} />
        </EdgeBatch>
      </Canvas>
      <AnchorLayer anchors={anchors} registry={registry} />
    </div>
  )
}
