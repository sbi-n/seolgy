// 서울교통공사 환승역 환승거리·소요시간 (서울 열린데이터광장 OA-13290, 공공누리 1유형)
// 사용법: node scripts/fetch-transfers.mjs <out-dir>  ->  <out-dir>/transfers.csv (UTF-8)
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'

const outDir = process.argv[2]
if (!outDir) {
  console.error('usage: node scripts/fetch-transfers.mjs <out-dir>')
  process.exit(1)
}
// seq: 데이터셋 페이지의 파일 목록 번호 (8 = 서울교통공사_환승역거리 소요시간 정보_20250331.csv)
const SEQ = process.env.TRANSFER_SEQ ?? '8'
const res = await fetch('https://datafile.seoul.go.kr/bigfile/iot/inf/nio_download.do?&useCache=false', {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ infId: 'OA-13290', seq: SEQ, infSeq: '1' }),
  signal: AbortSignal.timeout(60_000),
})
if (!res.ok) throw new Error(`download failed: ${res.status}`)
const text = new TextDecoder('euc-kr').decode(await res.arrayBuffer())
if (!text.startsWith('연번')) throw new Error(`unexpected content: ${text.slice(0, 80)}`)
await mkdir(outDir, { recursive: true })
await writeFile(path.join(outDir, 'transfers.csv'), text)
console.log(`ok transfers rows=${text.trim().split('\n').length - 1}`)
