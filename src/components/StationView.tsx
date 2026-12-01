import { useCallback, useMemo, useState } from 'react'
import { getLine, getStation, lineOrder } from '../data/network'
import { boardingPath, exitPath, getLayout, transferPath, type StepIcon } from '../lib/stationLayout'
import StationScene from './StationScene'
import { useNow, useRealtime } from '../lib/hooks'
import { ArrivalCell } from './StationPanel'
import { Icon, LineBadge, Sheet, type IconName } from './ui'

export type GuideMode = 'board' | 'transfer' | 'exit'

export interface StationViewInit {
  mode?: GuideMode
  dirKey?: string | null
  fromLine?: string | null
  exitRef?: string | null
}

interface Props {
  stationId: string
  init?: StationViewInit
  onBack: () => void
}

const STEP_ICON: Record<StepIcon, IconName> = {
  exit: 'exit',
  down: 'down',
  up: 'up',
  gate: 'gate',
  walk: 'walk',
  board: 'board',
  transfer: 'transfer',
  elevator: 'elevator',
}

export default function StationView({ stationId, init, onBack }: Props) {
  const station = getStation(stationId)
  const layout = useMemo(() => getLayout(stationId), [stationId])
  const now = useNow(10_000)
  const realtime = useRealtime(stationId)
  const lineIds = useMemo(
    () => layout.platforms.map((p) => p.line.id).sort((a, b) => (lineOrder.get(a) ?? 0) - (lineOrder.get(b) ?? 0)),
    [layout],
  )
  const multi = lineIds.length > 1
  const allDirs = layout.platforms.flatMap((p) => p.dirs)
  const [mode, setMode] = useState<GuideMode>(init?.mode ?? 'board')
  const [exitRef, setExitRef] = useState<string | null>(init?.exitRef ?? layout.exits[0]?.exit.ref ?? null)
  const [dirKey, setDirKey] = useState<string | null>(init?.dirKey ?? allDirs[0]?.dir.key ?? null)
  const [fromLine, setFromLine] = useState<string>(init?.fromLine ?? lineIds[0])
  const [expanded, setExpanded] = useState(false)
  // 경로와 무관한 구조물 흐리게 / 강조할 단계 (경로가 바뀌면 단계 선택은 자동으로 풀린다)
  const [focus, setFocus] = useState(true)
  const [stepSel, setStepSel] = useState<{ key: string; i: number } | null>(null)

  const path = useMemo(() => {
    if (mode === 'board') return dirKey ? boardingPath(layout, exitRef, dirKey) : null
    if (mode === 'transfer') return dirKey ? transferPath(layout, fromLine, dirKey) : null
    return exitRef ? exitPath(layout, fromLine, exitRef) : null
  }, [mode, layout, exitRef, dirKey, fromLine])

  const pathKey = `${mode}|${exitRef}|${dirKey}|${fromLine}`
  const activeStep = stepSel && stepSel.key === pathKey && path && stepSel.i < path.steps.length ? stepSel.i : null
  const onStep = useCallback((i: number) => setStepSel((cur) => (cur && cur.key === pathKey && cur.i === i ? null : { key: pathKey, i })), [pathKey])
  const stepCount = path?.steps.length ?? 0
  const goStep = (delta: number) => {
    if (!stepCount) return
    const next = activeStep == null ? (delta > 0 ? 0 : stepCount - 1) : activeStep + delta
    setStepSel(next < 0 || next >= stepCount ? null : { key: pathKey, i: next })
  }

  const transferTargets = allDirs.filter((d) => d.dir.line !== fromLine)
  const pickMode = (m: GuideMode) => {
    setMode(m)
    if (m === 'transfer' && (!dirKey || allDirs.find((d) => d.dir.key === dirKey)?.dir.line === fromLine)) {
      setDirKey(allDirs.find((d) => d.dir.line !== fromLine)?.dir.key ?? null)
    }
    if (m === 'exit' && !exitRef) setExitRef(layout.exits[0]?.exit.ref ?? null)
  }

  const onSceneExit = (ref: string) => {
    setExitRef(ref)
    if (mode === 'transfer') setMode('board')
  }
  const onSceneDir = (key: string) => {
    const d = allDirs.find((x) => x.dir.key === key)
    if (!d) return
    if (mode === 'transfer' && d.dir.line === fromLine) setMode('board')
    if (mode === 'exit') {
      setFromLine(d.dir.line)
      return
    }
    setDirKey(key)
  }

  const activeDir = mode === 'exit' ? null : dirKey

  return (
    <div className="station-view">
      <header className="sv-top">
        <button className="icon-btn" onClick={onBack} aria-label="지도로 돌아가기">
          <Icon name="back" />
        </button>
        <div className="sv-title">
          <h1>{station.name}</h1>
          <span className="badges">
            {lineIds.map((l) => (
              <LineBadge key={l} id={l} size="sm" />
            ))}
          </span>
        </div>
      </header>
      <div className="sv-canvas">
        <StationScene
          layout={layout}
          path={path}
          activeExit={mode === 'transfer' ? null : exitRef}
          activeDir={activeDir}
          activeStep={activeStep}
          focus={focus}
          onExit={onSceneExit}
          onDir={onSceneDir}
          onStep={onStep}
        />
        <p className="sv-hint">드래그로 회전 · 두 손가락으로 확대 · 번호를 누르면 그 단계만 보여요</p>
        {path && (
          <button className="focus-toggle" onClick={() => setFocus((f) => !f)} aria-pressed={!focus}>
            {focus ? '전체 구조 보기' : '경로만 강조'}
          </button>
        )}
      </div>
      <Sheet expanded={expanded} onExpandedChange={setExpanded} className="sv-sheet">
        <div className="segmented" role="tablist">
          <button role="tab" aria-selected={mode === 'board'} className={mode === 'board' ? 'on' : ''} onClick={() => pickMode('board')}>
            타는 곳
          </button>
          {multi && (
            <button role="tab" aria-selected={mode === 'transfer'} className={mode === 'transfer' ? 'on' : ''} onClick={() => pickMode('transfer')}>
              환승
            </button>
          )}
          <button role="tab" aria-selected={mode === 'exit'} className={mode === 'exit' ? 'on' : ''} onClick={() => pickMode('exit')}>
            나가는 곳
          </button>
        </div>

        {path && (
          <div className="guide">
            <div className="guide-sum">
              <span>
                <b>도보 약 {path.minutes}분</b>
                <span className="muted"> · {path.measured ? `${path.meters}m` : `약 ${Math.round(path.meters / 10) * 10}m`}</span>
                {path.measured && <em className="measured">실측</em>}
              </span>
              <span className="step-nav">
                <button onClick={() => goStep(-1)} aria-label="이전 단계">
                  ‹
                </button>
                <span>{activeStep == null ? '전체' : `${activeStep + 1} / ${stepCount}`}</span>
                <button onClick={() => goStep(1)} aria-label="다음 단계">
                  ›
                </button>
              </span>
            </div>
            <ol className="steps">
              {path.steps.map((s, i) => (
                <li key={i}>
                  <button className={`step-row${activeStep === i ? ' on' : ''}`} onClick={() => onStep(i)} style={{ ['--c' as string]: path.color }}>
                    <span className="step-no">{i + 1}</span>
                    <span className="step-icon">
                      <Icon name={STEP_ICON[s.icon]} size={18} />
                    </span>
                    <span className="step-text">{s.text}</span>
                  </button>
                </li>
              ))}
            </ol>
          </div>
        )}

        {mode === 'board' && (
          <>
            {layout.exits.length > 0 && (
              <>
                <h3 className="section-title">출발 출구</h3>
                <div className="exit-chips scroll">
                  {layout.exits.map((e) => (
                    <button key={e.exit.ref} className={`chip${exitRef === e.exit.ref ? ' on' : ''}`} onClick={() => setExitRef(e.exit.ref)}>
                      {e.exit.ref}
                      {e.exit.elevator && <span className="ev">♿</span>}
                    </button>
                  ))}
                </div>
              </>
            )}
            <h3 className="section-title">타는 방향</h3>
            <ul className="dir-list">
              {allDirs.map((d) => (
                <li key={d.dir.key}>
                  <button className={`dir-row${dirKey === d.dir.key ? ' on' : ''}`} onClick={() => setDirKey(d.dir.key)}>
                    <LineBadge id={d.dir.line} size="sm" />
                    <span className="dir-name">{d.label}</span>
                    <ArrivalCell dir={d.dir} now={now} realtime={realtime} />
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}

        {mode === 'transfer' && (
          <>
            <h3 className="section-title">타고 온 노선</h3>
            <div className="exit-chips">
              {lineIds.map((l) => (
                <button
                  key={l}
                  className={`chip line-chip${fromLine === l ? ' on' : ''}`}
                  onClick={() => {
                    setFromLine(l)
                    if (allDirs.find((d) => d.dir.key === dirKey)?.dir.line === l) setDirKey(allDirs.find((d) => d.dir.line !== l)?.dir.key ?? null)
                  }}
                >
                  <LineBadge id={l} size="sm" /> {getLine(l).name}
                </button>
              ))}
            </div>
            <h3 className="section-title">갈아탈 방향</h3>
            <ul className="dir-list">
              {transferTargets.map((d) => (
                <li key={d.dir.key}>
                  <button className={`dir-row${dirKey === d.dir.key ? ' on' : ''}`} onClick={() => setDirKey(d.dir.key)}>
                    <LineBadge id={d.dir.line} size="sm" />
                    <span className="dir-name">{d.label}</span>
                    <ArrivalCell dir={d.dir} now={now} realtime={realtime} />
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}

        {mode === 'exit' && (
          <>
            {multi && (
              <>
                <h3 className="section-title">내린 노선</h3>
                <div className="exit-chips">
                  {lineIds.map((l) => (
                    <button key={l} className={`chip line-chip${fromLine === l ? ' on' : ''}`} onClick={() => setFromLine(l)}>
                      <LineBadge id={l} size="sm" /> {getLine(l).name}
                    </button>
                  ))}
                </div>
              </>
            )}
            <h3 className="section-title">나갈 출구</h3>
            {layout.exits.length ? (
              <div className="exit-chips">
                {layout.exits.map((e) => (
                  <button key={e.exit.ref} className={`chip${exitRef === e.exit.ref ? ' on' : ''}`} onClick={() => setExitRef(e.exit.ref)}>
                    {e.exit.ref}
                    {e.exit.elevator && <span className="ev">♿</span>}
                  </button>
                ))}
              </div>
            ) : (
              <p className="note">등록된 출구 정보가 없습니다.</p>
            )}
          </>
        )}
        <p className="note disclaimer">
          <Icon name="info" size={14} /> 출구 위치·번호와 노선 방향은 OpenStreetMap 실측 데이터, 계단·대합실 배치와 깊이는 일반적인 역 구조로 그린 모식도입니다. 실제 현장 안내를 함께 확인하세요.
        </p>
      </Sheet>
    </div>
  )
}
