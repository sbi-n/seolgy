// 서울교통공사 공개 데이터 (서울 열린데이터광장, 공공누리 1유형)
// - transfers.csv : 환승역 환승거리·소요시간 (OA-13290)
// - depth.csv     : 역사 심도 정보 - 승강장 층, 형식(섬식/상대식), 깊이 (OA-13305)
// - escalators.csv: 에스컬레이터 설치현황 - 설치위치(예: '교대 방면 7-2'), 운행구간, 방향 (OA-22486, 원본 xlsx)
// 사용법: node scripts/fetch-seoulmetro.mjs <out-dir>   (결과는 UTF-8 CSV)
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { readXlsx } from './xlsx.mjs'

const outDir = process.argv[2]
if (!outDir) {
  console.error('usage: node scripts/fetch-seoulmetro.mjs <out-dir>')
  process.exit(1)
}

// seq: 데이터셋 페이지 파일 목록의 번호 (최신 파일). 새 파일이 올라오면 바꾼다.
// infSeq: 데이터셋 페이지의 파일 다운로드 폼 값 (데이터셋마다 다를 수 있다)
const DATASETS = [
  { file: 'transfers.csv', infId: 'OA-13290', seq: '8', infSeq: '1', header: '연번' }, // 서울교통공사_환승역거리 소요시간 정보_20250331.csv
  { file: 'depth.csv', infId: 'OA-13305', seq: '11', infSeq: '1', header: '연번' }, // 서울교통공사_역사심도정보_20241104.csv
  { file: 'escalators.csv', infId: 'OA-22486', seq: '2', infSeq: '2', header: '연번', xlsx: true }, // 서울교통공사_에스컬레이터 설치현황_20260211.xlsx
]

const csvField = (v) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)

/** xlsx -> CSV. 제목 줄 등은 건너뛰고 header로 시작하는 줄부터 쓴다. 셀 안 줄바꿈은 공백으로 */
function xlsxToCsv(buf, header) {
  const rows = readXlsx(buf).map((r) => r.map((c) => String(c).replace(/\s*\n\s*/g, ' ').trim()))
  const h = rows.findIndex((r) => r.some((c) => c.startsWith(header)))
  if (h < 0) throw new Error('xlsx: header not found')
  return rows
    .slice(h)
    .filter((r) => r.some((c) => c))
    .map((r) => r.map(csvField).join(','))
    .join('\n')
}

await mkdir(outDir, { recursive: true })
for (const d of DATASETS) {
  const res = await fetch('https://datafile.seoul.go.kr/bigfile/iot/inf/nio_download.do?&useCache=false', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ infId: d.infId, seq: d.seq, infSeq: d.infSeq }),
    signal: AbortSignal.timeout(60_000),
  })
  if (!res.ok) throw new Error(`${d.infId} download failed: ${res.status}`)
  const buf = await res.arrayBuffer()
  if (d.xlsx) {
    const b = Buffer.from(buf)
    if (b.readUInt32LE(0) !== 0x04034b50) throw new Error(`${d.infId} unexpected content: ${b.toString('utf8', 0, 80)}`)
    const csv = xlsxToCsv(b, d.header)
    await writeFile(path.join(outDir, d.file), csv)
    console.log(`ok ${d.file} rows=${csv.split('\n').length - 1}`)
    continue
  }
  let text = new TextDecoder('utf-8').decode(buf)
  if (!text.replace(/^﻿/, '').startsWith(d.header)) text = new TextDecoder('euc-kr').decode(buf)
  text = text.replace(/^﻿/, '')
  if (!text.startsWith(d.header)) throw new Error(`${d.infId} unexpected content: ${text.slice(0, 80)}`)
  await writeFile(path.join(outDir, d.file), text)
  console.log(`ok ${d.file} rows=${text.trim().split('\n').length - 1}`)
}
