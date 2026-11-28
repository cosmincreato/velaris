import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { DeviceInspector } from './components/DeviceInspector'
import { SessionNote, TopBar } from './components/TopBar'
import { SpaceMap } from './components/SpaceMap'
import { TransmissionTimeline } from './components/TransmissionTimeline'
import { QkdPanel } from './components/QkdPanel'
import { links as staticLinks, nodes as staticNodes, payloadPath as staticPath } from './data/topology'
import { api, ApiError, NEXT_STEP } from './lib/api'
import { buildScene, keyLabel, pickPayloadPath } from './lib/topologyLayout'
import demoTopology from '../../fixtures/topology_p1_demo.json'

const RUN_KEY = 'orbitalshield.run'

const STAGES = [
  { id: 'imported', number: '01', label: 'Topology imported', shortLabel: 'Import' },
  { id: 'detected', number: '02', label: 'Plaintext scan done', shortLabel: 'Detect' },
  { id: 'protected', number: '03', label: 'Protection applied', shortLabel: 'Protect' },
  { id: 'retested', number: '04', label: 'Retest complete', shortLabel: 'Retest' },
  { id: 'incident', number: '05', label: 'Incident declared', shortLabel: 'Incident' },
  { id: 'planned', number: '06', label: 'Recovery planned', shortLabel: 'Plan' },
  { id: 'recovered', number: '07', label: 'Recovery executed', shortLabel: 'Recover' },
  { id: 'validated', number: '08', label: 'Recovery validated', shortLabel: 'Validate' },
  { id: 'reported', number: '09', label: 'Report generated', shortLabel: 'Report' },
]

function clock() {
  return new Date().toLocaleTimeString('en-GB', { hour12: false })
}

function loadStoredRun() {
  try {
    return JSON.parse(window.localStorage.getItem(RUN_KEY)) || null
  } catch {
    return null
  }
}

function storeRun(run, extra = {}) {
  window.localStorage.setItem(RUN_KEY, JSON.stringify({ run_id: run.run_id, topology_version: run.topology_version, ...extra }))
}

