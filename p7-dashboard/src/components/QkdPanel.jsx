import { useEffect, useState } from 'react'
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'

// Colours from the app's design tokens (see tailwind.config.js / styles.css).
const TEAL = '#4fe3c7'
const GOLD = '#ffb15c'
const CORAL = '#ff7a6b'
const GRID = 'rgba(140, 160, 220, 0.12)'
const AXIS = '#565f80'
const ABORT_THRESHOLD = 0.11 // QBER abort threshold from docs/qkd-emulator.md

const DASH = '—'

function fmtBps(v) {
  if (v == null || Number.isNaN(v)) return DASH
  if (v >= 1e6) return `${(v / 1e6).toFixed(2)} Mbps`
  if (v >= 1e3) return `${(v / 1e3).toFixed(1)} kbps`
  return `${Math.round(v)} bps`
}

function fmtSecs(v) {
  if (v == null || Number.isNaN(v)) return DASH
  return v < 1 ? `${v.toFixed(3)} s` : `${v.toFixed(1)} s`
}

function fmtPct(v) {
  if (v == null || Number.isNaN(v)) return DASH
  return `${(v * 100).toFixed(2)}%`
}

function fmtInt(v) {
  return v == null || Number.isNaN(v) ? DASH : String(v)
}

function fmtTime(ts) {
  if (ts == null) return ''
  const ms = ts > 1e12 ? ts : ts * 1000
  const d = new Date(ms)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString('en-GB', { hour12: false })
}

// Map one audit event to a readable security-feed line, using only real detail
// keys (see security/key_manager.py). Returns null for routine, non-notable events.
function notableEvent(event) {
  const d = event.details || {}
  const qber = typeof d.qber === 'number' ? ` (QBER ${(d.qber * 100).toFixed(1)}%)` : ''
  switch (event.event) {
    case 'eavesdropper_suspected':
      return d.attack === 'pns_suspected'
        ? { text: `PNS attack suspected — decoy-state estimate failed${qber}`, tone: 'bad' }
        : { text: `Eavesdropper suspected — intercept/resend${qber}`, tone: 'bad' }
    case 'key_blocked':
      return { text: `${d.requester_id || event.link_id || 'Client'} blocked: ${d.reason || 'policy'}`, tone: 'bad' }
    case 'session_source_changed':
      return d.downgrade
        ? { text: `Session downgraded ${d.from_source || 'QKD'} → ${d.to_source || 'PQC'}`, tone: 'warn' }
        : null
    case 'unverified_claim_ignored':
      return { text: `Fake ${String(d.claim || 'link-down').replace(/_/g, ' ')} claim ignored`, tone: 'ok' }
    case 'fault_injected':
      return { text: `Fault injected${d.fault ? `: ${String(d.fault).replace(/_/g, ' ')}` : ''}`, tone: 'warn' }
    case 'qkd_round':
      return d.aborted
        ? { text: `Round ${d.round_id ?? ''} aborted: ${String(d.abort_reason || 'unknown').replace(/_/g, ' ')}${qber}`, tone: 'warn' }
        : null
    default:
      return null
  }
}

const toneClass = {
  bad: 'text-space-coral',
  warn: 'text-space-gold',
  ok: 'text-space-teal',
  muted: 'text-space-muted',
}

function Tile({ label, value, tone }) {
  return (
    <div className="qkd-tile">
      <div className="qkd-tile__label">{label}</div>
      <div className="qkd-tile__value" style={tone ? { color: tone } : undefined}>{value}</div>
    </div>
  )
}

function ChartTooltip({ active, payload }) {
  if (!active || !payload || !payload.length) return null
  const point = payload[0].payload
  return (
    <div className="border border-space-edge bg-space-void/95 px-2.5 py-1.5 font-mono text-[10px] text-space-text">
      <div className="text-space-dim">ROUND {point.round_id}</div>
      <div>QBER {point.pct.toFixed(2)}%</div>
      {point.aborted && <div className="text-space-coral">ROUND ABORTED</div>}
    </div>
  )
}

