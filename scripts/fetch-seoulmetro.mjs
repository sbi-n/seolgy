// 서울교통공사 공개 데이터 (서울 열린데이터광장, 공공누리 1유형)
// - transfers.csv : 환승역 환승거리·소요시간 (OA-13290)
// - depth.csv     : 역사 심도 정보 - 승강장 층, 형식(섬식/상대식), 깊이 (OA-13305)
// 사용법: node scripts/fetch-seoulmetro.mjs <out-dir>   (결과는 UTF-8 CSV)
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'

const outDir = process.argv[2]
if (!outDir) {
  console.error('usage: node scripts/fetch-seoulmetro.mjs <out-dir>')
  process.exit(1)
}

// seq: 데이터셋 페이지 파일 목록의 번호 (최신 파일). 새 파일이 올라오면 바꾼다.
const DATASETS = [
  { file: 'transfers.csv', infId: 'OA-13290', seq: '8', header: '연번' }, // 서울교통공사_환승역거리 소요시간 정보_20250331.csv
  { file: 'depth.csv', infId: 'OA-13305', seq: '11', header: '연번' }, // 서울교통공사_역사심도정보_20241104.csv
]

await mkdir(outDir, { recursive: true })
for (const d of DATASETS) {
  const res = await fetch('https://datafile.seoul.go.kr/bigfile/iot/inf/nio_download.do?&useCache=false', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ infId: d.infId, seq: d.seq, infSeq: '1' }),
    signal: AbortSignal.timeout(60_000),
  })
  if (!res.ok) throw new Error(`${d.infId} download failed: ${res.status}`)
  const buf = await res.arrayBuffer()
  let text = new TextDecoder('utf-8').decode(buf)
  if (!text.replace(/^﻿/, '').startsWith(d.header)) text = new TextDecoder('euc-kr').decode(buf)
  text = text.replace(/^﻿/, '')
  if (!text.startsWith(d.header)) throw new Error(`${d.infId} unexpected content: ${text.slice(0, 80)}`)
  await writeFile(path.join(outDir, d.file), text)
  console.log(`ok ${d.file} rows=${text.trim().split('\n').length - 1}`)
}
