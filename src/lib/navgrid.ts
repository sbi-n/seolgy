// 한 층의 걸을 수 있는 바닥을 격자로 만들어 A*로 길을 찾는다.
// 바닥 = 회전된 직사각형들의 합, 장애물 = 계단 개구부·엘리베이터 등.

export type P2 = [number, number]

/** 회전된 직사각형: 중심 c, 길이 방향 단위벡터 u, 반길이 hl, 반폭 hw (폭 방향 v = (-u.z, u.x)) */
export interface ORect {
  c: P2
  u: P2
  hl: number
  hw: number
}

export function rectLocal(r: ORect, x: number, z: number): P2 {
  const dx = x - r.c[0]
  const dz = z - r.c[1]
  return [dx * r.u[0] + dz * r.u[1], -dx * r.u[1] + dz * r.u[0]]
}

export function inRect(r: ORect, x: number, z: number, pad = 0): boolean {
  const [a, b] = rectLocal(r, x, z)
  return Math.abs(a) <= r.hl + pad && Math.abs(b) <= r.hw + pad
}

export function rectPoint(r: ORect, a: number, b: number): P2 {
  return [r.c[0] + r.u[0] * a - r.u[1] * b, r.c[1] + r.u[1] * a + r.u[0] * b]
}

export function rectCorners(r: ORect, pad = 0): P2[] {
  const hl = r.hl + pad
  const hw = r.hw + pad
  return [rectPoint(r, -hl, -hw), rectPoint(r, hl, -hw), rectPoint(r, hl, hw), rectPoint(r, -hl, hw)]
}

/** 직사각형 위(경계 포함)에서 p에 가장 가까운 점 */
export function nearestInRect(r: ORect, p: P2): P2 {
  const [a, b] = rectLocal(r, p[0], p[1])
  return rectPoint(r, Math.max(-r.hl, Math.min(r.hl, a)), Math.max(-r.hw, Math.min(r.hw, b)))
}

/** 두 점을 잇는 띠 모양 직사각형 */
export function segmentRect(a: P2, b: P2, hw: number, extend = 0): ORect {
  const dx = b[0] - a[0]
  const dz = b[1] - a[1]
  const l = Math.hypot(dx, dz) || 1e-6
  return { c: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], u: [dx / l, dz / l], hl: l / 2 + extend, hw }
}

/** 분리축 검사로 두 직사각형이 겹치는지 */
export function rectsOverlap(a: ORect, b: ORect): boolean {
  const ca = rectCorners(a)
  const cb = rectCorners(b)
  const axes: P2[] = [a.u, [-a.u[1], a.u[0]], b.u, [-b.u[1], b.u[0]]]
  for (const ax of axes) {
    const pa = ca.map((p) => p[0] * ax[0] + p[1] * ax[1])
    const pb = cb.map((p) => p[0] * ax[0] + p[1] * ax[1])
    if (Math.max(...pa) < Math.min(...pb) || Math.max(...pb) < Math.min(...pa)) return false
  }
  return true
}

const SQ2 = Math.SQRT2

export class NavGrid {
  readonly x0: number
  readonly z0: number
  readonly nx: number
  readonly nz: number
  readonly cell: number
  readonly walk: Uint8Array

  private constructor(x0: number, z0: number, nx: number, nz: number, cell: number, walk: Uint8Array) {
    this.x0 = x0
    this.z0 = z0
    this.nx = nx
    this.nz = nz
    this.cell = cell
    this.walk = walk
  }

  static build(pieces: ORect[], obstacles: { r: ORect; pad: number }[], cell = 1): NavGrid | null {
    if (!pieces.length) return null
    let minX = Infinity
    let minZ = Infinity
    let maxX = -Infinity
    let maxZ = -Infinity
    for (const p of pieces)
      for (const [x, z] of rectCorners(p)) {
        minX = Math.min(minX, x)
        minZ = Math.min(minZ, z)
        maxX = Math.max(maxX, x)
        maxZ = Math.max(maxZ, z)
      }
    const x0 = minX - cell
    const z0 = minZ - cell
    const nx = Math.ceil((maxX - minX) / cell) + 3
    const nz = Math.ceil((maxZ - minZ) / cell) + 3
    const walk = new Uint8Array(nx * nz)
    const fill = (r: ORect, pad: number, value: number) => {
      const cs = rectCorners(r, pad)
      const i0 = Math.max(0, Math.floor((Math.min(...cs.map((c) => c[0])) - x0) / cell))
      const i1 = Math.min(nx - 1, Math.ceil((Math.max(...cs.map((c) => c[0])) - x0) / cell))
      const j0 = Math.max(0, Math.floor((Math.min(...cs.map((c) => c[1])) - z0) / cell))
      const j1 = Math.min(nz - 1, Math.ceil((Math.max(...cs.map((c) => c[1])) - z0) / cell))
      for (let j = j0; j <= j1; j++)
        for (let i = i0; i <= i1; i++) {
          if (inRect(r, x0 + (i + 0.5) * cell, z0 + (j + 0.5) * cell, pad)) walk[j * nx + i] = value
        }
    }
    for (const p of pieces) fill(p, -0.15, 1)
    for (const o of obstacles) fill(o.r, o.pad, 0)
    return new NavGrid(x0, z0, nx, nz, cell, walk)
  }

