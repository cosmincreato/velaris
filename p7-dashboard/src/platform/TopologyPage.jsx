import { useEffect, useMemo, useState } from 'react'
import { SpaceMap } from '../components/SpaceMap'
import { PROGRAMME_SATELLITES } from '../globe/programmeSatellites'
import { buildScene, routePath, segmentKey } from '../lib/topologyLayout'
import { buildGlobeEvidence } from '../lib/globeEvidence'
import demoGeography from '../data/demoPositions.json'
import { GlobeLegend, linkAppearance } from '../console/GlobeInspector'
import { brokenNode, breakImpact, clientName, missionState, routeStates } from '../console/mission'
import { DiagramLegend, NetworkDiagram, topologyNode } from '../console/NetworkDiagram'
import { ConnectionPanel } from './ConnectionPanel'
import { EuSpaceData, GalileoDeviceSummary } from './EuSpaceData'
import { ProgrammePanel } from './ProgrammePanel'
import {
  connectionStatus, deviceRoutes, deviceStatus, policyForClient, routeFindings, routeRetest, TONE_DOT,
} from './status'
import { Badge, EmptyState, EndpointChain, KeyValue, SearchField, Section, SelectField, StatusLegend } from './ui'

const DEVICE_TYPES = ['satellite', 'gateway', 'terminal', 'client']
const TYPE_LABEL = { satellite: 'Satellite', gateway: 'Gateway', terminal: 'Terminal', client: 'Client' }
const FILTERS = [
  ['all', 'All security states'], ['not_assessed', 'Not assessed'], ['assessment_running', 'Assessment running'],
  ['assessed', 'Assessed'], ['vulnerable', 'Vulnerable'], ['warning', 'Warning'], ['validation_pending', 'Validation pending'],
  ['secured', 'Secured'], ['degraded', 'Degraded'], ['unavailable', 'Unavailable'],
]

function deviceEntries(session) {
  if (!session) return []
  return [
    ...session.topology.satellites.map((item) => ({ kind: 'satellite', id: item.id, name: item.name, item })),
    ...session.topology.gateways.map((item) => ({ kind: 'gateway', id: item.id, name: item.name, item })),
    ...session.topology.terminals.map((item) => ({ kind: 'terminal', id: item.id, name: item.name, item })),
    ...session.topology.clients.map((item) => ({ kind: 'client', id: item.id, name: clientName(item.id), item })),
  ]
}

