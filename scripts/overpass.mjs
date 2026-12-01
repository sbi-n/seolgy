// Overpass 쿼리 실행 (요청당 60초 제한, 미러 서버 순환 재시도)
// CLI: node scripts/overpass.mjs <query-file> <out-file>
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
]

export async function runOverpass(query, outFile) {
  let wait = 2000
  for (let attempt = 0; attempt < ENDPOINTS.length * 2; attempt++) {
    const url = ENDPOINTS[attempt % ENDPOINTS.length]
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'User-Agent': 'subway-map-builder/0.1', 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'data=' + encodeURIComponent(query),
        signal: AbortSignal.timeout(60_000),
      })
      const text = await res.text()
      if (res.ok && text.trimStart().startsWith('{')) {
        const json = JSON.parse(text)
        if (json.remark && /runtime error|timed out/i.test(json.remark)) throw new Error(json.remark)
        await writeFile(outFile, text)
        console.log(`ok ${url} elements=${json.elements.length} -> ${outFile}`)
        return json
      }
      console.warn(`attempt ${attempt} ${url} -> ${res.status} ${text.slice(0, 80).replace(/\n/g, ' ')}`)
    } catch (e) {
      console.warn(`attempt ${attempt} ${url} -> ${e.message}`)
    }
    await new Promise((r) => setTimeout(r, wait))
    wait = Math.min(wait * 2, 8000)
  }
  throw new Error(`overpass failed: ${outFile}`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [, , queryFile, outFile] = process.argv
  if (!queryFile || !outFile) {
    console.error('usage: node scripts/overpass.mjs <query-file> <out-file>')
    process.exit(1)
  }
  runOverpass(await readFile(queryFile, 'utf8'), outFile).catch((e) => {
    console.error(e.message)
    process.exit(1)
  })
}