  private cellOf(x: number, z: number): [number, number] {
    return [Math.floor((x - this.x0) / this.cell), Math.floor((z - this.z0) / this.cell)]
  }

  private ok(i: number, j: number) {
    return i >= 0 && j >= 0 && i < this.nx && j < this.nz && this.walk[j * this.nx + i] === 1
  }

  isWalkable(x: number, z: number) {
    const [i, j] = this.cellOf(x, z)
    return this.ok(i, j)
  }

  private snap(x: number, z: number): [number, number] | null {
    const [ci, cj] = this.cellOf(x, z)
    if (this.ok(ci, cj)) return [ci, cj]
    for (let r = 1; r <= 8; r++) {
      let best: [number, number] | null = null
      let bd = Infinity
      for (let dj = -r; dj <= r; dj++)
        for (let di = -r; di <= r; di++) {
          if (Math.max(Math.abs(di), Math.abs(dj)) !== r || !this.ok(ci + di, cj + dj)) continue
          const d = di * di + dj * dj
          if (d < bd) {
            bd = d
            best = [ci + di, cj + dj]
          }
        }
      if (best) return best
    }
    return null
  }

  private center(i: number, j: number): P2 {
    return [this.x0 + (i + 0.5) * this.cell, this.z0 + (j + 0.5) * this.cell]
  }

  /** 두 점 사이가 막힘 없이 걸을 수 있는지 */
  clear(a: P2, b: P2): boolean {
    const d = Math.hypot(b[0] - a[0], b[1] - a[1])
    const n = Math.max(1, Math.ceil(d / (this.cell * 0.35)))
    for (let k = 0; k <= n; k++) {
      const t = k / n
      if (!this.isWalkable(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)) return false
    }
    return true
  }

  /** A* 후 직선화한 경유점 목록 (시작·끝 포함). 길이 없으면 null */
  path(a: P2, b: P2): P2[] | null {
    const s = this.snap(a[0], a[1])
    const g = this.snap(b[0], b[1])
    if (!s || !g) return null
    const { nx, nz } = this
    const N = nx * nz
    const start = s[1] * nx + s[0]
    const goal = g[1] * nx + g[0]
    const gs = new Float32Array(N).fill(Infinity)
    const came = new Int32Array(N).fill(-1)
    const closed = new Uint8Array(N)
    const heap: number[] = []
    const fs: number[] = []
    const push = (idx: number, f: number) => {
      heap.push(idx)
      fs.push(f)
      let i = heap.length - 1
      while (i > 0) {
        const p = (i - 1) >> 1
        if (fs[p] <= fs[i]) break
        ;[heap[p], heap[i]] = [heap[i], heap[p]]
        ;[fs[p], fs[i]] = [fs[i], fs[p]]
        i = p
      }
    }
    const pop = (): number => {
      const top = heap[0]
      const lh = heap.pop()!
      const lf = fs.pop()!
      if (heap.length) {
        heap[0] = lh
        fs[0] = lf
        let i = 0
        for (;;) {
          const l = i * 2 + 1
          const r = l + 1
          let m = i
          if (l < heap.length && fs[l] < fs[m]) m = l
          if (r < heap.length && fs[r] < fs[m]) m = r
          if (m === i) break
          ;[heap[m], heap[i]] = [heap[i], heap[m]]
          ;[fs[m], fs[i]] = [fs[i], fs[m]]
          i = m
        }
      }
      return top
    }
    const h = (idx: number) => {
      const dx = Math.abs((idx % nx) - g[0])
      const dz = Math.abs(Math.floor(idx / nx) - g[1])
      return Math.max(dx, dz) + (SQ2 - 1) * Math.min(dx, dz)
    }
    gs[start] = 0
    push(start, h(start))
    let found = false
    while (heap.length) {
      const cur = pop()
      if (closed[cur]) continue
      if (cur === goal) {
        found = true
        break
      }
      closed[cur] = 1
      const ci = cur % nx
      const cj = Math.floor(cur / nx)
      for (let dj = -1; dj <= 1; dj++)
        for (let di = -1; di <= 1; di++) {
          if (!di && !dj) continue
          const ni = ci + di
          const nj = cj + dj
          if (!this.ok(ni, nj)) continue
          // 대각선은 모서리를 깎지 않을 때만
          if (di && dj && (!this.ok(ci + di, cj) || !this.ok(ci, cj + dj))) continue
          const n = nj * nx + ni
          if (closed[n]) continue
          const ng = gs[cur] + (di && dj ? SQ2 : 1)
          if (ng < gs[n]) {
            gs[n] = ng
            came[n] = cur
            push(n, ng + h(n))
          }
        }
    }
    if (!found) return null
    const cells: P2[] = []
    for (let k = goal; k !== -1; k = came[k]) cells.unshift(this.center(k % nx, Math.floor(k / nx)))
    // 실제 시작/끝 좌표를 붙이고 시야가 트이는 점만 남긴다
    const pts: P2[] = [a, ...cells.slice(1, -1), b]
    const out: P2[] = [a]
    let i = 0
    while (i < pts.length - 1) {
      let j = pts.length - 1
      while (j > i + 1 && !this.clear(pts[i], pts[j])) j--
      out.push(pts[j])
      i = j
    }
    return out
  }
}
