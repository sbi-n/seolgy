import { useCallback, useEffect, useMemo, useState } from 'react'
import NetworkMap, { type FlyRequest, type Insets } from './components/NetworkMap'
import RoutePanel from './components/RoutePanel'
import SearchBox from './components/SearchBox'
import StationPanel from './components/StationPanel'
import StationView, { type StationViewInit } from './components/StationView'
import { Icon, LineBadge, Sheet } from './components/ui'
import { lines, network, stationById, stations } from './data/network'
import { distM } from './lib/geo'
import { useNow } from './lib/hooks'
import { findRoute, type RoutePref } from './lib/routing'

const RECENT_KEY = 'subway3d.recent'

function loadRecent(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]') as unknown
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && stationById.has(x)).slice(0, 8) : []
  } catch {
    return []
  }
}

export default function App() {
  const [selected, setSelected] = useState<string | null>(null)
  const [routeMode, setRouteMode] = useState(false)
  const [from, setFrom] = useState<string | null>(null)
  const [to, setTo] = useState<string | null>(null)
  const [pref, setPref] = useState<RoutePref>('time')
  const [highlightLine, setHighlightLine] = useState<string | null>(null)
  const [fly, setFly] = useState<FlyRequest | null>(null)
  const [view3d, setView3d] = useState<{ id: string; init: StationViewInit } | null>(null)
  const [expanded, setExpanded] = useState(false)
  const [searchFocused, setSearchFocused] = useState(false)
  const [recent, setRecent] = useState<string[]>(loadRecent)
  const [toast, setToast] = useState<string | null>(null)
  const [sheetRect, setSheetRect] = useState<DOMRect | null>(null)
  const insets = useMemo<Insets>(() => {
    if (!sheetRect) return { bottom: 0, left: 0 }
    // 데스크톱: 좌측 패널, 모바일: 하단 시트 (최대 화면 절반까지만 보정)
    if (sheetRect.left < 40 && sheetRect.right < window.innerWidth * 0.6) return { bottom: 0, left: Math.round(sheetRect.right) }
    return { bottom: Math.round(Math.min(sheetRect.height, window.innerHeight * 0.5)), left: 0 }
  }, [sheetRect])
  const now = useNow(30_000)

  // KTX·SRT는 예매·별도 요금이라 기본은 빼고, 사용자가 켜면 포함
  const [highspeed, setHighspeed] = useState(false)
  const route = useMemo(() => (from && to ? findRoute(from, to, pref, now, { highspeed }) : null), [from, to, pref, now, highspeed])
  // 고속열차를 빼서 경로가 없을 때 '포함하면 있다'고 알려 주기 위한 확인
  const routeWithHighspeed = useMemo(() => (from && to && !route && !highspeed ? findRoute(from, to, pref, now, { highspeed: true }) : null), [from, to, pref, now, highspeed, route])

  const flyTo = useCallback((ids: string[]) => setFly({ ids, nonce: Math.random() }), [])

  const remember = useCallback((id: string) => {
    setRecent((r) => {
      const next = [id, ...r.filter((x) => x !== id)].slice(0, 8)
      try {
        localStorage.setItem(RECENT_KEY, JSON.stringify(next))
      } catch {
        /* 저장 불가 환경은 무시 */
      }
      return next
    })
  }, [])

  const selectStation = useCallback(
    (id: string) => {
      setSelected(id)
      setExpanded(false)
      remember(id)
      flyTo([id])
    },
    [remember, flyTo],
  )

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 2600)
    return () => clearTimeout(t)
  }, [toast])

  const onMapSelect = useCallback(
    (id: string | null) => {
      if (routeMode) {
        if (!id) return
        if (!from) setFrom(id)
        else if (!to && id !== from) setTo(id)
        else if (id !== from) setTo(id)
        remember(id)
        return
      }
      if (id) selectStation(id)
      else setSelected(null)
    },
    [routeMode, from, to, remember, selectStation],
  )

  const locate = () => {
    if (!('geolocation' in navigator)) {
      setToast('이 브라우저는 위치 정보를 지원하지 않습니다')
      return
    }
    setToast('현재 위치 확인 중…')
    navigator.geolocation.getCurrentPosition(
      (p) => {
        const me = { lat: p.coords.latitude, lng: p.coords.longitude }
        let best = stations[0]
        let bd = Infinity
        for (const s of stations) {
          const d = distM(me, s)
          if (d < bd) {
            bd = d
            best = s
          }
        }
        if (bd > 30000) {
          setToast('근처에 역이 없습니다')
          return
        }
        setToast(`가장 가까운 역: ${best.name} (${bd < 1000 ? `${Math.round(bd)}m` : `${(bd / 1000).toFixed(1)}km`})`)
        if (routeMode) setFrom(best.id)
        else selectStation(best.id)
      },
      () => setToast('위치 권한을 허용하면 가까운 역을 찾을 수 있습니다'),
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 },
    )
  }

  const openRoute = (preset?: { from?: string; to?: string }) => {
    setRouteMode(true)
    setHighlightLine(null)
    setExpanded(true)
    if (preset?.from) setFrom(preset.from)
    if (preset?.to) setTo(preset.to)
  }

  return (
    <div className="app">
      <NetworkMap selected={routeMode ? null : selected} route={routeMode ? route : null} highlightLine={highlightLine} fly={fly} insets={insets} onSelect={onMapSelect} />

      {!routeMode && (
        <div className="topbar">
          <SearchBox
            onPick={selectStation}
            recent={recent}
            onFocusChange={setSearchFocused}
            trailing={
              <button className="icon-btn route-btn" onClick={() => openRoute()} aria-label="길찾기">
                <Icon name="route" />
              </button>
            }
          />
          {!searchFocused && (
            <div className="line-chips" role="list" aria-label="노선 강조">
              {lines.map((l) => (
                <button
                  key={l.id}
                  role="listitem"
                  className={`line-chip-btn${highlightLine === l.id ? ' on' : ''}`}
                  onClick={() => {
                    const next = highlightLine === l.id ? null : l.id
                    setHighlightLine(next)
                    if (next) flyTo([...l.paths.flat()])
                  }}
                  aria-pressed={highlightLine === l.id}
                >
                  <LineBadge id={l.id} size="sm" />
                  <span>{l.name}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <button className="fab locate" onClick={locate} aria-label="가까운 역 찾기">
        <Icon name="locate" />
      </button>

      {routeMode ? (
        <Sheet expanded={expanded} onExpandedChange={setExpanded} className="main-sheet" onRect={setSheetRect}>
          <RoutePanel
            from={from}
            to={to}
            pref={pref}
            route={route}
            now={now}
            recent={recent}
            onFrom={(id) => {
              setFrom(id)
              remember(id)
              if (to) setExpanded(false)
            }}
            onTo={(id) => {
              setTo(id)
              remember(id)
              if (from) setExpanded(false)
            }}
            onSwap={() => {
              setFrom(to)
              setTo(from)
            }}
            onPref={setPref}
            highspeed={highspeed}
            onHighspeed={setHighspeed}
            highspeedOnly={!!routeWithHighspeed}
            onClose={() => {
              setRouteMode(false)
              setExpanded(false)
            }}
            onOpenTransfer={(id, fromLine, dirKey) => setView3d({ id, init: { mode: 'transfer', fromLine, dirKey } })}
            onOpenBoarding={(id, dirKey) => setView3d({ id, init: { mode: 'board', dirKey } })}
            onFocusChange={(f) => f && setExpanded(true)}
          />
        </Sheet>
      ) : (
        selected && (
          <Sheet expanded={expanded} onExpandedChange={setExpanded} className="main-sheet" onRect={setSheetRect}>
            <StationPanel
              key={selected}
              stationId={selected}
              onClose={() => setSelected(null)}
              onOpen3D={() => setView3d({ id: selected, init: { mode: 'board' } })}
              onSetFrom={() => openRoute({ from: selected })}
              onSetTo={() => openRoute({ to: selected })}
            />
          </Sheet>
        )
      )}

      {view3d && <StationView key={`${view3d.id}-${view3d.init.mode}-${view3d.init.dirKey}`} stationId={view3d.id} init={view3d.init} onBack={() => setView3d(null)} />}

      {toast && <div className="toast">{toast}</div>}
      <footer className="attribution">{network.attribution}</footer>
    </div>
  )
}
