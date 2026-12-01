// 좌표 변환. 지도 단위: 1 = 1km, x = 동쪽, z = 남쪽
export const ORIGIN = { lat: 37.5547, lng: 126.9707 } // 서울역 부근

const DEG = Math.PI / 180
const KX = 111.32 * Math.cos(ORIGIN.lat * DEG)
const KZ = 110.574

// 수도권 밖(KTX 원거리 역)은 로그 스케일로 당겨서 한 화면에 들어오게 한다
const R0 = 42
const K = 26

export function project(lat: number, lng: number): [number, number] {
  let x = (lng - ORIGIN.lng) * KX
  let z = (ORIGIN.lat - lat) * KZ
  const r = Math.hypot(x, z)
  if (r > R0) {
    const r2 = R0 + K * Math.log(1 + (r - R0) / K)
    x *= r2 / r
    z *= r2 / r
  }
  return [x, z]
}

/** 두 좌표 사이 거리(m) */
export function distM(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const dLat = (b.lat - a.lat) * DEG
  const dLng = (b.lng - a.lng) * DEG
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * DEG) * Math.cos(b.lat * DEG) * Math.sin(dLng / 2) ** 2
  return 2 * 6371000 * Math.asin(Math.sqrt(x))
}

/** origin 기준 로컬 미터 좌표 [동, 남] */
export function localMeters(origin: { lat: number; lng: number }, p: { lat: number; lng: number }): [number, number] {
  const x = (p.lng - origin.lng) * 111320 * Math.cos(origin.lat * DEG)
  const z = (origin.lat - p.lat) * 110574
  return [x, z]
}
