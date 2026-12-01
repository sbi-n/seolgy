import { lineOrder, stations, type Station } from '../data/network'

const CHO = ['ㄱ', 'ㄲ', 'ㄴ', 'ㄷ', 'ㄸ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅃ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅉ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ']

export function chosung(s: string): string {
  let out = ''
  for (const ch of s) {
    const code = ch.charCodeAt(0) - 0xac00
    out += code >= 0 && code < 11172 ? CHO[Math.floor(code / 588)] : ch
  }
  return out
}

const clean = (s: string) => s.replace(/\s+/g, '').replace(/[·.()]/g, '').toLowerCase()

interface Indexed {
  station: Station
  names: string[]
  cho: string[]
  en: string
}

const index: Indexed[] = stations.map((s) => {
  const names = [s.name, ...(s.sub ? [s.sub] : []), ...s.platforms.flatMap((p) => (p.localName ? [p.localName] : []))].map(clean)
  return { station: s, names, cho: names.map(chosung), en: clean(s.en ?? '') }
})

/** 역명/부역명/초성/영문 검색 */
export function searchStations(query: string, limit = 30): Station[] {
  let q = clean(query)
  if (!q) return []
  if (q.length > 1) q = q.replace(/역$/, '')
  const choOnly = /^[ㄱ-ㅎ]+$/.test(q)
  const scored: { s: Station; score: number }[] = []
  for (const it of index) {
    let score = -1
    for (const n of it.names) {
      if (n === q) score = Math.max(score, 100)
      else if (n.startsWith(q)) score = Math.max(score, 80 - n.length)
      else if (n.includes(q)) score = Math.max(score, 50 - n.length)
    }
    if (choOnly) {
      for (const c of it.cho) {
        if (c.startsWith(q)) score = Math.max(score, 70 - c.length)
        else if (c.includes(q)) score = Math.max(score, 40 - c.length)
      }
    }
    if (score < 0 && /^[a-z0-9-]+$/.test(q) && it.en.includes(q)) score = it.en.startsWith(q) ? 60 : 30
    if (score >= 0) scored.push({ s: it.station, score: score + Math.min(it.station.platforms.length, 4) })
  }
  scored.sort(
    (a, b) =>
      b.score - a.score ||
      (lineOrder.get(a.s.platforms[0].line) ?? 0) - (lineOrder.get(b.s.platforms[0].line) ?? 0) ||
      a.s.name.localeCompare(b.s.name, 'ko'),
  )
  return scored.slice(0, limit).map((x) => x.s)
}
