// Thin client for the P1 FastAPI backend (see api/openapi.json in the repo root).
// Requests go through the Vite proxy, so paths are relative.

export class ApiError extends Error {
  constructor(status, code, message) {
    super(message)
    this.status = status
    this.code = code
  }
}

async function request(method, path, body) {
  let response
  try {
    response = await fetch(path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    })
  } catch {
    throw new ApiError(0, 'offline', 'Backend unreachable')
  }
  const text = await response.text()
  let data = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    // Non-JSON body (e.g. proxy error page) falls through to the generic error below.
  }
  if (!response.ok) {
    const error = data?.error
    if (response.status >= 500 && !error) throw new ApiError(0, 'offline', 'Backend unreachable')
    throw new ApiError(response.status, error?.code || 'http_error', error?.message || `HTTP ${response.status}`)
  }
  return data
}

const ref = (run) => ({ run_id: run.run_id, topology_version: run.topology_version })

export const api = {
  health: () => request('GET', '/health'),
  importTopology: (topology) => request('POST', '/api/topology/import', { topology }),
  topology: (version) => request('GET', `/api/topology?topology_version=${encodeURIComponent(version)}`),
  run: (runId) => request('GET', `/api/runs/${encodeURIComponent(runId)}`),
  risks: () => request('GET', '/api/topology/risks'),
  keyStatus: () => request('GET', '/api/keys/status'),
  // P5 QKD detail routes (read-only; never return key bytes). QKD is emulated.
  qkdStatus: () => request('GET', '/api/keys/qkd/status'),
  qkdMetrics: (history = 50) => request('GET', `/api/keys/qkd/metrics?history=${history}`),
  qkdAudit: (limit = 100) => request('GET', `/api/keys/qkd/audit?limit=${limit}`),
  scan: (run) => request('POST', '/api/security/scan', ref(run)),
  protect: (run) => request('POST', '/api/security/protect', ref(run)),
  retest: (run) => request('POST', '/api/security/retest', ref(run)),
  incident: (run, type, targetId) => request('POST', '/api/incidents', { ...ref(run), type, target_id: targetId }),
  optimize: (run) => request('POST', '/api/recovery/optimize', ref(run)),
  execute: (run, plan) => request('POST', '/api/recovery/execute', { ...ref(run), plan_id: plan.plan_id, plan_version: plan.version }),
  validate: (run) => request('POST', '/api/recovery/validate', ref(run)),
  report: (run) => request('POST', '/api/reports/generate', ref(run)),
}

// Workflow order enforced by the backend (orchestration/workflow.py STAGES).
// Each entry: the stage the run must be in -> the step that advances it.
export const NEXT_STEP = {
  imported: { id: 'scan', label: 'Scan', pillar: 'Detect' },
  detected: { id: 'protect', label: 'Protect', pillar: 'Protect' },
  protected: { id: 'retest', label: 'Retest', pillar: 'Protect' },
  retested: { id: 'incident', label: 'Inject incident', pillar: 'Incident' },
  incident: { id: 'optimize', label: 'Optimize recovery', pillar: 'Recover' },
  planned: { id: 'execute', label: 'Execute plan', pillar: 'Recover' },
  recovered: { id: 'validate', label: 'Validate', pillar: 'Validate' },
  validated: { id: 'report', label: 'Generate report', pillar: 'Report' },
}
