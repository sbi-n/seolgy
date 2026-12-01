// 서울시 실시간 지하철 도착정보 프록시
// - API 키를 Worker 비밀값(SEOUL_API_KEY)으로 숨긴다
// - 서울시 API는 HTTP 전용·CORS 미지원이라, HTTPS + CORS 로 다시 내보낸다
// - 같은 역 요청은 잠깐 캐시해서 API 호출 한도를 아낀다
//
// GET /arrivals/:역명  ->  서울시 realtimeStationArrival 응답(JSON) 그대로

interface Env {
  SEOUL_API_KEY: string
  ALLOWED_ORIGINS: string
  /** 한 번에 받을 도착 정보 건수 (기본 40, 서울시 샘플 키는 5) */
  ROWS?: string
}

const UPSTREAM = 'http://swopenapi.seoul.go.kr/api/subway'
const TTL_MS = 20_000
const MAX_ENTRIES = 300

// 같은 인스턴스 안에서만 유지되는 간단한 캐시 (workers.dev 에서는 Cache API가 동작하지 않음)
const memo = new Map<string, { at: number; body: string }>()

function corsHeaders(env: Env, origin: string | null): Record<string, string> {
  const allowed = env.ALLOWED_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean)
  const allow = allowed.includes('*') ? '*' : origin && allowed.includes(origin) ? origin : ''
  const h: Record<string, string> = { 'Access-Control-Allow-Methods': 'GET, OPTIONS', Vary: 'Origin' }
  if (allow) h['Access-Control-Allow-Origin'] = allow
  return h
}

function json(body: unknown, status: number, headers: Record<string, string>): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8' } })
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const origin = req.headers.get('Origin')
    const cors = corsHeaders(env, origin)
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...cors, 'Access-Control-Max-Age': '86400' } })
    if (req.method !== 'GET') return json({ error: 'method not allowed' }, 405, cors)
    // 허용하지 않은 사이트의 브라우저 요청은 거절
    if (origin && !cors['Access-Control-Allow-Origin']) return json({ error: 'origin not allowed' }, 403, cors)
    if (!env.SEOUL_API_KEY) return json({ error: 'SEOUL_API_KEY is not configured' }, 500, cors)

    const url = new URL(req.url)
    const m = url.pathname.match(/^\/arrivals\/([^/]+)$/)
    if (!m) return json({ error: 'not found', usage: 'GET /arrivals/:station' }, 404, cors)
    let station: string
    try {
      station = decodeURIComponent(m[1]).trim()
    } catch {
      return json({ error: 'bad station' }, 400, cors)
    }
    if (!station || station.length > 20) return json({ error: 'bad station' }, 400, cors)

    const hit = memo.get(station)
    const now = Date.now()
    let body: string
    if (hit && now - hit.at < TTL_MS) {
      body = hit.body
    } else {
      const rows = Math.min(100, Math.max(1, parseInt(env.ROWS ?? '40', 10) || 40))
      const upstream = await fetch(`${UPSTREAM}/${encodeURIComponent(env.SEOUL_API_KEY)}/json/realtimeStationArrival/0/${rows}/${encodeURIComponent(station)}`, {
        signal: AbortSignal.timeout(8000),
      }).catch(() => null)
      if (!upstream || !upstream.ok) return json({ error: 'upstream failed', status: upstream?.status ?? 0 }, 502, cors)
      body = await upstream.text()
      if (memo.size >= MAX_ENTRIES) memo.delete(memo.keys().next().value as string)
      memo.set(station, { at: now, body })
    }
    return new Response(body, {
      headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': `public, max-age=${TTL_MS / 1000}` },
    })
  },
} satisfies ExportedHandler<Env>
