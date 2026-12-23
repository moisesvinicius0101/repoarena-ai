import { useEffect, useId, useState } from 'react'
import type { Entry } from './audit'
import { sampleTrend } from './samples'

type Period = keyof typeof sampleTrend
type Point = { title: string; values?: number[] }

export function trends(history: Entry[], current: Entry, period: Period, demo: boolean): Point[] {
  const dataset = sampleTrend[period]
  const repository = current.data.repository.toLowerCase()
  const matching = history.filter((e) => e.data.repository.toLowerCase() === repository)
  const month = period === 'Monthly'
  const date = new Date(current.time)
  date.setHours(0, 0, 0, 0)
  if (month) date.setDate(1)
  const days = period === 'Weekly' ? 7 : 1
  if (days === 7) date.setDate(date.getDate() - ((date.getDay() + 6) % 7))
  function boundary(offset: number) {
    const d = new Date(date)
    if (month) d.setMonth(d.getMonth() + offset)
    else d.setDate(d.getDate() + days * offset)
    return d
  }
  return dataset.map((pair, i) => {
    const start = boundary(i + 1 - dataset.length)
    const end = boundary(i + 2 - dataset.length)
    const entry = matching.find((e) => e.time >= +start && e.time < +end && e.time <= current.time)
    const title = start.toLocaleDateString(
      'en-US',
      month ? { month: 'short' } : days === 1 ? { weekday: 'short' } : { month: 'short', day: 'numeric' },
    )
    const counts = (e: Entry) => [e.data.security.findings.length, e.data.architecture.findings.length]
    const values = demo ? (i === dataset.length - 1 ? counts(current) : pair) : entry && counts(entry)
    return { title, values }
  })
}

// Cubic interpolation with horizontal tangents at each plotted audit.
function curve(points: { x: number; y: number }[]) {
  return points
    .map(({ x, y }, i) => {
      if (!i) return 'M ' + x + ' ' + y
      const last = points[i - 1]
      const dx = (x - last.x) * 0.45
      return ' C ' + (last.x + dx) + ' ' + last.y + ', ' + (x - dx) + ' ' + y + ', ' + x + ' ' + y
    })
    .join('')
}

