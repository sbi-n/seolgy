// 3D 좌표에 붙는 DOM 라벨. 라벨마다 React 루트를 만들지 않고,
// 한 오버레이 안의 요소들을 매 프레임 투영 위치로 옮긴다. 겹치면 우선순위가 낮은 라벨을 숨긴다.
import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import * as THREE from 'three'

export interface Anchor {
  id: string
  pos: [number, number, number]
  node: ReactNode
  /** 클수록 먼저 배치. 1000 이상은 겹쳐도 항상 표시 */
  priority: number
}

export interface AnchorRegistry {
  els: Map<string, HTMLElement>
}

/** 요소별로 마지막에 쓴 값 (같으면 DOM에 다시 쓰지 않는다) */
interface Written {
  visible: boolean
  transform: string
  z: string
}

/** Canvas 안에서 사용 */
export function AnchorProjector({ anchors, registry }: { anchors: Anchor[]; registry: AnchorRegistry }) {
  const v = useMemo(() => new THREE.Vector3(), [])
  const ordered = useMemo(() => [...anchors].sort((a, b) => b.priority - a.priority), [anchors])
  // 라벨 크기는 내용이 바뀔 때만 다시 잰다. 매 프레임 offsetWidth를 읽으면, 앞 라벨에 쓴 transform 때문에
  // 라벨마다 스타일 계산이 강제로 다시 돌아 휴대폰에서 끊긴다(layout thrashing)
  const cache = useRef<{ sizes: WeakMap<HTMLElement, [number, number]>; written: WeakMap<HTMLElement, Written>; ro: ResizeObserver | null } | null>(null)
  useEffect(
    () => () => {
      cache.current?.ro?.disconnect()
      cache.current = null
    },
    [],
  )
  useFrame(({ camera, size }) => {
    if (!cache.current) {
      const sizes = new WeakMap<HTMLElement, [number, number]>()
      const ro =
        typeof ResizeObserver === 'undefined'
          ? null
          : new ResizeObserver((entries) => {
              for (const e of entries) {
                const el = e.target as HTMLElement
                sizes.set(el, [el.offsetWidth, el.offsetHeight])
              }
            })
      cache.current = { sizes, written: new WeakMap(), ro }
    }
    const { sizes, written, ro } = cache.current
    // 카메라 행렬은 렌더할 때 갱신되므로, 이번 프레임에 움직인 카메라로 투영하려면 먼저 갱신한다 (라벨이 한 프레임 늦게 따라오지 않게)
    camera.updateMatrixWorld()
    // 1) 읽기: 아직 크기를 모르는 라벨만 (쓰기 전에 몰아서)
    for (const a of ordered) {
      const el = registry.els.get(a.id)
      if (el && !sizes.has(el)) {
        sizes.set(el, [el.offsetWidth, el.offsetHeight])
        ro?.observe(el)
      }
    }
    // 2) 배치 계산 + 바뀐 값만 쓰기
    const placed: [number, number, number, number][] = []
    for (const a of ordered) {
      const el = registry.els.get(a.id)
      if (!el) continue
      v.set(a.pos[0], a.pos[1], a.pos[2]).project(camera)
      let visible = v.z < 1 && v.x > -1.2 && v.x < 1.2 && v.y > -1.2 && v.y < 1.2
      const x = ((v.x + 1) / 2) * size.width
      const y = ((1 - v.y) / 2) * size.height
      if (visible) {
        const [ow, oh] = sizes.get(el) ?? [0, 0]
        const w = ow / 2 + 2
        const h = oh / 2 + 2
        const r: [number, number, number, number] = [x - w, y - h, x + w, y + h]
        const overlaps = placed.some((p) => r[0] < p[2] && r[2] > p[0] && r[1] < p[3] && r[3] > p[1])
        if (overlaps && a.priority < 1000) visible = false
        else placed.push(r)
      }
      let prev = written.get(el)
      if (!prev) written.set(el, (prev = { visible: false, transform: '', z: '' }))
      if (prev.visible !== visible) {
        el.style.visibility = visible ? 'visible' : 'hidden'
        prev.visible = visible
      }
      if (!visible) continue
      const transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`
      if (prev.transform !== transform) {
        el.style.transform = transform
        prev.transform = transform
      }
      const z = String(Math.round(a.priority * 10 + (1 - v.z) * 1000))
      if (prev.z !== z) {
        el.style.zIndex = z
        prev.z = z
      }
    }
  })
  return null
}

/** Canvas 밖(형제)에서 사용 */
export function AnchorLayer({ anchors, registry }: { anchors: Anchor[]; registry: AnchorRegistry }) {
  return (
    <div className="anchor-layer">
      {anchors.map((a) => (
        <div
          key={a.id}
          className="anchor"
          style={{ visibility: 'hidden' }}
          ref={(el) => {
            if (el) registry.els.set(a.id, el)
            else registry.els.delete(a.id)
          }}
        >
          {a.node}
        </div>
      ))}
    </div>
  )
}