function AbortDot({ cx, cy, payload }) {
  if (cx == null || cy == null) return null
  if (payload.aborted) return <circle cx={cx} cy={cy} r={4} fill={CORAL} stroke="#05060e" strokeWidth={1} />
  return <circle cx={cx} cy={cy} r={2} fill={TEAL} />
}

export function QkdPanel({ metrics, status, audit, online, qkdAvailable }) {
  const links = metrics?.links || []
  const [selected, setSelected] = useState(null)

  // Default/repair the selected link whenever the link set changes.
  useEffect(() => {
    if (!links.length) {
      if (selected !== null) setSelected(null)
      return
    }
    if (!links.some((l) => l.link_id === selected)) setSelected(links[0].link_id)
  }, [links, selected])

  const unavailable = !online || !qkdAvailable || !metrics
  const mLink = links.find((l) => l.link_id === selected) || links[0] || null
  const sLink = (status?.links || []).find((l) => l.link_id === (mLink?.link_id)) || null
  const history = mLink?.qber_history || []
  // QBER can be null (e.g. a link-offline abort) — keep it null, never plot it as 0%.
  const chartData = history.map((h) => ({
    round_id: h.round_id,
    pct: typeof h.qber === 'number' ? h.qber * 100 : null,
    aborted: Boolean(h.aborted),
  }))
  const peak = chartData.reduce((m, p) => (p.pct != null && p.pct > m ? p.pct : m), 0)
  const yMax = Math.max(14, Math.ceil(peak / 5) * 5)

  const feed = (audit || [])
    .filter((e) => !mLink || !e.link_id || e.link_id === mLink.link_id)
    .map((e) => ({ e, info: notableEvent(e) }))
    .filter((x) => x.info)
    .slice(-9)
    .reverse()

  const auditValid = metrics?.audit_valid

  return (
    <section
      className="relative z-10 border-t border-space-line/80 bg-space-void/40 px-5 py-6 backdrop-blur-sm sm:px-8 lg:px-10"
      aria-label="QKD link security"
    >
      <div className="mx-auto max-w-[1680px]">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <span className="kicker">QKD link security</span>
            <p className="mt-2 font-display text-[16px] font-medium text-space-text">
              Quantum key distribution <span className="text-space-dim">· BB84-lite</span>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="chip chip--emulated" title="No quantum hardware — BB84 statistics are simulated in an isolated lab (docs/qkd-emulator.md).">
              Emulated
            </span>
            {!unavailable && auditValid != null && (
              <span className={`chip ${auditValid ? 'chip--ok' : 'chip--bad'}`}>
                {auditValid ? 'Audit chain verified ✓' : 'Audit chain INVALID'}
              </span>
            )}
            {!unavailable && status?.pqc_configured != null && (
              <span className="chip">PQC {status.pqc_configured ? 'ready' : 'off'}</span>
            )}
            {!unavailable && status?.rekey_pending ? <span className="chip">Rekey pending · {status.rekey_pending}</span> : null}
          </div>
        </div>

        {unavailable ? (
          <p className="mt-5 font-mono text-[11px] tracking-[0.04em] text-space-dim">
            QKD telemetry unavailable — backend offline or QKD disabled on this run.
          </p>
        ) : (
          <>
            {links.length > 1 && (
              <div className="qkd-tabs mt-4" role="tablist" aria-label="QKD links">
                {links.map((l) => (
                  <button
                    key={l.link_id}
                    type="button"
                    role="tab"
                    aria-selected={l.link_id === mLink?.link_id}
                    className={`qkd-tab ${l.link_id === mLink?.link_id ? 'qkd-tab--active' : ''}`}
                    onClick={() => setSelected(l.link_id)}
                  >
                    {l.link_id}
                  </button>
                ))}
              </div>
            )}

            <div className="mt-4 grid gap-5 lg:grid-cols-[minmax(0,1fr)_330px]">
              <div className="min-w-0">
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                  <Tile label="Key rate" value={fmtBps(mLink?.key_rate_bps)} />
                  <Tile label="Time to fallback" value={fmtSecs(mLink?.time_to_fallback_s)} />
                  <Tile label="Mean QBER (ok)" value={fmtPct(mLink?.mean_qber_ok)} />
                  <Tile
                    label="Fallbacks / blocked"
                    value={`${fmtInt(mLink?.fallbacks)} / ${fmtInt(mLink?.blocked)}`}
                    tone={mLink?.blocked ? CORAL : undefined}
                  />
                  <Tile
                    label="Eavesdropper alerts"
                    value={fmtInt(mLink?.eavesdropper_alerts)}
                    tone={mLink?.eavesdropper_alerts ? CORAL : undefined}
                  />
                  <Tile
                    label="Key pool avail / cap"
                    value={sLink?.pool ? `${fmtInt(sLink.pool.available)} / ${fmtInt(sLink.pool.capacity)}` : DASH}
                  />
                </div>

                <div className="mt-4">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="font-mono text-[10px] tracking-[0.1em] text-space-dim">QBER PER ROUND · {mLink?.link_id}</span>
                    <span className="font-mono text-[9px] tracking-[0.08em] text-space-gold">— ABORT THRESHOLD 11%</span>
                  </div>
                  {chartData.length ? (
                    <div className="h-[200px] w-full" aria-label={`QBER per round for ${mLink?.link_id}`}>
                      <ResponsiveContainer width="100%" height="100%">
                        <LineChart data={chartData} margin={{ top: 6, right: 12, bottom: 2, left: -18 }}>
                          <CartesianGrid stroke={GRID} vertical={false} />
                          <XAxis
                            dataKey="round_id"
                            stroke={AXIS}
                            tick={{ fill: AXIS, fontSize: 9, fontFamily: 'IBM Plex Mono' }}
                            tickLine={false}
                            axisLine={{ stroke: GRID }}
                          />
                          <YAxis
                            domain={[0, yMax]}
                            stroke={AXIS}
                            tick={{ fill: AXIS, fontSize: 9, fontFamily: 'IBM Plex Mono' }}
                            tickLine={false}
                            axisLine={{ stroke: GRID }}
                            tickFormatter={(v) => `${v}%`}
                            width={46}
                          />
                          <Tooltip content={<ChartTooltip />} cursor={{ stroke: GRID }} />
                          <ReferenceLine y={ABORT_THRESHOLD * 100} stroke={GOLD} strokeDasharray="4 4" />
                          <Line
                            type="monotone"
                            dataKey="pct"
                            stroke={TEAL}
                            strokeWidth={2}
                            dot={<AbortDot />}
                            activeDot={{ r: 5, fill: TEAL, stroke: '#05060e', strokeWidth: 1 }}
                            isAnimationActive={false}
                          />
                        </LineChart>
                      </ResponsiveContainer>
                    </div>
                  ) : (
                    <p className="font-mono text-[11px] text-space-dim">No QBER rounds recorded yet — step the workflow to generate keys.</p>
                  )}
                  <p className="mt-2 font-mono text-[9px] tracking-[0.04em] text-space-dim">
                    {fmtInt(mLink?.rounds_total)} rounds · {fmtInt(mLink?.rounds_aborted)} aborted
                    {mLink?.abort_reasons && Object.keys(mLink.abort_reasons).length
                      ? ` (${Object.entries(mLink.abort_reasons).map(([k, v]) => `${k.replace(/_/g, ' ')} ${v}`).join(', ')})`
                      : ''}
                  </p>
                </div>
              </div>

              <div className="min-w-0">
                <span className="kicker">Security feed</span>
                <div className="mt-3 space-y-1.5">
                  {feed.length ? (
                    feed.map(({ e, info }) => (
                      <div key={e.seq ?? `${e.ts}-${e.event}`} className="flex gap-2 font-mono text-[10px] leading-4">
                        <span className="shrink-0 text-space-dim">{fmtTime(e.ts)}</span>
                        <span className={toneClass[info.tone] || 'text-space-muted'}>{info.text}</span>
                      </div>
                    ))
                  ) : (
                    <p className="font-mono text-[11px] text-space-dim">No security events yet.</p>
                  )}
                </div>
                {metrics?.audit_events != null && (
                  <p className="mt-3 font-mono text-[9px] tracking-[0.08em] text-space-dim">
                    {metrics.audit_events} events in HMAC-chained log
                  </p>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </section>
  )
}