function Series({ points, index, max }: { points: Point[]; index: number; max: number }) {
  const groups: { x: number; y: number }[][] = []
  points.forEach(({ values }, i) => {
    if (!values) return
    if (!points[i - 1]?.values) groups.push([])
    groups.at(-1)!.push({ x: (1000 * i) / (points.length - 1), y: 200 - (200 * values[index]) / max })
  })
  const id = useId()
  const [color, core, light, accent] =
    index === 0 ? ['#ffbce8', '#ff57b1', '#ffb3ee', '#ff966b'] : ['#b7b4ff', '#6a61ff', '#ae97ff', '#46dfff']
  const shapes = groups
    .filter((g) => g.length > 1)
    .map((g) => ({
      line: curve(g),
      area: curve(g) + ' L ' + g.at(-1)!.x + ' 200 L ' + g[0].x + ' 200 Z',
    }))
  const line = shapes.map((s) => s.line).join(' ')
  const area = shapes.map((s) => s.area).join(' ')
  return (
    <div
      className={'series series-' + index + (groups.flat().length === 1 ? ' solitary' : '')}
      style={{ color }}
    >
      {line && (
        <svg viewBox="0 0 1000 200" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient id={id + '-fill'} x1="0" y1="0" x2="0" y2="1">
              <stop stopColor={core} stopOpacity=".42" />
              <stop stopColor={core} offset=".6" stopOpacity=".14" />
              <stop offset="1" stopColor={core} stopOpacity="0" />
            </linearGradient>
            <linearGradient
              id={id + '-lights'}
              gradientUnits="userSpaceOnUse"
              x1="0"
              x2="420"
              y1="0"
              y2="90"
              spreadMethod="reflect"
            >
              <stop stopColor={light} stopOpacity=".16" />
              <stop offset=".3" stopColor={core} stopOpacity=".68" />
              <stop offset=".47" stopColor={accent} stopOpacity=".65" />
              <stop offset=".64" stopColor={core} stopOpacity=".1" />
              <stop offset="1" stopColor={light} stopOpacity=".5" />
            </linearGradient>
            <linearGradient id={id + '-fade'} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="200">
              <stop stopColor="white" />
              <stop offset=".58" stopColor="white" stopOpacity=".67" />
              <stop offset="1" stopColor="white" stopOpacity="0" />
            </linearGradient>
            <clipPath id={id + '-clip'}>
              <path d={area} />
            </clipPath>
            <mask id={id + '-mask'} maskUnits="userSpaceOnUse" x="0" y="0" width="1000" height="200">
              <rect width="1000" height="200" fill={'url(#' + id + '-fade)'} />
            </mask>
            <filter
              id={id + '-mist'}
              x="-20%"
              y="-80%"
              width="140%"
              height="280%"
              filterUnits="userSpaceOnUse"
            >
              <feGaussianBlur stdDeviation="13 12" />
            </filter>
          </defs>
          <path d={area} fill={'url(#' + id + '-fill)'} />
          <g clipPath={'url(#' + id + '-clip)'} mask={'url(#' + id + '-mask)'}>
            <g filter={'url(#' + id + '-mist)'}>
              <path
                d={line}
                transform="translate(0 10)"
                fill="none"
                stroke={core}
                strokeWidth="28"
                opacity=".64"
              />
              <rect
                className="aurora-curtain"
                x="-440"
                width="1900"
                height="204"
                fill={'url(#' + id + '-lights)'}
                opacity=".52"
              />
              <path
                d={line}
                transform="translate(0 29)"
                fill="none"
                stroke={'url(#' + id + '-lights)'}
                strokeWidth="20"
                opacity=".85"
              />
            </g>
          </g>
          <path
            d={line}
            className="series-halo"
            fill="none"
            stroke={core}
            strokeWidth="6"
            vectorEffect="non-scaling-stroke"
          />
          <path d={line} fill="none" stroke={color} strokeWidth="2.1" vectorEffect="non-scaling-stroke" />
        </svg>
      )}
      {groups.flat().map(({ x, y }) => (
        <i key={x} style={{ left: x / 10 + '%', top: y / 2 + '%' }} />
      ))}
    </div>
  )
}

export function TrendChart(props: { history: Entry[]; current: Entry; demo: boolean }) {
  const [period, setPeriod] = useState<Period>('Monthly')
  const [active, setActive] = useState<number>()
  const points = trends(props.history, props.current, period, props.demo)
  const max = Math.max(1, Math.ceil(Math.max(...points.flatMap((p) => p.values ?? [])) / 5)) * 5
  const single = points.filter((p) => p.values).length === 1
  return (
    <section className="panel chart" aria-label="Finding counts by audit period">
      <div className="chart-top flex-between">
        <h2>Findings over time</h2>
        <div className="tabs">
          {(['Daily', 'Weekly', 'Monthly'] as const).map((p) => (
            <button
              key={p}
              aria-pressed={period === p}
              onClick={() => {
                setActive(undefined)
                setPeriod(p)
              }}
            >
              {p}
            </button>
          ))}
        </div>
      </div>
      <div className="legend">
        <span>Security</span>
        <span>Architecture</span>
      </div>
      <div
        className={'plot ' + (period === 'Monthly' ? 'months' : '')}
        onPointerLeave={() => setActive(undefined)}
      >
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="gridline" style={{ top: i * 20 + '%' }}>
            <span>{max - (i * max) / 5}</span>
          </div>
        ))}
        <Series key={props.current.data.audit_id + period + 1} points={points} max={max} index={1} />
        <Series key={props.current.data.audit_id + period + 0} points={points} max={max} index={0} />
        {single && (
          <p className="first-audit">Your first audit for this period. Run another later to see a trend.</p>
        )}
        {points.map(({ title, values }, i) => {
          const x = (100 * i) / (points.length - 1)
          return (
            <div key={i} className="position" style={{ left: x + '%' }}>
              <span className="xlabel">{title}</span>
              <button
                className="hit"
                style={{ width: 100 / (points.length - 1) + '%' }}
                aria-label={
                  title +
                  (values ? ': ' + values[0] + ' security, ' + values[1] + ' architecture' : ': No audit')
                }
                onPointerEnter={() => setActive(i)}
                onFocus={() => setActive(i)}
                onBlur={() => setActive(undefined)}
                onClick={() => setActive(i)}
                onKeyDown={(e) => e.key === 'Escape' && setActive(undefined)}
              />
              {active === i && (
                <div className="plot-guide">
                  <div className="plot-tip" style={x > 55 ? { right: 8 } : { left: 8 }}>
                    <strong>{title}</strong>
                    {values ? (
                      <>
                        <span>
                          Security <b>{values[0]}</b>
                        </span>
                        <span>
                          Architecture <b>{values[1]}</b>
                        </span>
                      </>
                    ) : (
                      'No audit'
                    )}
                  </div>
                </div>
              )}
            </div>
          )
        })}
      </div>
    </section>
  )
}

