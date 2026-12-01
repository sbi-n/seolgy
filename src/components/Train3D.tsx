// 단순화한 전동차 모형: 흰 차체 + 회색 외곽선, 앞유리, 창 띠, 출입문, 노선색 띠, 둥근 바퀴.
// 원점 = 레일 윗면 / 편성 중앙, +x = 진행 방향.
// 겹치는 면은 바깥쪽으로 조금씩 띄워서(z-fighting 방지) 붙인다.
//
// 성능: 부품을 하나씩 그리면 차량 한 칸에 draw call이 60개 가까이 나온다.
// 편성 전체를 재질별로 한 지오메트리로 합쳐 편성당 draw call 13개 이하로 그리고,
// 같은 노선·승강장 길이의 편성(양방향 열차)은 합친 지오메트리를 캐시에서 공유한다.
import { useFrame, useThree } from '@react-three/fiber'
import { useMemo } from 'react'
import * as THREE from 'three'
import { mergeGeometries, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { Line } from '../data/network'
import { GAP, trainSpec } from '../lib/trainSpec'

const W = 3.0 // 차체 폭
const H = 3.45 // 차체 높이
const LIFT = 1.1 // 레일 윗면 ~ 차체 바닥 (차체 바닥이 승강장 높이와 비슷하게)
const BEVEL = 0.26
const DOOR_W = 1.3
// 대차: 바퀴 반지름, 축간 거리, 레일 간격(선로 모델의 레일 위치 ±0.75와 맞춤)
const WHEEL_R = 0.42
const AXLE_HALF = 0.8
const RAIL_Z = 0.75
const STROKE = '#8f8f8f'

const mat = {
  body: new THREE.MeshLambertMaterial({ color: '#ffffff' }),
  glass: new THREE.MeshLambertMaterial({ color: '#59616b' }),
  door: new THREE.MeshLambertMaterial({ color: '#eef0f2' }),
  under: new THREE.MeshLambertMaterial({ color: '#8b9096' }),
  wheel: new THREE.MeshLambertMaterial({ color: '#5d6268' }),
  frame: new THREE.MeshLambertMaterial({ color: '#70757b' }),
  roof: new THREE.MeshLambertMaterial({ color: '#f1f2f4' }),
  lamp: new THREE.MeshBasicMaterial({ color: '#fff6dc' }),
}
type PartKey = keyof typeof mat | 'stripe'
const PART_KEYS: Exclude<PartKey, 'body'>[] = ['glass', 'door', 'stripe', 'under', 'wheel', 'frame', 'roof', 'lamp']

const edgeMat = {
  door: new THREE.LineBasicMaterial({ color: '#a9adb2' }),
  roof: new THREE.LineBasicMaterial({ color: '#c4c4c4' }),
  wheel: new THREE.LineBasicMaterial({ color: '#3f4347' }),
}
type EdgeKey = keyof typeof edgeMat
const EDGE_KEYS = Object.keys(edgeMat) as EdgeKey[]

const stripeMats = new Map<string, THREE.Material>()
function stripeMat(color: string) {
  let m = stripeMats.get(color)
  if (!m) stripeMats.set(color, (m = new THREE.MeshLambertMaterial({ color })))
  return m
}

// 차체 외곽선: 뒷면을 화면 기준 일정 두께만큼 부풀려 그리는 셸(drei Outlines와 같은 방식)
const outlineMat = new THREE.ShaderMaterial({
  side: THREE.BackSide,
  uniforms: {
    color: { value: new THREE.Color(STROKE) },
    thickness: { value: 2 },
    size: { value: new THREE.Vector2(1, 1) },
  },
  vertexShader: /* glsl */ `
    uniform float thickness;
    uniform vec2 size;
    void main() {
      vec4 clipPosition = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      vec4 clipNormal = projectionMatrix * modelViewMatrix * vec4(normal, 0.0);
      clipPosition.xy += normalize(clipNormal.xy) * thickness / size * clipPosition.w * 2.0;
      gl_Position = clipPosition;
    }`,
  fragmentShader: /* glsl */ `
    uniform vec3 color;
    void main() {
      gl_FragColor = vec4(color, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
})

/** 합치기 전 원본: uv 없는 비인덱스 지오메트리 (합칠 때 속성이 같아야 한다) */
function prep(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const out = g.index ? g.toNonIndexed() : g
  out.deleteAttribute('uv')
  return out
}
const SRC = {
  box: prep(new THREE.BoxGeometry(1, 1, 1)),
  // 바퀴(원기둥, 축이 z 방향)와 차축
  wheel: prep(new THREE.CylinderGeometry(WHEEL_R, WHEEL_R, 0.16, 24).rotateX(Math.PI / 2)),
  axle: prep(new THREE.CylinderGeometry(0.07, 0.07, RAIL_Z * 2, 8).rotateX(Math.PI / 2)),
  // 운전실 앞 모서리를 감싸는 노선색 띠 (+z 쪽 / -z 쪽)
  cornerL: prep(new THREE.CylinderGeometry(BEVEL + 0.065, BEVEL + 0.065, 0.26, 8, 1, true, 0, Math.PI / 2)),
  cornerR: prep(new THREE.CylinderGeometry(BEVEL + 0.065, BEVEL + 0.065, 0.26, 8, 1, true, Math.PI / 2, Math.PI / 2)),
}
const SRC_EDGES = {
  box: new THREE.EdgesGeometry(SRC.box),
  wheel: new THREE.EdgesGeometry(SRC.wheel, 40),
}

interface Nose {
  /** 경사 앞유리 아래/위 끝 (도형 좌표) */
  a: [number, number]
  b: [number, number]
  /** 앞면 수직부 (도형 좌표 y 범위). 고속열차는 없음 */
  face: [number, number] | null
}

/** 측면 프로파일(x: 길이, y: 높이)을 폭 방향으로 압출. 바닥 = y 0 */
function bodyGeometry(len: number, cab: boolean, highspeed: boolean): { geom: THREE.BufferGeometry; nose: Nose | null } {
  const L = len - BEVEL * 2
  const h = H - BEVEL * 2
  const x0 = -L / 2
  const x1 = L / 2
  const s = new THREE.Shape()
  let nose: Nose | null = null
  s.moveTo(x0 + 0.25, 0)
  if (!cab) {
    s.lineTo(x1 - 0.25, 0)
    s.quadraticCurveTo(x1, 0, x1, 0.25)
    s.lineTo(x1, h - 0.7)
    s.quadraticCurveTo(x1, h, x1 - 0.7, h)
  } else if (!highspeed) {
    // 일반 전동차: 아래는 수직, 위는 20° 남짓 살짝 누운 앞유리 (승합차처럼 눕히지 않는다)
    const knee = h * 0.45
    const a: [number, number] = [x1, knee]
    const b: [number, number] = [x1 - 0.5, h - 0.3]
    s.lineTo(x1 - 0.45, 0)
    s.quadraticCurveTo(x1, 0, x1, 0.45)
    s.lineTo(a[0], a[1])
    s.lineTo(b[0], b[1])
    s.quadraticCurveTo(b[0] - 0.12, h, b[0] - 0.62, h)
    nose = { a, b, face: [0.45, knee] }
  } else {
    // 고속열차: 길고 낮게 깎은 앞코
    const a: [number, number] = [x1 - 2.1, h * 0.52]
    const b: [number, number] = [x1 - 4.4, h - 0.15]
    s.lineTo(x1 - 2.6, 0)
    s.quadraticCurveTo(x1 + 0.15, 0, x1, 0.55)
    s.quadraticCurveTo(x1 - 0.5, h * 0.4, a[0], a[1])
    s.lineTo(b[0], b[1])
    s.quadraticCurveTo(b[0] - 0.4, h, b[0] - 1.2, h)
    nose = { a, b, face: null }
  }
  s.lineTo(x0 + 0.7, h)
  s.quadraticCurveTo(x0, h, x0, h - 0.7)
  s.lineTo(x0, 0.25)
  s.quadraticCurveTo(x0, 0, x0 + 0.25, 0)
  const depth = W - BEVEL * 2
  const g = new THREE.ExtrudeGeometry(s, {
    depth,
    bevelEnabled: true,
    bevelThickness: BEVEL,
    bevelSize: BEVEL,
    bevelSegments: 3,
    curveSegments: 10,
  })
  g.translate(0, BEVEL, -depth / 2)
  g.computeVertexNormals()
  return { geom: prep(g), nose }
}

interface TrainGeometry {
  body: THREE.BufferGeometry
  /** 외곽선용: 법선을 매끄럽게 한 차체 */
  hull: THREE.BufferGeometry
  parts: Partial<Record<Exclude<PartKey, 'body'>, THREE.BufferGeometry>>
  edges: Partial<Record<EdgeKey, THREE.BufferGeometry>>
}

/** 편성 전체를 재질별로 합친 지오메트리 */
function buildTrain(line: Line, platformLength: number): TrainGeometry {
  const spec = trainSpec(line, platformLength)
  const highspeed = line.kind === 'highspeed'
  const lists = new Map<string, THREE.BufferGeometry[]>()
  const push = (key: string, g: THREE.BufferGeometry) => {
    const l = lists.get(key)
    if (l) l.push(g)
    else lists.set(key, [g])
  }
  const carM = new THREE.Matrix4()
  const m = new THREE.Matrix4()
  const pos = new THREE.Vector3()
  const scl = new THREE.Vector3()
  const rot = new THREE.Quaternion()
  const eul = new THREE.Euler()
  const zAxis = new THREE.Vector3(0, 0, 1)
  /** 원본을 크기 조절하고 z축으로 rz 돌린 뒤 (x, y, z)로 옮겨 차량 좌표계에 넣는다 */
  const put = (
    key: PartKey,
    src: THREE.BufferGeometry,
    p: [number, number, number],
    s: [number, number, number] = [1, 1, 1],
    rz = 0,
    edge?: [EdgeKey, THREE.BufferGeometry],
  ) => {
    m.compose(pos.set(...p), rot.setFromAxisAngle(zAxis, rz), scl.set(...s)).premultiply(carM)
    push(key, src.clone().applyMatrix4(m))
    if (edge) push(`edge:${edge[0]}`, edge[1].clone().applyMatrix4(m))
  }
  const box = (key: PartKey, size: [number, number, number], p: [number, number, number], edge?: EdgeKey, rz = 0) =>
    put(key, SRC.box, p, size, rz, edge ? [edge, SRC_EDGES.box] : undefined)

  const bodies = new Map<string, { geom: THREE.BufferGeometry; nose: Nose | null }>()
  for (const car of spec.cars) {
    const { len, cab } = car
    carM.makeRotationFromEuler(eul.set(0, cab === -1 ? Math.PI : 0, 0)).setPosition(car.x, 0, 0)
    const bk = `${len}|${cab !== 0}`
    let bodyInfo = bodies.get(bk)
    if (!bodyInfo) bodies.set(bk, (bodyInfo = bodyGeometry(len, cab !== 0, highspeed)))
    const { geom, nose } = bodyInfo
    put('body', geom, [0, LIFT, 0])

    // 측면 배치 (운전실은 +x 쪽 기준으로 계산하고, cab = -1이면 차량을 통째로 180도 돌린다)
    const noseLen = cab === 0 ? 0 : highspeed ? 5.2 : 1.9
    const xa = -len / 2 + 0.7
    const xb = len / 2 - 0.7 - noseLen
    const doorsN = highspeed ? 1 : Math.max(2, Math.round((xb - xa) / 5.2))
    const doors = Array.from({ length: doorsN }, (_, i) => (highspeed ? xa + 1.2 : xa + ((xb - xa) * (i + 0.5)) / doorsN))
    // 일반 전동차 운전실: 옆 창 하나, 노선색 띠는 앞 모서리까지 이어서 앞면으로 돌아간다
    const metroCab = cab !== 0 && !highspeed
    const stripeEnd = metroCab ? len / 2 - BEVEL : xb
    // 노선색 띠는 출입문 앞에서 끊는다
    const stripes: { x: number; w: number }[] = []
    let from = xa
    for (const d of [...doors].sort((p, q) => p - q)) {
      const to = d - DOOR_W / 2 - 0.08
      if (to - from > 0.2) stripes.push({ x: (from + to) / 2, w: to - from })
      from = d + DOOR_W / 2 + 0.08
    }
    if (stripeEnd - from > 0.2) stripes.push({ x: (from + stripeEnd) / 2, w: stripeEnd - from })

    // 지붕 기기, 하부 기기
    box('roof', [len * 0.55, 0.2, W * 0.42], [-len * 0.05, LIFT + H + 0.06, 0], 'roof')
    box('under', [len * 0.72, 0.42, W - 0.7], [0, LIFT - 0.12, 0])
    // 대차: 둥근 바퀴 2축(좌우) + 바깥쪽 옆 프레임 + 받침(볼스터)
    for (const k of [-1, 1]) {
      const bx = k * len * 0.36
      for (const ax of [-AXLE_HALF, AXLE_HALF]) {
        for (const z of [-RAIL_Z, RAIL_Z]) put('wheel', SRC.wheel, [bx + ax, WHEEL_R, z], undefined, 0, ['wheel', SRC_EDGES.wheel])
        put('frame', SRC.axle, [bx + ax, WHEEL_R, 0])
      }
      for (const sz of [-1, 1]) box('frame', [AXLE_HALF * 2 + 0.9, 0.3, 0.12], [bx, WHEEL_R + 0.05, sz * (RAIL_Z + 0.2)])
      box('frame', [0.9, LIFT - WHEEL_R - 0.2, RAIL_Z * 2 + 0.5], [bx, (WHEEL_R + 0.2 + LIFT) / 2, 0])
    }
    // 측면: 창 띠 < 출입문 < 노선색 띠 순서로 바깥에 붙인다
    for (const sz of [-1, 1]) {
      const zs = (sz * W) / 2
      box('glass', [xb - xa, 1.05, 0.03], [(xa + xb) / 2, LIFT + 2.12, zs + sz * 0.015])
      if (metroCab) box('glass', [0.9, 1.05, 0.03], [len / 2 - 1.42, LIFT + 2.12, zs + sz * 0.015])
      for (const x of doors) box('door', [DOOR_W, 2.36, 0.04], [x, LIFT + 1.42, zs + sz * 0.035], 'door')
      for (const st of stripes) box('stripe', [st.w, 0.26, 0.03], [st.x, LIFT + 1.08, zs + sz * 0.065])
    }
    // 운전실 앞면: 앞유리 + 헤드라이트 띠를 한 장의 검은 마스크처럼, 그 아래로 노선색 띠가 옆면에서 돌아 들어온다
    if (nose) {
      const [ax, ay] = nose.a
      const [bx2, by] = nose.b
      const dx = bx2 - ax
      const dy = by - ay
      const l = Math.hypot(dx, dy)
      // 바깥(앞-위) 방향 법선. 압출 베벨만큼 표면이 밀려나 있으므로 그만큼 더 띄운다
      const off = BEVEL + 0.04
      const cx = (ax + bx2) / 2 + (dy / l) * off
      const cy = (ay + by) / 2 + (-dx / l) * off + BEVEL
      box('glass', [l * (metroCab ? 0.97 : 0.86), 0.05, W - BEVEL * 2 - (metroCab ? 0.1 : 0.3)], [cx, LIFT + cy, 0], undefined, Math.atan2(dy, dx))
    }
    if (metroCab && nose?.face) {
      const fx = len / 2
      // 헤드라이트 띠 높이 (차체 바닥 기준): 앞유리가 시작하는 꺾임 바로 아래. 위로 앞유리 아래 끝까지 올려 마스크로 잇는다
      const lampY = BEVEL + nose.face[1] - 0.17
      box('glass', [0.04, 0.5, W - BEVEL * 2 - 0.1], [fx + 0.035, LIFT + lampY + 0.08, 0])
      for (const sz of [-1, 1]) box('lamp', [0.03, 0.11, 0.52], [fx + 0.065, LIFT + lampY, sz * 0.82])
      // 노선색 띠: 앞면 + 양쪽 둥근 모서리
      box('stripe', [0.03, 0.26, W - BEVEL * 2], [fx + 0.065, LIFT + 1.08, 0])
      put('stripe', SRC.cornerL, [fx - BEVEL, LIFT + 1.08, W / 2 - BEVEL])
      put('stripe', SRC.cornerR, [fx - BEVEL, LIFT + 1.08, -(W / 2 - BEVEL)])
      // 앞 스커트
      box('under', [0.06, 0.4, W - 0.9], [fx - 0.5, LIFT - 0.14, 0])
    }
  }
  // 차량 연결부(주름막)
  carM.identity()
  for (const c of spec.cars.slice(1)) box('under', [GAP + 0.5, H - 1.0, W - 0.8], [c.x - c.len / 2 - GAP / 2, LIFT + H * 0.48, 0])

  const merged = (key: string) => {
    const l = lists.get(key)
    if (!l?.length) return undefined
    const g = mergeGeometries(l, false)
    for (const x of l) x.dispose()
    return g ?? undefined
  }
  const body = merged('body')!
  const parts: TrainGeometry['parts'] = {}
  for (const k of PART_KEYS) parts[k] = merged(k)
  const edges: TrainGeometry['edges'] = {}
  for (const k of EDGE_KEYS) edges[k] = merged(`edge:${k}`)
  for (const b of bodies.values()) b.geom.dispose()
  return { body, hull: toCreasedNormals(body, Math.PI), parts, edges }
}

// 최근에 쓴 편성 지오메트리 캐시 (역을 오갈 때 다시 만들지 않게). 밀려난 것은 GPU 버퍼를 해제한다
const CACHE_MAX = 16
const cache = new Map<string, TrainGeometry>()
function trainGeometry(line: Line, platformLength: number): TrainGeometry {
  const key = `${line.id}|${platformLength.toFixed(2)}`
  let g = cache.get(key)
  if (g) cache.delete(key)
  else g = buildTrain(line, platformLength)
  cache.set(key, g)
  while (cache.size > CACHE_MAX) {
    const [oldKey, old] = cache.entries().next().value!
    cache.delete(oldKey)
    for (const x of [old.body, old.hull, ...Object.values(old.parts), ...Object.values(old.edges)]) x?.dispose()
  }
  return g
}

/** 진행 방향(+x)으로 놓인 열차. platformLength에 맞춰 편성 길이를 정한다 */
export function DeformeTrain({ line, platformLength }: { line: Line; platformLength: number }) {
  const geo = useMemo(() => trainGeometry(line, platformLength), [line, platformLength])
  const gl = useThree((s) => s.gl)
  // 외곽선 두께는 화면 픽셀 기준이라 그리기 버퍼 크기를 알아야 한다
  useFrame(() => gl.getDrawingBufferSize(outlineMat.uniforms.size.value))
  return (
    <group>
      <mesh geometry={geo.body} material={mat.body} />
      <mesh geometry={geo.hull} material={outlineMat} />
      {PART_KEYS.map((k) => {
        const g = geo.parts[k]
        return g && <mesh key={k} geometry={g} material={k === 'stripe' ? stripeMat(line.color) : mat[k]} />
      })}
      {EDGE_KEYS.map((k) => {
        const g = geo.edges[k]
        return g && <lineSegments key={k} geometry={g} material={edgeMat[k]} />
      })}
    </group>
  )
}