function DevicePanel({ session, platform, node, modelPosition, navigate, onClose, euSpace }) {
  const status = deviceStatus(session, node.kind, node.ref, platform.activeJob)
  const routes = deviceRoutes(session, node.kind, node.ref)
  const policy = node.kind === 'client' ? policyForClient(session.topology, node.ref) : null
  const item = node.item
  return (
    <div className="space-y-3">
      <div className="panel p-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-[21px] font-semibold leading-tight text-space-text">{item.name || node.ref}</h2>
            <p className="mt-0.5 font-mono text-[11px] text-space-dim">{node.ref}</p>
          </div>
          <Badge status={status} />
        </div>
        {node.kind === 'satellite' && (
          <figure className="mt-4">
            <img className="block aspect-[2/1] w-full rounded-lg border border-space-line bg-[#080d17] object-contain"
              src="/satellite-relay.webp" width={768} height={384} alt="Schematic spacecraft with a silver chassis, antenna and two solar panel wings" />
            <figcaption className="mt-1.5 text-[11px] text-space-dim">Satellite model illustration</figcaption>
          </figure>
        )}
        <div className="mt-3">
          <KeyValue rows={[
            ['Type', TYPE_LABEL[node.kind]],
            ['P2 model position', modelPosition?.orbit ? `${modelPosition.orbit} · ${Math.abs(modelPosition.lon)}°${modelPosition.lon < 0 ? 'W' : 'E'}` : null],
            ['Declared availability', item.status || 'unknown'],
            ['Capacity', item.capacity_mbps != null ? `${item.capacity_mbps} Mbps` : null],
            ['Priority', item.priority],
            ['Bandwidth', item.bandwidth_mbps != null ? `${item.bandwidth_mbps} Mbps` : null],
            ['Failure domains', (item.failure_domains || []).join(', ') || 'None declared'],
            ['Connections', routes.length],
          ]} />
        </div>
        <GalileoDeviceSummary galileo={euSpace?.galileo} deviceId={item.id} kind={node.kind} />
        {policy && (
          <div className="mt-3 rounded-lg border border-space-line bg-space-panel px-3 py-2.5 text-[12px] leading-relaxed text-space-muted">
            <p className="text-[11px] uppercase tracking-[0.1em] text-space-dim">Policy {policy.id}</p>
            <p className="mt-1">Encryption {policy.encryption_required ? 'required' : 'not required'} · authentication {policy.authentication_required ? 'required' : 'not required'} · allowed sources {policy.allowedLabels.join(', ')}</p>
          </div>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className="btn" onClick={() => navigate('infrastructure')}>Open inventory</button>
          <button type="button" className="btn" onClick={onClose}>Close</button>
        </div>
      </div>
      <Section title="Connections through this device" hint="Select a multi-hop connection to assess or protect it.">
        {routes.length ? (
          <ul className="space-y-2">
            {routes.map((route) => {
              const routeStatus = connectionStatus(session, route, platform.activeJob)
              const retest = routeRetest(session, route.id)
              return (
                <li key={route.id}>
                  <button type="button" className="w-full rounded-lg border border-space-line bg-space-panel px-3 py-2 text-left transition-colors hover:border-space-edge"
                    onClick={() => platform.setSelection({ kind: 'route', id: route.id })}>
                    <span className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-[11px] text-space-text">{route.id}</span>
                      <Badge status={routeStatus} />
                    </span>
                    <span className="mt-1 block"><EndpointChain topology={session.topology} route={route} compact /></span>
                    <span className="mt-1 block text-[11px] text-space-dim">{route.status} · {routeFindings(session, route.id).length} finding(s) · {retest ? `retest ${retest.verdict}` : 'not retested'}</span>
                  </button>
                </li>
              )
            })}
          </ul>
        ) : <p className="text-[13px] text-space-dim">No routes go through this device.</p>}
      </Section>
    </div>
  )
}

function EdgePanel({ session, platform, edge, evidence }) {
  const from = topologyNode(session.topology, edge.from)
  const to = topologyNode(session.topology, edge.to)
  const routes = edge.routes.map((id) => session.topology.routes.find((route) => route.id === id)).filter(Boolean)
  return (
    <div className="space-y-3">
      <div className="panel p-5">
        <h2 className="text-[18px] font-semibold leading-tight text-space-text">
          {from?.item?.name || edge.from.split(':')[1]} → {to?.item?.name || edge.to.split(':')[1]}
        </h2>
        <p className="mt-2 text-[12px] leading-relaxed text-space-muted">
          This is one physical segment of the topology. A connection (route) is the multi-hop path from a satellite to a
          client. {routes.length === 1 ? 'One route uses this segment.' : `${routes.length} routes share this segment.`}
        </p>
        <div className="mt-3">
          <KeyValue rows={[
            ['Segment state', evidence?.label || edge.state],
            ['Routes sharing it', routes.length],
            ['From', edge.from],
            ['To', edge.to],
          ]} />
        </div>
        {evidence && <p className="mt-2 text-[12px] leading-relaxed text-space-muted">{evidence.detail}</p>}
      </div>
      <Section title="Connections on this segment" hint="Selecting a route opens its assessment and remediation workspace.">
        <ul className="space-y-2">
          {routes.map((route) => {
            const status = connectionStatus(session, route, platform.activeJob)
            return (
              <li key={route.id}>
                <button type="button" className="w-full rounded-lg border border-space-line bg-space-panel px-3 py-2 text-left transition-colors hover:border-space-edge"
                  onClick={() => platform.setSelection({ kind: 'route', id: route.id })}>
                  <span className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-[11px] text-space-text">{route.id}</span>
                    <Badge status={status} />
                  </span>
                  <span className="mt-1 block"><EndpointChain topology={session.topology} route={route} compact /></span>
                </button>
              </li>
            )
          })}
        </ul>
      </Section>
    </div>
  )
}

function ContextEmpty({ session }) {
  const mission = missionState(session.run)
  return (
    <Section title="Select a connection" hint="Keeps the selected connection in place while a job runs.">
      <p className="text-[13px] leading-relaxed text-space-muted">
        Pick a multi-hop connection from the list or click a link segment on the graph. You can then inspect its
        declared configuration, run a security assessment and, only if a current finding is actionable, apply
        quantum-safe protection.
      </p>
      <div className="mt-4 rounded-lg border border-space-line bg-space-panel px-3.5 py-3">
        <p className="text-[11px] uppercase tracking-[0.1em] text-space-dim">Current run stage</p>
        <p className="mt-1 text-[14px] text-space-text">{mission.stage ? `${mission.stage.label} · ${session.run.stage}` : 'Complete'}</p>
        <p className="mt-1 text-[12px] leading-relaxed text-space-muted">
          {session.run.stage === 'imported'
            ? 'No assessment has run. Select a connection to start one.'
            : 'Assessment evidence is available. Select a vulnerable connection to inspect remediation, or a secured connection to see its verification.'}
        </p>
      </div>
      <div className="mt-4"><StatusLegend /></div>
    </Section>
  )
}

export function TopologyPage({ platform, navigate, euSpace }) {
  const { session, activeJob, selection } = platform
  const [view, setView] = useState(() => {
    try { return window.localStorage.getItem('velaris.view') === 'graph' ? 'graph' : 'globe' }
    catch { return 'globe' }
  })
  const [tab, setTab] = useState('connections')
  const [query, setQuery] = useState('')
  const [security, setSecurity] = useState('all')
  const states = useMemo(() => routeStates(session), [session])
  const broken = useMemo(() => brokenNode(session?.incident), [session?.incident])

  const chooseView = (next) => {
    setView(next)
    try { window.localStorage.setItem('velaris.view', next) } catch { /* optional */ }
  }

  const lostClients = useMemo(() => {
    if (!session || !broken) return null
    const lost = new Set(breakImpact(session, broken)?.clients)
    for (const allocation of session.plan?.allocations || []) {
      if (session.run.stage !== 'incident' && session.run.stage !== 'planned') lost.delete(allocation.client_id)
    }
    return lost
  }, [session, broken])
  const unservedClients = useMemo(() => {
    if (!session?.plan) return null
    const served = new Set(session.plan.allocations.map((allocation) => allocation.client_id))
    return new Set(session.topology.clients.filter((client) => !served.has(client.id)).map((client) => client.id))
  }, [session])
  const topology = session?.topology
  const modelPositions = topology?.topology_version === demoGeography.topology_version ? demoGeography.positions : null
  const globe = useMemo(() => {
    if (!topology || view !== 'globe') return null
    const scene = buildScene(topology)
    if (modelPositions) scene.nodes = scene.nodes.map((node) => ({ ...node, modelPosition: modelPositions[node.id] }))
    return scene
  }, [topology, modelPositions, view])
  const evidence = useMemo(() => buildGlobeEvidence(session, { pendingStep: platform.pendingStep }),
    [session, platform.pendingStep])
  const nodeDetails = useMemo(() => new Map([...evidence.devices].map(([id, node]) =>
    [id, { type: node.role, status: node.status, security: node.label }])), [evidence.devices])
  const galileoSource = euSpace?.galileo
  const copernicusSource = euSpace?.copernicus
  const globeOverlays = useMemo(() => ({
    copernicus: copernicusSource?.scene?.footprint
      ? {
        footprint: copernicusSource.scene.footprint,
        bbox: copernicusSource.scene.bbox,
        label: copernicusSource.scene.id,
      }
      : null,
    galileo: galileoSource?.status === 'connected'
      ? (galileoSource.sites || []).map((site) => ({
        id: site.id, lat: site.latitude, lon: site.longitude, status: site.status, usableSvs: site.usable_svs,
      }))
      : null,
  }), [galileoSource, copernicusSource])

  const devices = useMemo(() => deviceEntries(session).map((entry) => ({
    ...entry,
    status: deviceStatus(session, entry.kind, entry.id, activeJob),
  })), [session, activeJob])
  const routeRows = useMemo(() => (session?.topology.routes || []).map((route) => ({
    route,
    status: connectionStatus(session, route, activeJob),
  })), [session, activeJob])

  const filteredDevices = devices.filter((entry) => {
    if (security !== 'all' && entry.status.code !== security) return false
    const text = `${entry.id} ${entry.name} ${entry.item.status || ''}`.toLowerCase()
    return !query || text.includes(query.toLowerCase())
  })
  const filteredRoutes = routeRows.filter(({ route, status }) => {
    if (security !== 'all' && status.code !== security) return false
    const text = `${route.id} ${route.satellite_id} ${route.gateway_id} ${route.terminal_id} ${route.client_id} ${clientName(route.client_id)}`.toLowerCase()
    return !query || text.includes(query.toLowerCase())
  })

  const route = selection?.kind === 'route' ? session?.topology.routes.find((item) => item.id === selection.id) : null
  const device = selection?.kind === 'device' ? (session ? topologyNode(session.topology, selection.id) : null) : null
  const edge = selection?.kind === 'edge' ? selection : null
  const programme = selection?.kind === 'programme' ? PROGRAMME_SATELLITES.find((item) => item.id === selection.id) : null
  const gatewayId = euSpace?.galileo?.gateways?.find((gateway) => (session?.topology?.gateways || []).some((item) => item.id === gateway.id))?.id || null
  const deviceId = device?.id || null
  const selectedLink = selection?.from && selection?.to ? segmentKey(selection.from, selection.to) : null
  const routeSegmentKeys = route ? evidence.routes.get(route.id)?.segmentKeys : null
  // A job on the selected connection (assessment, protection, recovery validation) animates on the Globe.
  const testRunning = Boolean(route && activeJob && (!activeJob.connectionId || activeJob.connectionId === route.id))
  const linkTones = useMemo(() => new Map([...evidence.segments].map(([key, segment]) => [
    key,
    { ...linkAppearance(segment), related: Boolean(routeSegmentKeys?.includes(key)) },
  ])), [evidence.segments, routeSegmentKeys])

  useEffect(() => {
    if (!session || !selection) return
    const valid = selection.kind === 'route'
      ? session.topology.routes.some((item) => item.id === selection.id)
      : selection.kind === 'device' ? Boolean(topologyNode(session.topology, selection.id))
        : selection.kind === 'edge' ? (selection.routes || []).some((id) => session.topology.routes.some((item) => item.id === id))
          : selection.kind === 'programme' ? PROGRAMME_SATELLITES.some((item) => item.id === selection.id)
            : false
    if (!valid) platform.clearSelection()
  }, [session, selection, platform])

  if (!session) {
    return (
      <EmptyState
        title="No network to display"
        body="Import infrastructure or load the demo network first. The topology workspace needs a run with devices and routes."
        action={<button type="button" className="btn btn--primary" onClick={() => navigate('import')}>Import Infrastructure</button>}
        secondary={<button type="button" className="btn" disabled={platform.busy || platform.connection !== 'online'}
          onClick={async () => { const imported = await platform.loadDemo(); if (imported) navigate('topology') }}>Load Demo Infrastructure</button>}
      />
    )
  }

  const selectRoute = (id) => platform.setSelection({ kind: 'route', id })
  const onSelectEdge = (item) => {
    setTab('connections')
    if (item.routes.length === 1) platform.setSelection({ kind: 'route', id: item.routes[0], from: item.from, to: item.to })
    else platform.setSelection({ kind: 'edge', key: item.key, routes: item.routes, from: item.from, to: item.to, state: item.state })
  }
  const selectGlobeLink = (key) => {
    const segment = evidence.segments.get(key)
    if (segment) onSelectEdge({ ...segment, routes: segment.routeIds })
  }
  const selectGlobeDevice = (id) => {
    setTab('devices')
    platform.setSelection({ kind: 'device', id })
  }
  const selectProgramme = (id) => {
    chooseView('globe')
    platform.setSelection({ kind: 'programme', id })
  }
  const selectGateway = (id) => {
    setTab('devices')
    platform.setSelection({ kind: 'device', id: `gateway:${id}` })
  }

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          {(platform.isDemo || activeJob) && (
            <div className="flex flex-wrap items-center gap-2">
              {platform.isDemo && <span className="rounded-full border border-space-gold/50 px-2 py-0.5 text-[10px] uppercase tracking-[0.12em] text-space-gold">Demo network</span>}
              {activeJob && <span className="rounded-full border border-space-sky/50 px-2 py-0.5 text-[10px] uppercase tracking-[0.12em] text-space-sky">Operation running</span>}
            </div>
          )}
          <h1 className="mt-2 text-[27px] font-semibold leading-tight text-space-text">Select, assess and protect a connection</h1>
          <p className="mt-1 break-all text-[12px] text-space-dim">{session.topology.topology_version} · {session.run.run_id} · {session.topology.routes.length} connections</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn" onClick={() => navigate('assessments')}>Assessments</button>
          <button type="button" className="btn" onClick={() => navigate('import')}>Import / replace</button>
        </div>
      </header>

      <div className="grid gap-4 lg:grid-cols-[260px_minmax(0,1fr)] xl:grid-cols-[270px_minmax(0,1fr)_400px]">
        <aside className="panel p-4 lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto" aria-label="Infrastructure and connections">
          <div className="space-y-3">
            <SearchField value={query} onChange={setQuery} placeholder="Search devices or connections" label="Search network" />
            <div className="inline-flex w-full rounded-full border border-space-edge p-0.5" role="group" aria-label="Network list">
              <button type="button" aria-pressed={tab === 'devices'} onClick={() => setTab('devices')}
                className={`flex-1 rounded-full px-2.5 py-1 text-[12px] transition-colors ${tab === 'devices' ? 'bg-space-teal text-space-abyss' : 'text-space-muted hover:text-space-text'}`}>
                Devices <span className="text-[10px] opacity-70">{devices.length}</span>
              </button>
              <button type="button" aria-pressed={tab === 'connections'} onClick={() => setTab('connections')}
                className={`flex-1 rounded-full px-2.5 py-1 text-[12px] transition-colors ${tab === 'connections' ? 'bg-space-teal text-space-abyss' : 'text-space-muted hover:text-space-text'}`}>
                Connections <span className="text-[10px] opacity-70">{routeRows.length}</span>
              </button>
            </div>
            <SelectField label="Security filter" value={security} onChange={setSecurity} options={FILTERS} />

            {tab === 'devices' ? (
              <ul className="space-y-1" aria-label="Devices">
                {filteredDevices.map((entry) => {
                  const id = `${entry.kind}:${entry.id}`
                  const active = selection?.kind === 'device' && selection.id === id
                  return (
                    <li key={id}>
                      <button type="button" aria-pressed={active} onClick={() => platform.setSelection({ kind: 'device', id })}
                        className={`w-full rounded-lg border px-2.5 py-2 text-left transition-colors ${active ? 'border-space-sky bg-space-sky/10' : 'border-transparent hover:border-space-edge hover:bg-space-raised/60'}`}>
                        <span className="flex items-center justify-between gap-2">
                          <span className="truncate text-[12px] text-space-text">{entry.name}</span>
                          <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full" style={{ background: TONE_DOT[entry.status.tone] }} />
                        </span>
                        <span className="mt-0.5 flex items-center justify-between gap-2 text-[10px] text-space-dim">
                          <span>{TYPE_LABEL[entry.kind]} · {entry.id}</span>
                          <span>{entry.status.routes} conn.</span>
                        </span>
                      </button>
                    </li>
                  )
                })}
                {!filteredDevices.length && <li className="px-1 py-3 text-[12px] text-space-dim">No devices match this filter.</li>}
              </ul>
            ) : (
              <ul className="space-y-1" aria-label="Connections">
                {filteredRoutes.map(({ route: item, status }) => {
                  const active = selection?.kind === 'route' && selection.id === item.id
                  return (
                    <li key={item.id}>
                      <button type="button" aria-pressed={active} onClick={() => selectRoute(item.id)}
                        className={`w-full rounded-lg border px-2.5 py-2 text-left transition-colors ${active ? 'border-space-sky bg-space-sky/10' : 'border-transparent hover:border-space-edge hover:bg-space-raised/60'}`}>
                        <span className="flex items-center justify-between gap-2">
                          <span className="truncate font-mono text-[11px] text-space-text">{item.satellite_id} · {item.gateway_id}</span>
                          <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full" style={{ background: TONE_DOT[status.tone] }} />
                        </span>
                        <span className="mt-0.5 block truncate text-[10px] text-space-dim">{clientName(item.client_id)} · {item.terminal_id}</span>
                        <span className="mt-1 block truncate text-[10px]" style={{ color: TONE_DOT[status.tone] }}>{status.label}</span>
                      </button>
                    </li>
                  )
                })}
                {!filteredRoutes.length && <li className="px-1 py-3 text-[12px] text-space-dim">No connections match this filter.</li>}
              </ul>
            )}
            <div className="border-t border-space-line pt-3"><StatusLegend /></div>
          </div>
        </aside>

        <section className="min-w-0 space-y-3" aria-label="Network visualization">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex rounded-full border border-space-edge p-0.5" role="group" aria-label="Network view">
              {[['graph', 'Graph'], ['globe', 'Globe']].map(([id, text]) => (
                <button key={id} type="button" aria-pressed={view === id} onClick={() => chooseView(id)}
                  className={`rounded-full px-3.5 py-1 text-[12px] transition-colors ${view === id ? 'bg-space-teal text-space-abyss' : 'text-space-muted hover:text-space-text'}`}>
                  {text}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-space-dim">
              {view === 'globe' ? 'Drag to rotate. Select a device or link to inspect it.' : 'Click a device or link segment to inspect it.'}
            </p>
          </div>

          <div className="stage p-3 sm:p-4">
            {view === 'graph' ? (
              <NetworkDiagram topology={session.topology} states={states} broken={broken}
                lostClients={lostClients} unservedClients={unservedClients}
                highlight={route ? new Set([route.id]) : null}
                selectedId={deviceId || (route ? routePath(route)[0] : null)} selectedEdge={selectedLink}
                targets={false}
                onSelect={(node) => platform.setSelection({ kind: 'device', id: node.id })}
                onSelectEdge={onSelectEdge} />
            ) : globe ? (
              <>
                <div className="relative h-[clamp(340px,55vh,600px)] overflow-hidden rounded-xl">
                  <SpaceMap nodes={globe.nodes} links={globe.links} path={testRunning ? routePath(route) : session.path} travel={testRunning} linkTones={linkTones}
                    overlays={globeOverlays}
                    selectedId={deviceId} selectedLink={selectedLink || routeSegmentKeys?.[0]} nodeDetails={nodeDetails}
                    selectedProgramme={programme?.id || null} onSelectProgramme={selectProgramme}
                    affectedId={broken ? `${broken.kind}:${broken.id}` : null}
                    onSelect={selectGlobeDevice} onSelectLink={selectGlobeLink} />
                </div>
                <div className="mt-3 space-y-2">
                  <GlobeLegend segments={evidence.segments} selected={Boolean(deviceId || selectedLink || route)} />
                  <p className="text-[11px] leading-relaxed text-space-dim">
                    {modelPositions ? 'Gateway sites and GEO slots come from the P2 simulation. Other placements and sizes are schematic.' : 'Device positions, orbits and sizes are schematic.'}{' '}
                    <a href="/earth/CREDITS.txt" target="_blank" rel="noreferrer" className="underline">Earth imagery · NASA</a>
                  </p>
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    <span className="text-space-dim">Representative EU assets:</span>
                    {PROGRAMME_SATELLITES.map((item) => (
                      <button key={item.id} type="button" aria-pressed={programme?.id === item.id} onClick={() => selectProgramme(item.id)}
                        className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 transition-colors ${programme?.id === item.id ? 'border-space-sky bg-space-sky/10 text-space-text' : 'border-space-edge text-space-muted hover:text-space-text'}`}>
                        <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full" style={{ background: item.accent }} />
                        {item.name} · {item.badge}
                      </button>
                    ))}
                    <span className="text-space-dim">illustrative orbits</span>
                  </div>
                </div>
              </>
            ) : null}
            {view === 'graph' && <div className="mt-3 space-y-2 border-t border-space-line pt-3">
              <DiagramLegend states={states} />
              <StatusLegend />
            </div>}
          </div>

          <EuSpaceData euSpace={euSpace} compact />

          <div className="panel p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[12px] text-space-muted">Selected: {programme ? `${programme.name} · ${programme.subtitle}` : route ? route.id : device ? device.item.name || device.ref : edge ? `${edge.from} → ${edge.to}` : 'none'}</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className="btn" disabled={!selection} onClick={() => platform.clearSelection()}>Clear selection</button>
                <button type="button" className="btn" onClick={() => navigate('monitoring')}>Simulation controls</button>
              </div>
            </div>
          </div>
        </section>

        <aside className="min-w-0 space-y-4 xl:sticky xl:top-4 xl:max-h-[calc(100vh-2rem)] xl:overflow-y-auto" aria-label="Contextual details">
          {programme ? (
            <ProgrammePanel programme={programme} euSpace={euSpace} navigate={navigate} gatewayId={gatewayId}
              onSelectGateway={selectGateway} onClose={() => platform.clearSelection()} />
          ) : route ? (
            <ConnectionPanel platform={platform} route={route} navigate={navigate} euSpace={euSpace} onClose={() => platform.clearSelection()} />
          ) : device ? (
            <DevicePanel session={session} platform={platform} node={device} modelPosition={modelPositions?.[device.id]}
              euSpace={euSpace} navigate={navigate} onClose={() => platform.clearSelection()} />
          ) : edge ? (
            <EdgePanel session={session} platform={platform} edge={edge} evidence={evidence.segments.get(selectedLink)} />
          ) : (
            <ContextEmpty session={session} />
          )}
        </aside>
      </div>
    </div>
  )
}
