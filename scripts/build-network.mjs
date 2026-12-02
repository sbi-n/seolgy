// OSM 원본(JSON) -> src/data/network.json
// 사용법: node scripts/build-network.mjs <osm-dir> <out-file>
//   <osm-dir> 에는 overpass.mjs 로 받은 routes_full.json, stations.json, entrances.json, ktx.json 이 있어야 한다.
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { LINES, SAME_STATION, SEPARATE_STATIONS, WALK_LINKS, NAME_ALIASES, FALLBACK_COORDS, SUB_NAMES, STRUCTURE_OVERRIDES, DEPTH_NAME_FIX } from './lines.mjs'

const [, , osmDir, outFile] = process.argv
if (!osmDir || !outFile) {
  console.error('usage: node scripts/build-network.mjs <osm-dir> <out-file>')
  process.exit(1)
}
const load = async (f) => JSON.parse(await readFile(path.join(osmDir, f), 'utf8')).elements

const routesEls = await load('routes_full.json')
const stationEls = [...(await load('stations.json')), ...(await load('ktx.json'))].filter(
  (e) => e.tags?.name && e.lat < 38.5 && e.lon > 124.5,
)
const entranceEls = await load('entrances.json')

// ---------- 유틸 ----------
/** 따옴표 필드를 지원하는 CSV 파서 */
function parseCsv(text) {
  const rows = []
  let row = []
  let field = ''
  let q = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++ } else q = false
      } else field += c
    } else if (c === '"') q = true
    else if (c === ',') { row.push(field); field = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(field); rows.push(row); row = []; field = ''
    } else field += c
  }
  if (field || row.length) { row.push(field); rows.push(row) }
  return rows.filter((r) => r.length > 1)
}
const norm = (name) =>
  String(name)
    .replace(/\s*\(.*?\)\s*/g, '')
    .replace(/\s+/g, '')
    .replace(/·/g, '·')
    .replace(/역$/, '')
