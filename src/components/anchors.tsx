// 3D 좌표에 붙는 DOM 라벨. 라벨마다 React 루트를 만들지 않고,
// 한 오버레이 안의 요소들을 매 프레임 투영 위치로 옮긴다. 겹치면 우선순위가 낮은 라벨을 숨긴다.
import { useFrame } from '@react-three/fiber'
import { useMemo, type ReactNode } from 'react'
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

/** Canvas 안에서 사용 */
export function AnchorProjector({ anchors, registry }: { anchors: Anchor[]; registry: AnchorRegistry }) {
  const v = useMemo(() => new THREE.Vector3(), [])
  const ordered = useMemo(() => [...anchors].sort((a, b) => b.priority - a.priority), [anchors])
  useFrame(({ camera, size }) => {
    const placed: [number, number, number, number][] = []
    for (const a of ordered) {
      const el = registry.els.get(a.id)
      if (!el) continue
      v.set(a.pos[0], a.pos[1], a.pos[2]).project(camera)
      let visible = v.z < 1 && v.x > -1.2 && v.x < 1.2 && v.y > -1.2 && v.y < 1.2
      const x = ((v.x + 1) / 2) * size.width
      const y = ((1 - v.y) / 2) * size.height
      if (visible) {
        const w = el.offsetWidth / 2 + 2
        const h = el.offsetHeight / 2 + 2
        const r: [number, number, number, number] = [x - w, y - h, x + w, y + h]
        const overlaps = placed.some((p) => r[0] < p[2] && r[2] > p[0] && r[1] < p[3] && r[3] > p[1])
        if (overlaps && a.priority < 1000) visible = false
        else placed.push(r)
      }
      if (!visible) {
        el.style.visibility = 'hidden'
        continue
      }
      el.style.visibility = 'visible'
      el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`
      el.style.zIndex = String(Math.round(a.priority * 10 + (1 - v.z) * 1000))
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
