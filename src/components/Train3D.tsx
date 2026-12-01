// 단순화한 전동차 모형: 흰 차체 + 회색 외곽선, 경사 앞유리, 연속 창 띠, 출입문 선, 노선색 띠.
// 원점 = 레일 윗면 / 편성 중앙, +x = 진행 방향.
// 겹치는 면은 바깥쪽으로 조금씩 띄워서(z-fighting 방지) 붙인다.
import { Edges, Outlines } from '@react-three/drei'
import { useMemo } from 'react'
import * as THREE from 'three'
import type { Line } from '../data/network'
import { GAP, trainSpec, type CarSpec } from '../lib/trainSpec'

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

// 바퀴(원기둥, 축이 z 방향)와 차축
const geoWheel = new THREE.CylinderGeometry(WHEEL_R, WHEEL_R, 0.16, 24).rotateX(Math.PI / 2)
const geoAxle = new THREE.CylinderGeometry(0.07, 0.07, RAIL_Z * 2, 8).rotateX(Math.PI / 2)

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
  return { geom: g, nose }
}

function Car({ spec, line, lineMat }: { spec: CarSpec; line: Line; lineMat: THREE.Material }) {
  const { len, cab } = spec
  const highspeed = line.kind === 'highspeed'
  const { geom, nose } = useMemo(() => bodyGeometry(len, cab !== 0, highspeed), [len, cab, highspeed])

  // 측면 배치 (운전실은 +x 쪽 기준으로 계산하고, cab = -1이면 차량을 통째로 180도 돌린다)
  const side = useMemo(() => {
    const noseLen = cab === 0 ? 0 : highspeed ? 5.2 : 1.9
    const xa = -len / 2 + 0.7
    const xb = len / 2 - 0.7 - noseLen
    // 일반 전동차 운전실: 옆 창 하나, 노선색 띠는 앞 모서리까지 이어서 앞면으로 돌아간다
    const metroCab = cab !== 0 && !highspeed
    const stripeEnd = metroCab ? len / 2 - BEVEL : xb
    const cabWin = metroCab ? { x: len / 2 - 1.42, w: 0.9 } : null
    const doorsN = highspeed ? 1 : Math.max(2, Math.round((xb - xa) / 5.2))
    const doors = Array.from({ length: doorsN }, (_, i) => (highspeed ? xa + 1.2 : xa + ((xb - xa) * (i + 0.5)) / doorsN))
    // 노선색 띠는 출입문 앞에서 끊는다
    const stripes: { x: number; w: number }[] = []
    let from = xa
    for (const d of [...doors].sort((p, q) => p - q)) {
      const to = d - DOOR_W / 2 - 0.08
      if (to - from > 0.2) stripes.push({ x: (from + to) / 2, w: to - from })
      from = d + DOOR_W / 2 + 0.08
    }
    if (stripeEnd - from > 0.2) stripes.push({ x: (from + stripeEnd) / 2, w: stripeEnd - from })
    return { xa, xb, doors, stripes, cabWin, metroCab }
  }, [len, cab, highspeed])

  const visor = useMemo(() => {
    if (!nose) return null
    const [ax, ay] = nose.a
    const [bx, by] = nose.b
    const dx = bx - ax
    const dy = by - ay
    const l = Math.hypot(dx, dy)
    // 바깥(앞-위) 방향 법선. 압출 베벨만큼 표면이 밀려나 있으므로 그만큼 더 띄운다
    const nx = dy / l
    const ny = -dx / l
    const off = BEVEL + 0.04
    return { cx: (ax + bx) / 2 + nx * off, cy: (ay + by) / 2 + ny * off + BEVEL, ang: Math.atan2(dy, dx), l }
  }, [nose])

  const bandW = side.xb - side.xa
  const zs = W / 2
  // 헤드라이트 띠 높이 (차체 바닥 기준): 앞유리가 시작하는 꺾임 바로 아래
  const lampY = nose?.face ? BEVEL + nose.face[1] - 0.17 : 0
  return (
    <group position={[spec.x, 0, 0]} rotation={[0, cab === -1 ? Math.PI : 0, 0]}>
      <mesh geometry={geom} material={mat.body} position={[0, LIFT, 0]}>
        <Outlines thickness={2} color={STROKE} />
      </mesh>
      {/* 지붕 기기, 하부 기기, 대차 */}
      <mesh material={mat.roof} position={[-len * 0.05, LIFT + H + 0.06, 0]}>
        <boxGeometry args={[len * 0.55, 0.2, W * 0.42]} />
        <Edges color="#c4c4c4" />
      </mesh>
      <mesh material={mat.under} position={[0, LIFT - 0.12, 0]}>
        <boxGeometry args={[len * 0.72, 0.42, W - 0.7]} />
      </mesh>
      {/* 대차: 둥근 바퀴 2축(좌우) + 바깥쪽 옆 프레임 */}
      {[-1, 1].map((k) => (
        <group key={k} position={[k * len * 0.36, 0, 0]}>
          {[-AXLE_HALF, AXLE_HALF].map((ax) => (
            <group key={ax} position={[ax, WHEEL_R, 0]}>
              {[-RAIL_Z, RAIL_Z].map((z) => (
                <mesh key={z} geometry={geoWheel} material={mat.wheel} position={[0, 0, z]}>
                  <Edges color="#3f4347" threshold={40} />
                </mesh>
              ))}
              <mesh geometry={geoAxle} material={mat.frame} />
            </group>
          ))}
          {[-1, 1].map((sz) => (
            <mesh key={sz} material={mat.frame} position={[0, WHEEL_R + 0.05, sz * (RAIL_Z + 0.2)]}>
              <boxGeometry args={[AXLE_HALF * 2 + 0.9, 0.3, 0.12]} />
            </mesh>
          ))}
          {/* 받침(볼스터): 대차 프레임과 차체 바닥을 잇는다 */}
          <mesh material={mat.frame} position={[0, (WHEEL_R + 0.2 + LIFT) / 2, 0]}>
            <boxGeometry args={[0.9, LIFT - WHEEL_R - 0.2, RAIL_Z * 2 + 0.5]} />
          </mesh>
        </group>
      ))}
      {/* 측면: 창 띠 < 출입문 < 노선색 띠 순서로 바깥에 붙인다 */}
      {[-1, 1].map((sz) => (
        <group key={sz} position={[0, LIFT, sz * zs]}>
          <mesh material={mat.glass} position={[(side.xa + side.xb) / 2, 2.12, sz * 0.015]}>
            <boxGeometry args={[bandW, 1.05, 0.03]} />
          </mesh>
          {side.doors.map((x, i) => (
            <mesh key={i} material={mat.door} position={[x, 1.42, sz * 0.035]}>
              <boxGeometry args={[DOOR_W, 2.36, 0.04]} />
              <Edges color="#a9adb2" />
            </mesh>
          ))}
          {side.cabWin && (
            <mesh material={mat.glass} position={[side.cabWin.x, 2.12, sz * 0.015]}>
              <boxGeometry args={[side.cabWin.w, 1.05, 0.03]} />
            </mesh>
          )}
          {side.stripes.map((st, i) => (
            <mesh key={i} material={lineMat} position={[st.x, 1.08, sz * 0.065]}>
              <boxGeometry args={[st.w, 0.26, 0.03]} />
            </mesh>
          ))}
        </group>
      ))}
      {/* 운전실 앞면: 앞유리 + 헤드라이트 띠를 한 장의 검은 마스크처럼, 그 아래로 노선색 띠가 옆면에서 돌아 들어온다 */}
      {visor && (
        <mesh material={mat.glass} position={[visor.cx, LIFT + visor.cy, 0]} rotation={[0, 0, visor.ang]}>
          <boxGeometry args={[visor.l * (side.metroCab ? 0.97 : 0.86), 0.05, W - BEVEL * 2 - (side.metroCab ? 0.1 : 0.3)]} />
        </mesh>
      )}
      {side.metroCab && nose?.face && (
        <group position={[len / 2, LIFT, 0]}>
          {/* 헤드라이트 띠: 위로 앞유리 아래 끝까지 올려 한 장의 마스크로 잇는다 */}
          <mesh material={mat.glass} position={[0.035, lampY + 0.08, 0]}>
            <boxGeometry args={[0.04, 0.5, W - BEVEL * 2 - 0.1]} />
          </mesh>
          {[-1, 1].map((sz) => (
            <mesh key={sz} material={mat.lamp} position={[0.065, lampY, sz * 0.82]}>
              <boxGeometry args={[0.03, 0.11, 0.52]} />
            </mesh>
          ))}
          {/* 노선색 띠: 앞면 + 양쪽 둥근 모서리 */}
          <mesh material={lineMat} position={[0.065, 1.08, 0]}>
            <boxGeometry args={[0.03, 0.26, W - BEVEL * 2]} />
          </mesh>
          {[-1, 1].map((sz) => (
            <mesh key={sz} material={lineMat} position={[-BEVEL, 1.08, sz * (W / 2 - BEVEL)]}>
              <cylinderGeometry args={[BEVEL + 0.065, BEVEL + 0.065, 0.26, 8, 1, true, sz === 1 ? 0 : Math.PI / 2, Math.PI / 2]} />
            </mesh>
          ))}
          {/* 앞 스커트 */}
          <mesh material={mat.under} position={[-0.5, -0.14, 0]}>
            <boxGeometry args={[0.06, 0.4, W - 0.9]} />
          </mesh>
        </group>
      )}
    </group>
  )
}

/** 진행 방향(+x)으로 놓인 열차. platformLength에 맞춰 편성 길이를 정한다 */
export function DeformeTrain({ line, platformLength }: { line: Line; platformLength: number }) {
  const spec = useMemo(() => trainSpec(line, platformLength), [line, platformLength])
  const lineMat = useMemo(() => new THREE.MeshLambertMaterial({ color: line.color }), [line.color])
  return (
    <group>
      {spec.cars.map((c, i) => (
        <Car key={i} spec={c} line={line} lineMat={lineMat} />
      ))}
      {/* 차량 연결부(주름막) */}
      {spec.cars.slice(1).map((c, i) => (
        <mesh key={i} material={mat.under} position={[c.x - c.len / 2 - GAP / 2, LIFT + H * 0.48, 0]}>
          <boxGeometry args={[GAP + 0.5, H - 1.0, W - 0.8]} />
        </mesh>
      ))}
    </group>
  )
}