const R = 6371000
const toRad = (d) => (d * Math.PI) / 180
function dist(a, b) {
  const dLat = toRad(b.lat - a.lat)
  const dLng = toRad(b.lng - a.lng)
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(x))
}
function bearing(a, b) {
  const y = Math.sin(toRad(b.lng - a.lng)) * Math.cos(toRad(b.lat))
  const x =
    Math.cos(toRad(a.lat)) * Math.sin(toRad(b.lat)) -
    Math.sin(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.cos(toRad(b.lng - a.lng))
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360
}
const round = (v, d = 6) => Math.round(v * 10 ** d) / 10 ** d
const keysFor = (display) => {
  const list = NAME_ALIASES[display] ?? [display]
  return new Set(list.map(norm).concat(norm(display)))
}

// ---------- OSM 인덱스 ----------
const nodes = new Map()
const ways = []
const rels = []
for (const e of routesEls) {
  if (e.type === 'node') nodes.set(e.id, e)
  else if (e.type === 'way') ways.push(e)
  else if (e.type === 'relation') rels.push(e)
}
const waysByNode = new Map()
for (const w of ways) for (const n of w.nodes) {
  if (!waysByNode.has(n)) waysByNode.set(n, [])
  waysByNode.get(n).push(w)
}
const stationNodes = stationEls.map((e) => ({ id: e.id, lat: e.lat, lng: e.lon, tags: e.tags, key: norm(e.tags.name) }))

function nearestStationNode(p, maxM = 400) {
  let best = null
  let bd = maxM
  for (const s of stationNodes) {
    const d = dist(p, s)
    if (d < bd) { bd = d; best = s }
  }
  return best
}

// 노선 ref/이름 -> 우리 노선 id
function relLineId(r) {
  const t = r.tags
  const n = t.name ?? ''
  const ref = t.ref ?? ''
  if (/광역급행철도 A|GTX-A/.test(n)) return 'GTXA'
  if (/SRT/.test(n)) return 'SRT'
  if (/KTX/.test(n)) return 'KTX'
  if (/인천 도시철도 1호선/.test(n)) return 'I1'
  if (/인천 도시철도 2호선/.test(n)) return 'I2'
  const m = n.match(/(\d)호선/)
  if (m && /(서울|수도권)/.test(n)) return m[1]
  if (/경의/.test(n)) return 'K'
  if (/공항철도/.test(n)) return 'A'
  if (/경춘/.test(n)) return 'G'
  if (/수인|분당/.test(n) && !/신분당/.test(n)) return 'SB'
  if (/신분당/.test(n)) return 'S'
  if (/경강/.test(n)) return 'KK'
  if (/서해선/.test(n)) return 'WS'
  if (/우이신설/.test(n)) return 'UI'
  if (/신림선/.test(n)) return 'SL'
  if (/골드라인/.test(n)) return 'GF'
  if (/의정부경전철/.test(n)) return 'U'
  if (/용인 경전철/.test(n)) return 'EV'
  return ref || null
}

// 노선별 정차 노드(이름 key -> [{lat,lng,nodeId}])
const lineStops = new Map()
for (const r of rels) {
  const lid = relLineId(r)
  if (!lid) continue
  if (!lineStops.has(lid)) lineStops.set(lid, new Map())
  const m = lineStops.get(lid)
  for (const mem of r.members) {
    if (mem.type !== 'node' || !mem.role.startsWith('stop')) continue
    const n = nodes.get(mem.ref)
    if (!n) continue
    let name = n.tags?.name
    if (!name) name = nearestStationNode({ lat: n.lat, lng: n.lon }, 250)?.tags.name
    if (!name) continue
    const key = norm(name)
    if (!m.has(key)) m.set(key, [])
    const arr = m.get(key)
    if (!arr.some((x) => x.nodeId === n.id)) arr.push({ lat: n.lat, lng: n.lon, nodeId: n.id })
  }
}

function structureAt(nodeId) {
  // 터널 입구 등 경계 노드 오판을 줄이기 위해, 노드를 내부에 포함하는 선로를 우선 본다
  const all = (waysByNode.get(nodeId) ?? []).filter((w) => w.tags?.railway !== 'platform')
  const interior = all.filter((w) => w.nodes[0] !== nodeId && w.nodes[w.nodes.length - 1] !== nodeId)
  const ws = interior.length ? interior : all
  if (!ws.length) return { structure: null, layer: null }
  let tunnel = false
  let bridge = false
  let covered = false
  let layer = null
  for (const w of ws) {
    const t = w.tags ?? {}
    if (t.tunnel === 'yes' || t.tunnel === 'culvert' || t.location === 'underground') tunnel = true
    if (t.bridge === 'yes' || t.bridge === 'viaduct') bridge = true
    if (t.covered === 'yes') covered = true
    const l = t.layer != null ? parseInt(t.layer, 10) : NaN
    if (!Number.isNaN(l)) layer = layer == null ? l : Math.min(layer, l)
  }
  let structure = 'ground'
  if (tunnel) structure = 'underground'
  else if (bridge) structure = 'elevated'
  else if (layer != null && !covered) structure = layer < 0 ? 'underground' : layer > 0 ? 'elevated' : 'ground'
  return { structure, layer }
}

// ---------- 노선별 역 좌표 해석 ----------
const warnings = []
const platformsByLine = new Map() // lineId -> Map(displayName -> platform)

for (const line of LINES) {
  const names = [...new Set([...line.paths.flat(), ...(line.oneWayPaths ?? []).flat()])]
  const stopsMap = lineStops.get(line.id) ?? new Map()
  const resolved = new Map()
  const candidates = new Map()
  for (const name of names) {
    const keys = keysFor(name)
    let cands = []
    for (const k of keys) for (const c of stopsMap.get(k) ?? []) cands.push({ ...c, src: 'stop' })
    if (cands.length === 0) {
      for (const sn of stationNodes) if (keys.has(sn.key)) cands.push({ lat: sn.lat, lng: sn.lng, nodeId: null, src: 'station', tags: sn.tags })
    }
    if (cands.length === 0 && FALLBACK_COORDS[name]) {
      const [lat, lng] = FALLBACK_COORDS[name]
      cands.push({ lat, lng, nodeId: null, src: 'fallback' })
    }
    if (cands.length === 0) warnings.push(`좌표 없음: ${line.id} ${name}`)
    candidates.set(name, cands)
  }
  // 같은 이름 후보가 여러 곳에 흩어져 있으면 이웃 역과의 거리로 고른다
  const neighborsOf = (name) => {
    const out = []
    for (const p of [...line.paths, ...(line.oneWayPaths ?? [])]) {
      p.forEach((n, i) => {
        if (n !== name) return
        if (i > 0) out.push(p[i - 1])
        if (i < p.length - 1) out.push(p[i + 1])
      })
    }
    return out
  }
  const centroid = (cs) => ({ lat: cs.reduce((a, c) => a + c.lat, 0) / cs.length, lng: cs.reduce((a, c) => a + c.lng, 0) / cs.length })
  const spread = (cs) => Math.max(0, ...cs.map((c) => dist(c, centroid(cs))))
  // 1단계: 후보가 한 군데 모여 있는 역 확정
  for (const [name, cs] of candidates) if (cs.length && spread(cs) < 600) resolved.set(name, cs)
  // 2단계: 모호한 역은 이웃 기준으로 반복 결정
  for (let iter = 0; iter < 5; iter++) {
    for (const [name, cs] of candidates) {
      if (resolved.has(name) || cs.length === 0) continue
      const nb = neighborsOf(name).filter((n) => resolved.has(n)).map((n) => centroid(resolved.get(n)))
      if (nb.length === 0) continue
      const score = (c) => nb.reduce((a, p) => a + dist(c, p), 0)
      const best = cs.reduce((a, b) => (score(a) <= score(b) ? a : b))
      resolved.set(name, cs.filter((c) => dist(c, best) < 600))
    }
  }
  const pm = new Map()
  for (const name of names) {
    const cs = resolved.get(name)
    if (!cs?.length) { warnings.push(`미확정: ${line.id} ${name}`); continue }
    // stop_position 이 여러 개(방향별)면 평균
    const c = centroid(cs)
    let structure = null
    let layer = null
    for (const x of cs) if (x.nodeId) {
      const st = structureAt(x.nodeId)
      structure = structure ?? st.structure
      if (st.layer != null) layer = layer == null ? st.layer : Math.min(layer, st.layer)
    }
    const sn = nearestStationNode(c, 300)
    pm.set(name, {
      line: line.id,
      name,
      lat: c.lat,
      lng: c.lng,
      structure: STRUCTURE_OVERRIDES[`${line.id}|${name}`] ?? structure ?? line.structure,
      structureSource: STRUCTURE_OVERRIDES[`${line.id}|${name}`] ? 'override' : structure ? 'osm' : 'default',
      layer,
      en: sn && keysFor(name).has(sn.key) ? sn.tags['name:en'] : undefined,
      code: sn && keysFor(name).has(sn.key) ? sn.tags['ref:AFC'] ?? sn.tags['railway:ref'] : undefined,
    })
  }
  platformsByLine.set(line.id, pm)
}

// ---------- 역(환승 단위) 묶기 ----------
const aliasTo = new Map()
for (const [main, others] of Object.entries(SAME_STATION)) for (const o of others) aliasTo.set(o, main)

const groups = [] // {key, platforms: []}
for (const [, pm] of platformsByLine) {
  for (const p of pm.values()) {
    const gname = aliasTo.get(p.name) ?? p.name
    const key = norm(gname)
    const sepLines = SEPARATE_STATIONS[gname] ?? []
    const sepTag = sepLines.includes(p.line) ? p.line : ''
    // 같은 이름 + 가까운(700m) 그룹에 합친다
    let g = groups.find((g) => g.key === key && g.sepTag === sepTag && g.platforms.some((q) => dist(q, p) < 700))
    if (!g) { g = { key, name: gname, sepTag, platforms: [] }; groups.push(g) }
    g.platforms.push(p)
  }
}

// id 부여 (중복 이름은 노선명 접미사)
const byKey = new Map()
for (const g of groups) {
  if (!byKey.has(g.key)) byKey.set(g.key, [])
  byKey.get(g.key).push(g)
}
for (const [key, gs] of byKey) {
  if (gs.length === 1) { gs[0].id = key; continue }
  for (const g of gs) {
    const lid = g.platforms[0].line
    const ln = LINES.find((l) => l.id === lid)
    g.id = `${key}-${lid}`
    g.qualifier = ln.short
  }
}

// ---------- 플랫폼 방향(선로 방위각) ----------
const groupOf = new Map() // `${line}|${name}` -> group
for (const g of groups) for (const p of g.platforms) groupOf.set(`${p.line}|${p.name}`, g)
for (const line of LINES) {
  const pm = platformsByLine.get(line.id)
  const nb = new Map()
  for (const p of [...line.paths, ...(line.oneWayPaths ?? [])]) {
    for (let i = 0; i < p.length; i++) {
      if (!nb.has(p[i])) nb.set(p[i], [])
      if (i > 0) nb.get(p[i]).push(p[i - 1])
      if (i < p.length - 1) nb.get(p[i]).push(p[i + 1])
    }
  }
  for (const [name, list] of nb) {
    const me = pm.get(name)
    if (!me) continue
    const pts = [...new Set(list)].map((n) => pm.get(n)).filter(Boolean)
    if (pts.length === 0) { me.bearing = 0; continue }
    if (pts.length === 1) { me.bearing = bearing(me, pts[0]); continue }
    let best = null
    for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {
      const b1 = bearing(me, pts[i])
      const b2 = bearing(me, pts[j])
      const diff = Math.abs(((b1 - b2 + 540) % 360) - 180) // 180에 가까울수록 반대 방향
      if (!best || diff < best.diff) best = { diff, b: bearing(pts[i], pts[j]) }
    }
    me.bearing = best.b
  }
}

// ---------- 출입구 ----------
const exitsByGroup = new Map()
const groupCenters = groups.map((g) => ({
  g,
  lat: g.platforms.reduce((a, p) => a + p.lat, 0) / g.platforms.length,
  lng: g.platforms.reduce((a, p) => a + p.lng, 0) / g.platforms.length,
}))
for (const e of entranceEls) {
  const t = e.tags ?? {}
  if (!t.ref) continue
  const pos = { lat: e.lat, lng: e.lon }
  const desc = (t.description ?? t.name ?? '').replace(/\s+/g, '')
  let target = null
  let bd = 450
  for (const gc of groupCenters) {
    const d = dist(pos, gc)
    if (d > 450) continue
    const named = desc && (desc.startsWith(gc.g.key + '역') || desc.startsWith(gc.g.name))
    const score = named ? d - 1000 : d
    if (score < bd) { bd = score; target = gc.g }
  }
  if (!target) continue
  if (!exitsByGroup.has(target)) exitsByGroup.set(target, new Map())
  const m = exitsByGroup.get(target)
  const ref = String(t.ref).replace(/번$/, '').trim()
  if (m.has(ref)) continue
  m.set(ref, {
    ref,
    lat: round(e.lat),
    lng: round(e.lon),
    ...(t.wheelchair === 'yes' ? { elevator: true } : {}),
  })
}
const refSort = (a, b) => {
  const pa = a.ref.split(/[-–]/).map((x) => parseInt(x, 10) || 0)
  const pb = b.ref.split(/[-–]/).map((x) => parseInt(x, 10) || 0)
  return pa[0] - pb[0] || (pa[1] ?? 0) - (pb[1] ?? 0) || a.ref.localeCompare(b.ref)
}

// ---------- 출력 ----------
const stations = groups.map((g) => {
  const lat = g.platforms.reduce((a, p) => a + p.lat, 0) / g.platforms.length
  const lng = g.platforms.reduce((a, p) => a + p.lng, 0) / g.platforms.length
  const en = g.platforms.find((p) => p.en)?.en
  const lineOrder = LINES.map((l) => l.id)
  const platforms = [...g.platforms]
    .sort((a, b) => lineOrder.indexOf(a.line) - lineOrder.indexOf(b.line))
    .map((p) => ({
      line: p.line,
      ...(p.name !== g.name ? { localName: p.name } : {}),
      lat: round(p.lat),
      lng: round(p.lng),
      bearing: Math.round(p.bearing ?? 0),
      structure: p.structure,
      ...(p.layer != null ? { layer: p.layer } : {}),
      ...(p.code ? { code: p.code } : {}),
    }))
  const exits = [...(exitsByGroup.get(g)?.values() ?? [])].sort(refSort)
  return {
    id: g.id,
    name: g.name,
    ...(SUB_NAMES[g.name] ? { sub: SUB_NAMES[g.name] } : {}),
    ...(g.qualifier ? { qualifier: g.qualifier } : {}),
    ...(en ? { en } : {}),
    lat: round(lat),
    lng: round(lng),
    platforms,
    exits,
  }
})

const idOf = (lineId, name) => groupOf.get(`${lineId}|${name}`)?.id
const lines = LINES.map((l) => ({
  id: l.id,
  name: l.name,
  short: l.short,
  color: l.color,
  kind: l.kind,
  headway: l.headway,
  speed: l.speed,
  dwell: l.dwell ?? 0.5,
  side: l.side,
  depth: l.depth,
  cars: l.cars,
  ...(l.loop ? { loop: true } : {}),
  paths: l.paths.map((p) => p.map((n) => idOf(l.id, n)).filter(Boolean)),
  ...(l.oneWayPaths ? { oneWayPaths: l.oneWayPaths.map((p) => p.map((n) => idOf(l.id, n)).filter(Boolean)) } : {}),
  ...(l.segments
    ? {
        segments: l.segments.map((g) => {
          const ids = g.stations.map((n) => idOf(l.id, n))
          if (ids.some((x) => !x)) throw new Error(`${l.id} segment: unknown station in ${g.stations.join(' ')}`)
          const one = (n) => {
            const id = idOf(l.id, n)
            if (!id) throw new Error(`${l.id} segment: unknown station ${n}`)
            return id
          }
          return {
            stations: ids,
            ...(g.headway ? { headway: g.headway } : {}),
            ...(g.rare ? { rare: g.rare } : {}),
            ...(g.runsTo ? { runsTo: one(g.runsTo) } : {}),
            ...(g.main ? { main: one(g.main) } : {}),
            ...(g.speed ? { speed: g.speed } : {}),
          }
        }),
      }
    : {}),
}))

const walkLinks = WALK_LINKS.map(([a, b, min]) => {
  const ga = groups.find((g) => g.name === a)
  const gb = groups.filter((g) => g.name === b).sort((x, y) => dist(x.platforms[0], ga.platforms[0]) - dist(y.platforms[0], ga.platforms[0]))[0]
  return ga && gb ? [ga.id, gb.id, min] : null
}).filter(Boolean)

// ---------- 역사 심도 (서울교통공사, 선택): 승강장 층·형식·깊이 ----------
// depth.csv: 연번,호선,역명,층수(B2|고가|지상),형식(섬식|상대식|섬식(복합)|단선),지반고,레일면고,선로기준정거장깊이,정거장깊이,비고
const depthFile = path.join(osmDir, 'depth.csv')
if (existsSync(depthFile)) {
  let matched = 0
  const rowsD = parseCsv(await readFile(depthFile, 'utf8')).slice(1)
  for (const r of rowsD) {
    const [, line, rawName, floorStr, formStr, , , , depthStr] = r
    const name = DEPTH_NAME_FIX[`${line.trim()}|${rawName.trim()}`] ?? rawName.trim()
    const keys = keysFor(aliasTo.get(name) ?? name)
    keys.add(norm(name))
    let hit = null
    for (const st of stations)
      for (const p of st.platforms)
        if (p.line === line.trim() && (keys.has(norm(st.name)) || (p.localName && keys.has(norm(p.localName))))) hit = p
    if (!hit) { warnings.push(`심도 매칭 실패: ${line}호선 ${name}`); continue }
    matched++
    const f = floorStr.trim()
    if (/^B\d+$/.test(f)) {
      hit.structure = 'underground'
      hit.floor = Number(f.slice(1))
    } else if (f === '고가') hit.structure = 'elevated'
    else if (f === '지상') hit.structure = 'ground'
    hit.form = formStr.startsWith('섬식') ? 'island' : 'side'
    const dm = Number(depthStr)
    if (Number.isFinite(dm)) hit.depth = Math.round(dm * 10) / 10
  }
  console.log(`depth: ${matched}/${rowsD.length} 승강장 매칭`)
}

// ---------- 승강장 에스컬레이터 위치 (서울교통공사 에스컬레이터 설치현황, 선택) ----------
// 설치위치가 '교대 방면 7-2' 꼴인 것만 쓴다: 그 방면 열차의 7번째 칸 2번째 문 근처 (칸 번호는 진행 방향 맨 앞이 1).
// 운행구간(B2-B3)에 승강장 층이 들어 있어야 승강장 에스컬레이터로 본다
const escFile = path.join(osmDir, 'escalators.csv')
if (existsSync(escFile)) {
  const rowsE = parseCsv(await readFile(escFile, 'utf8'))
  const head = rowsE[0]
  const col = (prefix) => head.findIndex((h) => h.startsWith(prefix))
  const [cLine, cName, cLoc, cSeg] = [col('호선'), col('역명'), col('설치위치'), col('운행구간')]
  let used = 0
  let unmatched = 0
  for (const r of rowsE.slice(1)) {
    const m = /^(.+?)\s*방면\s*(\d+)\s*-\s*(\d+)/.exec(r[cLoc] ?? '')
    const lineM = /^(\d)/.exec(r[cLine] ?? '')
    if (!m || !lineM) continue
    const line = lineM[1]
    const raw = r[cName].replace(/\(\d\)$/, '').trim()
    const name = DEPTH_NAME_FIX[`${line}|${raw}`] ?? raw
    const keys = keysFor(aliasTo.get(name) ?? name)
    keys.add(norm(name))
    let hit = null
    for (const st of stations)
      for (const p of st.platforms)
        if (p.line === line && (keys.has(norm(st.name)) || (p.localName && keys.has(norm(p.localName))))) hit = p
    if (!hit) {
      unmatched++
      warnings.push(`에스컬레이터 매칭 실패: ${line}호선 ${raw}`)
      continue
    }
    const floors = (r[cSeg] ?? '').match(/B\d+/g)?.map((f) => Number(f.slice(1))) ?? []
    if (hit.floor && !floors.includes(hit.floor)) continue
    const toward = m[1].trim()
    const car = Number(m[2])
    const door = Number(m[3])
    hit.esc ??= []
    if (!hit.esc.some(([t, c, d]) => t === toward && c === car && d === door)) hit.esc.push([toward, car, door])
    used++
  }
  console.log(`escalators: 승강장 에스컬레이터 ${used}대 (매칭 실패 ${unmatched})`)
}

// ---------- 실측 환승거리 (서울교통공사, 선택) ----------
// transfers.csv: 연번,호선,환승역명,환승노선,환승거리(m),환승소요시간(mm:ss)
const TRANSFER_LINE = {
  '1호선': '1', '2호선': '2', '3호선': '3', '4호선': '4', '5호선': '5', '6호선': '6', '7호선': '7', '8호선': '8', '9호선': '9',
  경의중앙선: 'K', 공항철도: 'A', 수인분당선: 'SB', 분당선: 'SB', 신분당선: 'S', 경춘선: 'G', 우이신설선: 'UI', 신림선: 'SL',
  김포골드라인: 'GF', 서해선: 'WS', 경원선: '1', 국철: 'SB',
}
const transfers = []
const transfersFile = path.join(osmDir, 'transfers.csv')
if (existsSync(transfersFile)) {
  const rowsT = parseCsv(await readFile(transfersFile, 'utf8')).slice(1)
  const seen = new Map()
  let skipped = 0
  for (const [, from, stName, toName, meters, time] of rowsT) {
    const a = from.trim()
    const b = TRANSFER_LINE[toName.trim()]
    if (!b || a === b) { skipped++; if (!b) warnings.push(`환승노선 이름 미매칭: ${stName} ${toName}`); continue }
    const key = norm(aliasTo.get(stName.trim()) ?? stName.trim())
    const st = stations.find((x) => norm(x.name) === key && x.platforms.some((p) => p.line === a) && x.platforms.some((p) => p.line === b))
    if (!st) { skipped++; warnings.push(`환승거리 매칭 실패: ${stName} ${from}호선 -> ${toName}`); continue }
    const [mm, ss] = time.trim().split(':').map(Number)
    const v = [st.id, a, b, Number(meters), mm * 60 + ss]
    seen.set(`${st.id}|${a}|${b}`, v)
  }
  // 반대 방향 값이 없으면 같은 거리로 본다
  for (const v of [...seen.values()]) {
    const rev = `${v[0]}|${v[2]}|${v[1]}`
    if (!seen.has(rev)) seen.set(rev, [v[0], v[2], v[1], v[3], v[4]])
  }
  transfers.push(...seen.values())
  console.log(`transfers: ${transfers.length} (원본 ${rowsT.length}행, 제외 ${skipped})`)
}

const out = {
  generatedAt: new Date().toISOString(),
  attribution: '© OpenStreetMap contributors (ODbL) · 환승거리·역사심도·에스컬레이터: 서울교통공사(공공누리 1유형)',
  lines,
  stations,
  walkLinks,
  transfers,
}
await writeFile(outFile, JSON.stringify(out))

// ---------- 리포트 ----------
console.log(`lines=${lines.length} stations=${stations.length} platforms=${stations.reduce((a, s) => a + s.platforms.length, 0)} exits=${stations.reduce((a, s) => a + s.exits.length, 0)}`)
console.log(`transfer stations=${stations.filter((s) => s.platforms.length > 1).length}`)
console.log(`structure from osm=${[...platformsByLine.values()].flatMap((m) => [...m.values()]).filter((p) => p.structureSource === 'osm').length}`)
for (const w of warnings) console.log('WARN', w)
const dup = [...byKey].filter(([, gs]) => gs.length > 1).map(([k, gs]) => `${k}(${gs.map((g) => g.id).join(',')})`)
console.log('same-name separate stations:', dup.join(' '))
