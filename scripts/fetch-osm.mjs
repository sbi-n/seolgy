// OpenStreetMap 원본 데이터 받기 -> <out-dir>/{routes_full,stations,entrances,ktx}.json
// 사용법: node scripts/fetch-osm.mjs <out-dir>
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { runOverpass } from './overpass.mjs'

const outDir = process.argv[2]
if (!outDir) {
  console.error('usage: node scripts/fetch-osm.mjs <out-dir>')
  process.exit(1)
}
await mkdir(outDir, { recursive: true })

// 수도권 + 천안·아산·춘천까지
const BBOX = '36.7,126.3,38.0,127.9'

// 노선 경로(정차역 순서·정차 위치)와 정차 위치가 놓인 선로(지하/고가 판정용)
const routes = `[out:json][timeout:55];
rel["type"="route"]["route"~"^(subway|light_rail|train|monorail)$"](${BBOX})->.r;
.r out body;
node(r.r)->.n;
.n out;
way(bn.n)["railway"~"^(rail|subway|light_rail|monorail|narrow_gauge)$"];
out body;`

const stations = `[out:json][timeout:55];
node["railway"~"^(station|halt)$"](${BBOX});
out;`

const entrances = `[out:json][timeout:55];
node["railway"~"^(subway_entrance|train_station_entrance)$"](${BBOX});
out;`

// 수도권 밖 KTX·SRT 정차역 (이름 정확 일치)
const KTX_NAMES = '오송 김천구미 김천(구미) 경주 울산 울산(통도사) 나주 남원 곡성 구례구 순천 여천 여수엑스포 만종 횡성 둔내 평창 진부 진부(오대산) 강릉 정읍 광주송정 목포 전주 익산 공주 대전 동대구 부산 천안아산'.split(' ')
const ktx = `[out:json][timeout:55];
(
${KTX_NAMES.map((n) => `node["railway"="station"]["name"="${n}"];`).join('\n')}
);
out;`

for (const [name, q] of [
  ['stations', stations],
  ['entrances', entrances],
  ['ktx', ktx],
  ['routes_full', routes],
]) {
  await runOverpass(q, path.join(outDir, `${name}.json`))
}
