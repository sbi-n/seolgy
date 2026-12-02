import { Grid, Line, MapControls } from '@react-three/drei'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef, type RefObject } from 'react'
import * as THREE from 'three'
import { getLine, isTransfer, lines, stations, type Station } from '../data/network'
import { project } from '../lib/geo'
import type { Route } from '../lib/routing'

export interface FlyRequest {
  /** 한 역으로 이동하거나, 여러 역이 모두 보이게 맞춘다 */
  ids: string[]
  nonce: number
}

export interface Insets {
  /** 하단 시트 높이(px) */
  bottom: number
  /** 좌측 패널 폭(px, 데스크톱) */
  left: number
}

interface Props {
  selected: string | null
  route: Route | null
  highlightLine: string | null
  fly: FlyRequest | null
  insets: Insets
  onSelect: (id: string | null) => void
}

// ---------- 정적 데이터 ----------
const pos = new Map<string, [number, number]>(stations.map((s) => [s.id, project(s.lat, s.lng)]))
const SPACING = 0.11

interface LineDraw {
  line: string
  color: string
  points: [number, number, number][]
}

function buildLineDraws(): LineDraw[] {
  // 여러 노선이 같은 구간을 지나면 나란히 보이도록 옆으로 벌린다
  const shared = new Map<string, string[]>()
  const ek = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`)
  for (const l of lines)
    for (const p of [...l.paths, ...(l.oneWayPaths ?? [])])
      for (let i = 0; i < p.length - 1; i++) {
        const k = ek(p[i], p[i + 1])
        const arr = shared.get(k) ?? []
        if (!arr.includes(l.id)) arr.push(l.id)
        shared.set(k, arr)
      }
  const out: LineDraw[] = []
  for (const l of lines) {
    for (const p of [...l.paths, ...(l.oneWayPaths ?? [])]) {
      const segOff: [number, number][] = []
      for (let i = 0; i < p.length - 1; i++) {
        const [a, b] = p[i] < p[i + 1] ? [p[i], p[i + 1]] : [p[i + 1], p[i]]
        const pa = pos.get(a)!
        const pb = pos.get(b)!
        const dx = pb[0] - pa[0]
        const dz = pb[1] - pa[1]
        const len = Math.hypot(dx, dz) || 1
        const arr = shared.get(ek(a, b))!
        const k = (arr.indexOf(l.id) - (arr.length - 1) / 2) * SPACING
        segOff.push([(-dz / len) * k, (dx / len) * k])
      }
      const points: [number, number, number][] = p.map((id, i) => {
        const [x, z] = pos.get(id)!
        const o1 = segOff[i - 1]
        const o2 = segOff[i]
        const ox = o1 && o2 ? (o1[0] + o2[0]) / 2 : (o1 ?? o2)[0]
        const oz = o1 && o2 ? (o1[1] + o2[1]) / 2 : (o1 ?? o2)[1]
        return [x + ox, 0.01 + (l.kind === 'highspeed' ? 0 : 0.002), z + oz]
      })
      out.push({ line: l.id, color: l.color, points })
    }
  }
  return out
}

const lineDraws = buildLineDraws()

function hashKey(s: string) {
  let h = 0
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0
  return h
}

// ---------- 역 점 (화면 크기 고정 원 + 회색 테두리) ----------
const pointVert = /* glsl */ `
  attribute float aSize;
  attribute float aState;
  uniform float uScale;
  uniform float uPixelRatio;
  varying float vState;
  void main() {
    vState = aState;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = aSize * uScale * uPixelRatio;
  }
`
const pointFrag = /* glsl */ `
  varying float vState;
  void main() {
    vec2 c = gl_PointCoord * 2.0 - 1.0;
    float r = length(c);
    if (r > 1.0) discard;
    float aa = 0.12;
    float inner = vState > 3.5 ? 0.5 : 0.58;
    float stroke = smoothstep(inner - aa, inner, r);
    vec3 fill = vec3(1.0);
    vec3 sc = vec3(0.56);
    if (vState > 3.5) sc = vec3(0.08);
    else if (vState > 2.5) sc = vec3(0.25);
    float alpha = 1.0 - smoothstep(1.0 - aa, 1.0, r);
    if (vState > 1.5 && vState < 2.5) alpha *= 0.28;
    gl_FragColor = vec4(mix(fill, sc, stroke), alpha);
  }
`

const STATE = { normal: 0, transfer: 1, dim: 2, route: 3, selected: 4 }

function StationPoints({ selected, routeSet, lineSet }: { selected: string | null; routeSet: Set<string> | null; lineSet: Set<string> | null }) {
  const geom = useMemo(() => {
    const g = new THREE.BufferGeometry()
    const arr = new Float32Array(stations.length * 3)
    stations.forEach((s, i) => {
      const [x, z] = pos.get(s.id)!
      arr.set([x, 0.03, z], i * 3)
    })
    g.setAttribute('position', new THREE.BufferAttribute(arr, 3))
    g.setAttribute('aSize', new THREE.BufferAttribute(new Float32Array(stations.length), 1))
    g.setAttribute('aState', new THREE.BufferAttribute(new Float32Array(stations.length), 1))
    return g
  }, [])
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: pointVert,
        fragmentShader: pointFrag,
        uniforms: { uScale: { value: 1 }, uPixelRatio: { value: 1 } },
        transparent: true,
        depthTest: false,
        depthWrite: false,
      }),
    [],
  )
  useEffect(() => {
    const size = geom.getAttribute('aSize') as THREE.BufferAttribute
    const state = geom.getAttribute('aState') as THREE.BufferAttribute
    const focus = routeSet ?? lineSet
    stations.forEach((s, i) => {
      const t = isTransfer(s)
      let st = t ? STATE.transfer : STATE.normal
      let sz = t ? 12 : 8.5
      if (focus) {
        if (focus.has(s.id)) {
          st = routeSet ? STATE.route : st
          sz += 1
        } else st = STATE.dim
      }
      if (s.id === selected) {
        st = STATE.selected
        sz = 17
      }
      size.setX(i, sz)
      state.setX(i, st)
    })
    size.needsUpdate = true
    state.needsUpdate = true
  }, [geom, selected, routeSet, lineSet])

  const ref = useRef<THREE.Points>(null)
  useFrame(({ camera, controls, gl }) => {
    const m = ref.current?.material as THREE.ShaderMaterial | undefined
    if (!m) return
    const target = (controls as unknown as { target?: THREE.Vector3 })?.target
    const d = target ? camera.position.distanceTo(target) : 40
    m.uniforms.uScale.value = THREE.MathUtils.clamp(36 / d, 0.55, 1.35)
    m.uniforms.uPixelRatio.value = gl.getPixelRatio()
  })

  return <points ref={ref} geometry={geom} material={mat} renderOrder={10} frustumCulled={false} />
}

// ---------- 라벨 (2D 캔버스 오버레이, 겹침 회피) ----------
const FONT = '"Pretendard Variable", Pretendard, -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Noto Sans KR", sans-serif'

/** 지금 화면에 그려진 역 이름 상자 (화면 px). 이름을 눌러도 역이 선택되게 Picker가 쓴다 */
type LabelBox = { id: string; r: [number, number, number, number] }

function LabelPainter({
  canvasRef,
  boxesRef,
  order,
  selected,
  focusSet,
  forced,
}: {
  canvasRef: RefObject<HTMLCanvasElement | null>
  boxesRef: RefObject<LabelBox[]>
  order: Station[]
  selected: string | null
  focusSet: Set<string> | null
  forced: Set<string>
}) {
  const last = useRef('')
  const widths = useRef(new Map<string, number>())
  const v = useMemo(() => new THREE.Vector3(), [])
  const { invalidate } = useThree()
  useEffect(() => {
    last.current = ''
    invalidate()
  }, [order, selected, focusSet, forced, invalidate])

  useFrame(({ camera, size, gl, controls }) => {
    const canvas = canvasRef.current
    if (!canvas) return
    // 카메라 행렬은 렌더할 때 갱신되므로, 이번 프레임에 움직인 카메라로 그리려면 먼저 갱신한다 (라벨이 한 프레임 늦게 따라오지 않게)
    camera.updateMatrixWorld()
    const dpr = gl.getPixelRatio()
    const sig = `${camera.matrixWorld.elements.map((x) => x.toFixed(3)).join(',')}|${camera.projectionMatrix.elements.map((x) => x.toFixed(4)).join(',')}|${size.width}x${size.height}|${dpr}`
    if (sig === last.current) return
    last.current = sig
    const W = Math.round(size.width * dpr)
    const Hh = Math.round(size.height * dpr)
    if (canvas.width !== W || canvas.height !== Hh) {
      canvas.width = W
      canvas.height = Hh
    }
    const ctx = canvas.getContext('2d')!
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, size.width, size.height)
    const target = (controls as unknown as { target?: THREE.Vector3 })?.target
    const dist = target ? camera.position.distanceTo(target) : 40
    const scale = THREE.MathUtils.clamp(36 / dist, 0.55, 1.35)
    const cell = 48
    const grid = new Map<number, [number, number, number, number][]>()
    const cols = Math.ceil(size.width / cell) + 1
    const hit = (x0: number, y0: number, x1: number, y1: number) => {
      for (let cy = Math.floor(y0 / cell); cy <= Math.floor(y1 / cell); cy++)
        for (let cx = Math.floor(x0 / cell); cx <= Math.floor(x1 / cell); cx++) {
          for (const r of grid.get(cy * cols + cx) ?? []) if (x0 < r[2] && x1 > r[0] && y0 < r[3] && y1 > r[1]) return true
        }
      return false
    }
    const put = (r: [number, number, number, number]) => {
      for (let cy = Math.floor(r[1] / cell); cy <= Math.floor(r[3] / cell); cy++)
        for (let cx = Math.floor(r[0] / cell); cx <= Math.floor(r[2] / cell); cx++) {
          const k = cy * cols + cx
          const a = grid.get(k) ?? []
          a.push(r)
          grid.set(k, a)
        }
    }
    // 점 자체도 장애물로 등록 (라벨이 점을 가리지 않게)
    const screen = new Map<string, [number, number]>()
    for (const s of order) {
      const [x, z] = pos.get(s.id)!
      v.set(x, 0, z).project(camera)
      if (v.z > 1 || v.x < -1.2 || v.x > 1.2 || v.y < -1.2 || v.y > 1.2) continue
      const sx = ((v.x + 1) / 2) * size.width
      const sy = ((1 - v.y) / 2) * size.height
      screen.set(s.id, [sx, sy])
      const rr = (isTransfer(s) ? 6 : 4) * scale
      put([sx - rr, sy - rr, sx + rr, sy + rr])
    }
    ctx.textBaseline = 'middle'
    ctx.lineJoin = 'round'
    const drawnBoxes: LabelBox[] = []
    boxesRef.current = drawnBoxes
    let drawn = 0
    for (const s of order) {
      const p = screen.get(s.id)
      if (!p) continue
      const important = s.id === selected || (focusSet?.has(s.id) ?? false)
      const force = forced.has(s.id)
      const dim = focusSet && !focusSet.has(s.id)
      if (dim && dist > 25) continue
      const tr = isTransfer(s)
      if (!important && !tr && dist > 70) continue
      const fs = s.id === selected ? 14 : tr || important ? 12.5 : 11.5
      const weight = s.id === selected ? 700 : tr || important ? 600 : 500
      ctx.font = `${weight} ${fs}px ${FONT}`
      const wk = `${s.id}|${fs}|${weight}`
      let w = widths.current.get(wk)
      if (w == null) {
        w = ctx.measureText(s.name).width
        widths.current.set(wk, w)
      }
      const off = (tr ? 8 : 6) * scale + 3
      const h = fs + 2
      const cands: [number, number][] = [
        [p[0] + off, p[1]],
        [p[0] - off - w, p[1]],
        [p[0] - w / 2, p[1] - off - h / 2],
        [p[0] - w / 2, p[1] + off + h / 2],
      ]
      for (const [x, y] of cands) {
        const r: [number, number, number, number] = [x - 2, y - h / 2, x + w + 2, y + h / 2]
        if (r[0] < 0 || r[2] > size.width || r[1] < 0 || r[3] > size.height) continue
        if (!force && hit(...r)) continue
        put(r)
        drawnBoxes.push({ id: s.id, r })
        ctx.lineWidth = 3.5
        ctx.strokeStyle = 'rgba(255,255,255,0.95)'
        ctx.strokeText(s.name, x, y)
        ctx.fillStyle = dim ? '#b8b8b8' : s.id === selected ? '#000' : tr ? '#222' : '#555'
        ctx.fillText(s.name, x, y)
        drawn++
        break
      }
      if (drawn > 450) break
    }
  })
  return null
}

// ---------- 탭으로 역 선택 ----------
function Picker({ onSelect, boxesRef }: { onSelect: (id: string | null) => void; boxesRef: RefObject<LabelBox[]> }) {
  const gl = useThree((s) => s.gl)
  const get = useThree((s) => s.get)
  const cb = useRef(onSelect)
  useEffect(() => {
    cb.current = onSelect
  }, [onSelect])
  useEffect(() => {
    const el = gl.domElement
    // 손가락(포인터)별로 따로 추적한다. 한 번 놓친 pointerup 때문에 이후 탭이 계속 무시되지 않게, 떼는 이벤트는 window에서 받는다
    const active = new Map<number, { x: number; y: number; t: number; moved: number }>()
    let multi = false
    const v = new THREE.Vector3()
    const pick = (mx: number, my: number, touch: boolean) => {
      const { camera, size } = get()
      camera.updateMatrixWorld()
      let best: string | null = null
      let bd = touch ? 26 : 16
      for (const s of stations) {
        const [x, z] = pos.get(s.id)!
        v.set(x, 0, z).project(camera)
        if (v.z > 1) continue
        const sx = ((v.x + 1) / 2) * size.width
        const sy = ((1 - v.y) / 2) * size.height
        const d = Math.hypot(sx - mx, sy - my) - (isTransfer(s) ? 3 : 0)
        if (d < bd) {
          bd = d
          best = s.id
        }
      }
      // 역 이름을 눌러도 선택. 점을 바로 누른 경우(8px 이내)가 이름보다 우선
      const pad = touch ? 6 : 2
      for (const { id, r } of boxesRef.current ?? []) {
        const d = Math.hypot(Math.max(r[0] - mx, 0, mx - r[2]), Math.max(r[1] - my, 0, my - r[3]))
        if (d <= pad && d + 8 < bd) {
          bd = d + 8
          best = id
        }
      }
      return best
    }
    const onDown = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return
      if (active.size) multi = true
      active.set(e.pointerId, { x: e.clientX, y: e.clientY, t: e.timeStamp, moved: 0 })
    }
    const onMove = (e: PointerEvent) => {
      const d = active.get(e.pointerId)
      if (d) d.moved = Math.max(d.moved, Math.hypot(e.clientX - d.x, e.clientY - d.y))
    }
    const end = (e: PointerEvent, canTap: boolean) => {
      const d = active.get(e.pointerId)
      if (!d) return
      active.delete(e.pointerId)
      const wasMulti = multi
      if (!active.size) multi = false
      if (!canTap || wasMulti) return
      const touch = e.pointerType !== 'mouse'
      const moved = Math.max(d.moved, Math.hypot(e.clientX - d.x, e.clientY - d.y))
      // 손가락은 떼는 순간 조금 밀리므로 여유를 둔다. 시간은 이벤트 발생 시각으로 재서 화면이 바쁠 때 처리 지연으로 탭이 버려지지 않게 한다
      if (moved > (touch ? 14 : 6) || e.timeStamp - d.t > 1000) return
      // 누르는 사이 시트 등이 그 자리를 덮었으면 지도 탭이 아니다
      if (document.elementFromPoint(e.clientX, e.clientY) !== el) return
      const rect = el.getBoundingClientRect()
      cb.current(pick(e.clientX - rect.left, e.clientY - rect.top, touch))
    }
    const onUp = (e: PointerEvent) => end(e, true)
    const onCancel = (e: PointerEvent) => end(e, false)
    el.addEventListener('pointerdown', onDown)
    window.addEventListener('pointermove', onMove, true)
    window.addEventListener('pointerup', onUp, true)
    window.addEventListener('pointercancel', onCancel, true)
    return () => {
      el.removeEventListener('pointerdown', onDown)
      window.removeEventListener('pointermove', onMove, true)
      window.removeEventListener('pointerup', onUp, true)
      window.removeEventListener('pointercancel', onCancel, true)
    }
  }, [gl, get, boxesRef])
  return null
}

// ---------- 카메라 이동 ----------
type FlyAnim = { fromT: THREE.Vector3; toT: THREE.Vector3; fromP: THREE.Vector3; toP: THREE.Vector3; t: number }

function planFly(req: FlyRequest, camera: THREE.Camera, controls: unknown, vis: number): FlyAnim | null {
  if (!controls) return null
  const ctrl = controls as { target: THREE.Vector3 }
  const pts = req.ids.map((id) => pos.get(id)).filter((p): p is [number, number] => !!p)
  if (!pts.length) return null
  const minX = Math.min(...pts.map((p) => p[0]))
  const maxX = Math.max(...pts.map((p) => p[0]))
  const minZ = Math.min(...pts.map((p) => p[1]))
  const maxZ = Math.max(...pts.map((p) => p[1]))
  const toT = new THREE.Vector3((minX + maxX) / 2, 0, (minZ + maxZ) / 2)
  const cam = camera as THREE.PerspectiveCamera
  const radius = Math.hypot(maxX - minX, maxZ - minZ) / 2
  const R = radius + Math.min(0.8, radius / 2)
  const vHalf = THREE.MathUtils.degToRad(cam.fov / 2)
  const hHalf = Math.atan(Math.tan(vHalf) * cam.aspect)
  const offset = camera.position.clone().sub(ctrl.target)
  const len = offset.length()
  const want = pts.length > 1 ? THREE.MathUtils.clamp(R / Math.sin(Math.min(vHalf * vis, hHalf)), 1.2, 320) : Math.min(len, 14)
  offset.setLength(want)
  return { fromT: ctrl.target.clone(), toT, fromP: camera.position.clone(), toP: toT.clone().add(offset), t: 0 }
}

function Flyer({ fly, fit, insets }: { fly: FlyRequest | null; fit: FlyRequest | null; insets: Insets }) {
  const anim = useRef<FlyAnim | null>(null)
  const { camera, controls, invalidate, size } = useThree()
  const vis = Math.max(0.3, Math.min(1 - insets.bottom / size.height, 1 - insets.left / size.width))
  const fitNonce = fit?.nonce
  useEffect(() => {
    if (!fit) return
    anim.current = planFly(fit, camera, controls, vis)
    invalidate()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitNonce, controls])
  useEffect(() => {
    if (!fly) return
    anim.current = planFly(fly, camera, controls, vis)
    invalidate()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fly, controls])
  useFrame((_, dt) => {
    const a = anim.current
    if (!a || !controls) return
    const ctrl = controls as unknown as { target: THREE.Vector3; update: () => void }
    a.t = Math.min(1, a.t + dt / 0.7)
    const e = 1 - Math.pow(1 - a.t, 3)
    ctrl.target.lerpVectors(a.fromT, a.toT, e)
    camera.position.lerpVectors(a.fromP, a.toP, e)
    ctrl.update()
    if (a.t >= 1) anim.current = null
    invalidate()
    // 컨트롤처럼 먼저 실행해 같은 프레임의 라벨이 움직인 카메라 기준으로 그려지게 한다
  }, -1)
  return null
}

/** 시트/패널에 가려지는 영역을 빼고 화면 중심을 잡는다 */
function ViewOffset({ insets }: { insets: Insets }) {
  const { camera, size, invalidate } = useThree()
  useEffect(() => {
    const cam = camera as THREE.PerspectiveCamera
    if (insets.bottom || insets.left) cam.setViewOffset(size.width, size.height, -insets.left / 2, insets.bottom / 2, size.width, size.height)
    else cam.clearViewOffset()
    cam.updateProjectionMatrix()
    invalidate()
  }, [camera, size.width, size.height, insets.bottom, insets.left, invalidate])
  return null
}

function RouteOverlay({ route }: { route: Route }) {
  const point = (id: string): [number, number, number] => {
    const [x, z] = pos.get(id)!
    return [x, 0.02, z]
  }
  const walks = route.legs.flatMap((l) => (l.before?.kind === 'walk' ? [l.before] : []))
  if (route.finalWalk) walks.push(route.finalWalk)
  // 같은 좌표의 테두리와 색 선은 깊이 검사 없이 지도 위에 순서대로 그린다.
  return (
    <>
      {walks.map((walk) => (
        <Line
          key={walk.station}
          points={[point(walk.station), point(walk.toStation)]}
          color="#555555"
          lineWidth={4}
          dashed
          dashSize={0.018}
          gapSize={0.012}
          depthTest={false}
          depthWrite={false}
          transparent
          renderOrder={5}
        />
      ))}
      {route.legs.map((leg, i) => {
        const pts = leg.stations.map(point)
        return (
          <group key={i}>
            <Line points={pts} color="#ffffff" lineWidth={11} depthTest={false} depthWrite={false} transparent renderOrder={5} />
            <Line points={pts} color={getLine(leg.line).color} lineWidth={7} depthTest={false} depthWrite={false} transparent renderOrder={6} />
          </group>
        )
      })}
    </>
  )
}

export default function NetworkMap({ selected, route, highlightLine, fly, insets, onSelect }: Props) {
  const labelRef = useRef<HTMLCanvasElement>(null)
  const labelBoxes = useRef<LabelBox[]>([])
  const fit = useMemo<FlyRequest | null>(() => {
    if (!route) return null
    const ids = [route.from, ...route.legs.flatMap((l) => l.stations), route.to]
    return { ids, nonce: hashKey(ids.join('|')) }
  }, [route])
  const routeSet = useMemo(() => (fit ? new Set(fit.ids) : null), [fit])
  const lineSet = useMemo(() => {
    if (!highlightLine) return null
    const l = getLine(highlightLine)
    return new Set([...l.paths.flat(), ...(l.oneWayPaths ?? []).flat()])
  }, [highlightLine])
  const focusSet = routeSet ?? lineSet
  const forced = useMemo(() => new Set([selected, route?.from, route?.to].filter((x): x is string => !!x)), [selected, route])
  const order = useMemo(() => {
    const score = (s: Station) =>
      (s.id === selected ? 1000 : 0) +
      (route && (s.id === route.from || s.id === route.to) ? 900 : 0) +
      (focusSet?.has(s.id) ? 500 : 0) +
      (route?.transfers.some((t) => t.station === s.id) ? 300 : 0) +
      s.platforms.length * 20 +
      (s.exits.length > 6 ? 2 : 0)
    return [...stations].sort((a, b) => score(b) - score(a))
  }, [selected, focusSet, route])

  return (
    <div className="map-wrap">
      <Canvas
        frameloop="demand"
        dpr={[1, 2]}
        camera={{ position: [3, 40, 36], fov: 42, near: 0.1, far: 3000 }}
        gl={{ antialias: true }}
        onCreated={({ gl }) => {
          gl.setClearColor('#ffffff')
          // 셰이더 컴파일 결과를 동기로 확인하지 않는다 (배포판에서 첫 화면의 메인 스레드 멈춤 방지)
          gl.debug.checkShaderErrors = import.meta.env.DEV
        }}
      >
        <MapControls makeDefault target={[2, 0, 3]} enableDamping dampingFactor={0.14} maxPolarAngle={1.2} minDistance={1.2} maxDistance={320} zoomSpeed={1.1} />
        <Grid
          infiniteGrid
          cellSize={1}
          sectionSize={10}
          cellThickness={0.6}
          sectionThickness={0.9}
          cellColor="#f1f1f1"
          sectionColor="#e3e3e3"
          fadeDistance={260}
          fadeStrength={1.2}
          position={[0, -0.02, 0]}
        />
        {lineDraws.map((d, i) => {
          const dim = (routeSet || highlightLine) && !(highlightLine === d.line)
          return (
            <Line
              key={i}
              points={d.points}
              color={d.color}
              lineWidth={highlightLine === d.line ? 5 : getLine(d.line).kind === 'highspeed' ? 2.2 : 3.2}
              transparent
              opacity={dim ? 0.16 : 1}
              dashed={getLine(d.line).kind === 'highspeed'}
              dashSize={0.5}
              gapSize={0.25}
            />
          )
        })}
        {route && <RouteOverlay route={route} />}
        <StationPoints selected={selected} routeSet={routeSet} lineSet={lineSet} />
        <LabelPainter canvasRef={labelRef} boxesRef={labelBoxes} order={order} selected={selected} focusSet={focusSet} forced={forced} />
        <Picker onSelect={onSelect} boxesRef={labelBoxes} />
        <ViewOffset insets={insets} />
        <Flyer fly={fly} fit={fit} insets={insets} />
      </Canvas>
      <canvas ref={labelRef} className="label-layer" />
    </div>
  )
}
