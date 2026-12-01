// 열차 편성: 승강장 길이에 맞춘 길이를 실제 차량 비율(폭의 약 7배)로 나눈다.
// 역 모형은 가로만 0.45배로 줄였기 때문에, 실제 칸 수대로 자르면 차량이 짧고 통통해진다.
import type { Line } from '../data/network'

export const GAP = 0.35 // 차량 사이 간격
const CAR = 21 // 목표 차량 길이

export interface CarSpec {
  x: number
  len: number
  /** 0: 객차, 1: 앞(+x)이 운전실, -1: 뒤(-x)가 운전실 */
  cab: 0 | 1 | -1
}

export function trainSpec(line: Line, platformLength: number): { cars: CarSpec[]; length: number } {
  const total = platformLength * 0.94
  const n = Math.max(line.kind === 'light' ? 2 : 3, Math.round(total / CAR))
  const len = (total - (n - 1) * GAP) / n
  const cars: CarSpec[] = []
  for (let i = 0; i < n; i++) {
    const x = -total / 2 + len / 2 + i * (len + GAP)
    cars.push({ x, len, cab: i === n - 1 ? 1 : i === 0 ? -1 : 0 })
  }
  return { cars, length: total }
}
