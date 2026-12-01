import { useEffect, useRef, type ReactNode } from 'react'
import { getLine } from '../data/network'

export function LineBadge({ id, size = 'md' }: { id: string; size?: 'sm' | 'md' | 'lg' }) {
  const l = getLine(id)
  const round = /^\d$/.test(l.short)
  return (
    <span className={`badge badge-${size}${round ? ' round' : ''}`} style={{ background: l.color }} title={l.name}>
      {l.short}
    </span>
  )
}

type IconName = 'search' | 'back' | 'close' | 'swap' | 'route' | 'cube' | 'locate' | 'down' | 'up' | 'gate' | 'walk' | 'board' | 'exit' | 'transfer' | 'elevator' | 'info' | 'clock'

const PATHS: Record<IconName, ReactNode> = {
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="M16 16l4.5 4.5" />
    </>
  ),
  back: <path d="M15 5l-7 7 7 7" />,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  swap: <path d="M7 4v16M7 4L4 7M7 4l3 3M17 20V4M17 20l-3-3M17 20l3-3" />,
  route: (
    <>
      <circle cx="6" cy="18" r="2.2" />
      <circle cx="18" cy="6" r="2.2" />
      <path d="M8 18h6.5a3.5 3.5 0 000-7h-5a3.5 3.5 0 010-7H16" />
    </>
  ),
  cube: (
    <>
      <path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z" />
      <path d="M4 7.5l8 4.5 8-4.5M12 12v9" />
    </>
  ),
  locate: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
    </>
  ),
  down: <path d="M4 6h4v4h4v4h4v4h4M14 6l-4 4M10 6v4h4" />,
  up: <path d="M4 18h4v-4h4v-4h4V6h4M10 18l4-4M14 18v-4h-4" />,
  gate: <path d="M5 20V8M12 20V8M19 20V8M3 8h18M8 12h1M15 12h1" />,
  walk: (
    <>
      <circle cx="13" cy="4.5" r="1.8" />
      <path d="M10 21l2-6 3 3v3M8 12l2-4 4 1 2 3M12 15l1-6" />
    </>
  ),
  board: (
    <>
      <rect x="5" y="3" width="14" height="14" rx="3" />
      <path d="M5 11h14M8 21l2-4M16 21l-2-4" />
      <circle cx="9" cy="14" r=".6" />
      <circle cx="15" cy="14" r=".6" />
    </>
  ),
  exit: <path d="M14 4h5v16h-5M10 8l-4 4 4 4M6 12h9" />,
  transfer: <path d="M4 8h13l-3-3M20 16H7l3 3" />,
  elevator: (
    <>
      <rect x="5" y="3" width="14" height="18" rx="2" />
      <path d="M9.5 9l2.5-2.5L14.5 9M9.5 15l2.5 2.5 2.5-2.5" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v6M12 7.5v.5" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </>
  ),
}

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {PATHS[name]}
    </svg>
  )
}

export type { IconName }

/** 모바일: 하단 시트(접기/펼치기), 데스크톱: 좌측 패널 */
export function Sheet({
  children,
  expanded,
  onExpandedChange,
  className = '',
  onRect,
}: {
  children: ReactNode
  expanded: boolean
  onExpandedChange: (v: boolean) => void
  className?: string
  /** 시트가 차지하는 화면 영역 (지도 중심 보정용) */
  onRect?: (r: DOMRect | null) => void
}) {
  const start = useRef<number | null>(null)
  const el = useRef<HTMLElement>(null)
  const cb = useRef(onRect)
  useEffect(() => {
    cb.current = onRect
  }, [onRect])
  useEffect(() => {
    const node = el.current
    if (!node) return
    const ro = new ResizeObserver(() => cb.current?.(node.getBoundingClientRect()))
    ro.observe(node)
    return () => {
      ro.disconnect()
      cb.current?.(null)
    }
  }, [])
  return (
    <section ref={el} className={`sheet${expanded ? ' expanded' : ''} ${className}`} onTransitionEnd={() => el.current && cb.current?.(el.current.getBoundingClientRect())}>
      <div
        className="sheet-handle"
        role="button"
        tabIndex={0}
        aria-label={expanded ? '접기' : '펼치기'}
        onPointerDown={(e) => {
          start.current = e.clientY
          ;(e.target as HTMLElement).setPointerCapture?.(e.pointerId)
        }}
        onPointerUp={(e) => {
          if (start.current == null) return
          const dy = e.clientY - start.current
          start.current = null
          if (dy < -24) onExpandedChange(true)
          else if (dy > 24) onExpandedChange(false)
          else onExpandedChange(!expanded)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') onExpandedChange(!expanded)
        }}
      >
        <span />
      </div>
      <div className="sheet-body">{children}</div>
    </section>
  )
}