export function Gauge({ score }: { score: number }) {
  const [shown, setShown] = useState(0)
  useEffect(() => {
    const preference = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    let frame: number
    let start: number | undefined
    function draw(now: number) {
      start ??= now
      const t = Math.min((now - start) / 1550, 1)
      setShown(t === 1 ? score : score * (1 - (1 - t) ** 3))
      if (t < 1) frame = requestAnimationFrame(draw)
    }
    function run() {
      if (frame !== undefined) cancelAnimationFrame(frame)
      if (preference?.matches || !window.requestAnimationFrame || score === 0) setShown(score)
      else {
        start = undefined
        frame = requestAnimationFrame(draw)
      }
    }
    run()
    preference?.addEventListener('change', run)
    return () => {
      if (frame !== undefined) cancelAnimationFrame(frame)
      preference?.removeEventListener('change', run)
    }
  }, [score])
  const angle = Math.PI * (1 - shown / 100)
  return (
    <div className="gauge" role="img" aria-label={'Portfolio readiness ' + score + ' out of 100'}>
      <svg viewBox="0 0 252 144" aria-hidden="true">
        <defs>
          <linearGradient id="meter">
            <stop stopColor="#f6b7ea" />
            <stop offset=".58" stopColor="#ceb1f6" />
            <stop offset="1" stopColor="#979cf3" />
          </linearGradient>
        </defs>
        {Array.from({ length: 41 }, (_, i) => (
          <path
            key={i}
            d={i % 5 ? 'M 126 10 v4' : 'M 126 7 v7'}
            stroke={i * 2.5 <= shown ? '#bdaadd' : '#616165'}
            strokeWidth="1.25"
            transform={'rotate(' + (4.5 * i - 90) + ' 126 126)'}
          />
        ))}
        <g fill="none" strokeWidth="14" strokeLinecap="round">
          <path d="M 28 126 A98 98 0 0 1 224 126" stroke="#363639" />
          {shown > 0 && (
            <path
              d="M 28 126 A98 98 0 0 1 224 126"
              stroke="url(#meter)"
              pathLength="100"
              className="score-arc"
              strokeDasharray={shown + ' 100'}
            />
          )}
        </g>
        <circle
          cx={126 + 98 * Math.cos(angle)}
          cy={126 - 98 * Math.sin(angle)}
          r="5.3"
          fill="#1c1c1e"
          stroke="#fff"
          strokeWidth="2.5"
        />
      </svg>
      <div>
        <strong>{shown === score ? score : Math.floor(shown)}</strong>
        <span>/100</span>
      </div>
    </div>
  )
}