function App() {
  const [connection, setConnection] = useState('connecting') // connecting | online | offline
  const [run, setRun] = useState(null)
  const [topology, setTopology] = useState(null)
  const [incidents, setIncidents] = useState([])
  const [plan, setPlan] = useState(null)
  const [busyStep, setBusyStep] = useState(null)
  const [selectedId, setSelectedId] = useState(null)
  const [packet, setPacket] = useState(null)
  const [qkd, setQkd] = useState({ metrics: null, status: null, audit: null })
  const [qkdAvailable, setQkdAvailable] = useState(false)
  const [log, setLog] = useState([{ time: clock(), tag: 'System', text: 'Connecting to backend…', tone: 'muted' }])
  const [notice, setNotice] = useState('')
  const animationRef = useRef(null)
  const noticeTimer = useRef(null)

  const online = connection === 'online'
  const scene = useMemo(() => {
    if (!online) return { nodes: staticNodes, links: staticLinks, path: staticPath }
    const built = buildScene(topology, incidents)
    return { ...built, path: pickPayloadPath(topology, built.nodes) }
  }, [online, topology, incidents])

  const selectedNode = scene.nodes.find((node) => node.id === selectedId) || scene.nodes[0]
  const nextStep = run ? NEXT_STEP[run.stage] : null

  const showNotice = useCallback((message) => {
    setNotice(message)
    window.clearTimeout(noticeTimer.current)
    noticeTimer.current = window.setTimeout(() => setNotice(''), 3200)
  }, [])

  const appendLog = useCallback((tag, text, tone = 'muted') => {
    setLog((current) => [...current, { time: clock(), tag, text, tone }].slice(-12))
  }, [])

  const reportError = useCallback((step, error) => {
    const text = error instanceof ApiError ? `${error.message} (${error.status || error.code})` : String(error)
    appendLog(step, text, 'red')
    showNotice(`${step} failed: ${text}`)
    if (error instanceof ApiError && error.code === 'offline') setConnection('offline')
  }, [appendLog, showNotice])

  // Visual only: a packet travelling the real route the backend just acted on.
  const animatePacket = useCallback((path, phase) => {
    if (path.length < 2) return
    if (animationRef.current) window.cancelAnimationFrame(animationRef.current)
    const edges = path.length - 1
    const total = 1400 * edges
    const started = performance.now()
    const tick = (now) => {
      const elapsed = now - started
      if (elapsed >= total) {
        setPacket(null)
        animationRef.current = null
        return
      }
      const edge = Math.min(edges - 1, Math.floor(elapsed / 1400))
      setPacket({ edge, progress: (elapsed - edge * 1400) / 1400, phase })
      animationRef.current = window.requestAnimationFrame(tick)
    }
    animationRef.current = window.requestAnimationFrame(tick)
  }, [])

  const startNewRun = useCallback(async () => {
    const state = await api.importTopology(demoTopology)
    storeRun(state)
    setIncidents([])
    setPlan(null)
    appendLog('Import', `Run ${state.run_id.slice(0, 8)} started on ${state.topology_version}`, 'cyan')
    return state
  }, [appendLog])

  // Pull P5's read-only QKD telemetry. 404 (QKD disabled) or offline => honest empty panel, no fake numbers.
  const refreshQkd = useCallback(async () => {
    const [m, s, a] = await Promise.allSettled([api.qkdMetrics(50), api.qkdStatus(), api.qkdAudit(100)])
    const metrics = m.status === 'fulfilled' ? m.value : null
    const status = s.status === 'fulfilled' ? s.value : null
    const audit = a.status === 'fulfilled' ? a.value : null
    if (metrics || status) {
      setQkd({ metrics, status, audit })
      setQkdAvailable(true)
    } else {
      setQkdAvailable(false)
      const offline = [m, s, a].some((r) => r.status === 'rejected' && r.reason instanceof ApiError && r.reason.code === 'offline')
      if (offline) setConnection('offline')
    }
  }, [])

  const connect = useCallback(async () => {
    setConnection('connecting')
    try {
      await api.health()
    } catch (error) {
      setConnection('offline')
      appendLog('System', 'Backend unreachable · showing local demo data', 'red')
      return
    }
    try {
      const stored = loadStoredRun()
      let state = null
      // A run on an older demo topology can't be stepped by the lab; start fresh instead.
      if (stored && stored.topology_version === demoTopology.topology_version) {
        try {
          state = await api.run(stored.run_id)
          setIncidents(stored.incidents || [])
          setPlan(stored.plan || null)
          appendLog('System', `Resumed run ${state.run_id.slice(0, 8)} · stage ${state.stage}`, 'cyan')
        } catch (error) {
          if (!(error instanceof ApiError) || error.status !== 404) throw error
        }
      }
      if (!state) state = await startNewRun()
      const topo = await api.topology(state.topology_version)
      setRun(state)
      setTopology(topo)
      setConnection('online')
      appendLog('Topology', `${topo.satellites.length} satellites · ${topo.gateways.length} gateways · ${topo.clients.length} clients · ${topo.routes.length} routes`, 'muted')
      api.keyStatus().then(
        (keys) => appendLog('Keys', keys.providers.map((p) => `${p.id}:${p.status}`).join(' · ') || 'No providers', 'amber'),
        (error) => appendLog('Keys', `Key status: ${error.message}`, 'muted'),
      )
      refreshQkd()
    } catch (error) {
      reportError('Connect', error)
    }
  }, [appendLog, reportError, startNewRun, refreshQkd])

  useEffect(() => {
    connect()
    return () => {
      if (animationRef.current) window.cancelAnimationFrame(animationRef.current)
      window.clearTimeout(noticeTimer.current)
    }
  }, [connect])

  const refreshRun = useCallback(async (current, extra) => {
    const state = await api.run(current.run_id)
    setRun(state)
    const stored = loadStoredRun() || {}
    storeRun(state, { incidents: stored.incidents, plan: stored.plan, ...extra })
    return state
  }, [])

  const incidentTarget = () => {
    const node = selectedNode
    if (node?.type === 'satellite') return { type: 'satellite_loss', target: node }
    if (node?.type === 'ground') return { type: 'gateway_quarantined', target: node }
    const fallback = scene.nodes.find((n) => n.type === 'satellite')
    return fallback ? { type: 'satellite_loss', target: fallback } : null
  }

  const runStep = async (stepId) => {
    if (!run || busyStep) return
    setBusyStep(stepId)
    const step = Object.values(NEXT_STEP).find((s) => s.id === stepId)
    const label = step?.label || stepId
    try {
      let extra = {}
      if (stepId === 'scan') {
        const { findings } = await api.scan(run)
        const plaintext = findings.filter((f) => f.observed_encryption === 'plaintext').length
        appendLog('Detect', `${findings.length} findings · ${plaintext} plaintext routes`, findings.length ? 'amber' : 'cyan')
        animatePacket(scene.path, 'plain')
      } else if (stepId === 'protect') {
        const result = await api.protect(run)
        appendLog('Protect', `Protection ${result.status}`, 'amber')
        animatePacket(scene.path, 'encrypt')
      } else if (stepId === 'retest' || stepId === 'validate') {
        const { results } = await (stepId === 'retest' ? api.retest(run) : api.validate(run))
        const passed = results.filter((r) => r.verdict === 'pass').length
        appendLog(stepId === 'retest' ? 'Retest' : 'Validate', `${passed}/${results.length} checks passed`, passed === results.length ? 'cyan' : 'red')
        animatePacket(scene.path, 'relay')
      } else if (stepId === 'incident') {
        const choice = incidentTarget()
        if (!choice) throw new Error('No satellite or gateway to target')
        const incident = await api.incident(run, choice.type, choice.target.id)
        const next = [...incidents, incident]
        setIncidents(next)
        extra = { incidents: next }
        setSelectedId(choice.target.id)
        appendLog('Incident', `${incident.type.replace('_', ' ')} · ${incident.target_id}`, 'red')
      } else if (stepId === 'optimize') {
        const result = await api.optimize(run)
        setPlan(result)
        extra = { plan: result }
        const keys = [...new Set(result.allocations.map((a) => keyLabel(a.key_source)).filter(Boolean))].join('/')
        appendLog('Recover', `Plan ${result.plan_id}: ${result.allocations.length} allocations${keys ? ` (${keys})` : ''} · ${result.rejected_routes.length} routes rejected`, 'amber')
      } else if (stepId === 'execute') {
        if (!plan) throw new Error('No recovery plan in this browser session; run optimize again in a new run')
        const receipt = await api.execute(run, plan)
        appendLog('Execute', `Plan ${receipt.plan_id} ${receipt.status}`, 'cyan')
        animatePacket(scene.path, 'relay')
      } else if (stepId === 'report') {
        const report = await api.report(run)
        appendLog('Report', `${report.restorations.length} restorations · ${report.results.length} results · ${report.evidence_refs.length} evidence refs`, 'cyan')
      }
      const state = await refreshRun(run, extra)
      refreshQkd()
      showNotice(`${label} complete · stage ${state.stage}`)
    } catch (error) {
      reportError(label, error)
      refreshRun(run).catch(() => {})
    } finally {
      setBusyStep(null)
    }
  }

  const newRun = async () => {
    if (busyStep) return
    setBusyStep('import')
    try {
      const state = await startNewRun()
      setRun(state)
      setTopology(await api.topology(state.topology_version))
      showNotice('New run started')
    } catch (error) {
      reportError('Import', error)
    } finally {
      setBusyStep(null)
    }
  }

  const checkKeys = async () => {
    try {
      const { providers } = await api.keyStatus()
      appendLog('Keys', providers.map((p) => `${p.id}:${p.status}`).join(' · ') || 'No providers', 'amber')
      refreshQkd()
    } catch (error) {
      reportError('Key status', error)
    }
  }

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.key === 'Escape') setSelectedId(null)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const isolatedCount = scene.nodes.filter((node) => node.isolated).length
  const target = online ? incidentTarget() : null

  return (
    <div className="relative min-h-screen text-space-text">
      <div className="app-bg" aria-hidden="true" />
      <TopBar
        connection={connection}
        run={run}
        nextStep={nextStep}
        busyStep={busyStep}
        incidentLabel={target ? target.target.id : null}
        onNext={() => nextStep && runStep(nextStep.id)}
        onIncident={() => runStep('incident')}
        onKeys={checkKeys}
        onNewRun={newRun}
        onReconnect={connect}
      />

      <main className="mx-auto grid max-w-[1680px] gap-5 px-5 py-6 sm:px-8 sm:py-8 lg:grid-cols-[minmax(0,1fr)_360px] lg:px-10 lg:py-9">
        <section className="min-w-0">
          <div className="mb-5 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
            <div className="max-w-[640px]">
              <span className="kicker">{online ? `Live · run ${run?.run_id.slice(0, 8)} · ${run?.topology_version}` : 'Offline · local demo data'}</span>
              <h1 className="mt-3 font-display text-[clamp(1.9rem,3.4vw,3.3rem)] font-semibold leading-[1.04] tracking-[-0.02em] text-space-text">
                A secure message, <span className="text-space-teal">traced home</span> through orbit.
              </h1>
              <p className="mt-3 max-w-[560px] text-[13.5px] leading-6 text-space-muted">
                Gateways, satellites and client services come from the backend topology; lines are the routes between them.
                Step the workflow from the top bar: detect, protect, inject an incident, recover and validate.
              </p>
            </div>
            <SessionNote isolated={isolatedCount} />
          </div>

          <div className="stage panel--notch relative min-h-[560px] shadow-panel sm:min-h-[640px]">
            <SpaceMap nodes={scene.nodes} links={scene.links} payloadPath={scene.path} selectedId={selectedNode?.id} packet={packet} onSelect={setSelectedId} />
            <span className="corner corner--tl" />
            <span className="corner corner--tr" />
            <span className="corner corner--bl" />
            <span className="corner corner--br" />
            <div className="scanline" aria-hidden="true" />

            <div className="pointer-events-none absolute left-6 top-6 z-[4] flex flex-wrap items-center gap-x-4 gap-y-1.5">
              <span className="hud-chip"><b>{String(scene.nodes.length).padStart(2, '0')}</b> DEVICES</span>
              <span className="hud-chip text-space-edge">/</span>
              <span className="hud-chip"><b>{String(scene.links.length).padStart(2, '0')}</b> LINKS</span>
              <span className="hud-chip text-space-edge">/</span>
              <span className="hud-chip"><b>{String(topology?.routes.length ?? 1).padStart(2, '0')}</b> ROUTES</span>
            </div>
            <div className="pointer-events-none absolute bottom-6 left-6 z-[4] flex flex-wrap gap-x-4 gap-y-2 font-mono text-[9px] tracking-[0.08em] text-space-muted">
              <span className="inline-flex items-center gap-2"><i className="legend-dot" style={{ background: '#6ea8ff' }} /> GATEWAY</span>
              <span className="inline-flex items-center gap-2"><i className="legend-dot" style={{ background: '#4fe3c7' }} /> SATELLITE</span>
              <span className="inline-flex items-center gap-2"><i className="legend-dot" style={{ background: '#ffb15c' }} /> CLIENT</span>
              <span className="inline-flex items-center gap-2"><i className="legend-line" style={{ background: '#4fe3c7' }} /> HIGHLIGHTED ROUTE</span>
            </div>
            <div className="pointer-events-none absolute bottom-6 right-6 z-[4] hidden text-right font-mono text-[9px] leading-5 tracking-[0.08em] text-space-dim sm:block">
              <p>CLICK A SATELLITE OR GATEWAY TO TARGET THE INCIDENT</p>
              <p><span className="text-space-muted">ESC</span> CLEAR SELECTION</p>
            </div>
          </div>
        </section>

        {selectedNode && <DeviceInspector node={selectedNode} log={log} plan={plan} />}
      </main>

      <QkdPanel metrics={qkd.metrics} status={qkd.status} audit={qkd.audit} online={online} qkdAvailable={qkdAvailable} />

      <TransmissionTimeline stages={STAGES} stage={run?.stage} status={run?.status} online={online} />

      <div className={`notice ${notice ? 'notice--visible' : ''}`} role="status" aria-live="polite">{notice}</div>
    </div>
  )
}

export default App
