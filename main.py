"""P1 FastAPI entry point for the fictional OrbitalShield lab."""

from collections.abc import AsyncIterator
from contextlib import ExitStack, asynccontextmanager
import os
from pathlib import Path

from fastapi import APIRouter, FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from api.contracts import (
    ErrorDetail, ErrorResponse, FindingsResponse, HealthCheck, ImportTopologyRequest,
    IncidentRequest, KeysStatusResponse, ProtectResponse, RecoveryExecuteRequest,
    ReportsResponse, ResultsResponse, TopologyRisksResponse,
)
from models.operations import Incident, RecoveryPlan, RecoveryReceipt, Report, RunReference, RunState
from models.topology import Identifier, KeySource, Topology
from orchestration.integrations import Integrations
from orchestration.storage import StateStore
from orchestration.workflow import Workflow, WorkflowError


WORKFLOW_ERRORS = {
    "missing_resource": 404,
    "conflict": 409,
    "dependency_unavailable": 503,
    "integration_failed": 502,
}

router = APIRouter(
    prefix="/api",
    responses={
        404: {"model": ErrorResponse, "description": "Resource missing"},
        409: {"model": ErrorResponse, "description": "Version, state, or resource conflict"},
        422: {"model": ErrorResponse, "description": "Invalid request"},
        502: {"model": ErrorResponse, "description": "Integration failed or returned invalid data"},
        503: {"model": ErrorResponse, "description": "Integration unavailable"},
    },
)


@router.get("/topology", response_model=Topology, operation_id="getTopology", tags=["topology"])
async def get_topology(request: Request, topology_version: Identifier | None = None) -> Topology:
    return request.app.state.workflow.topology(topology_version)


@router.post(
    "/topology/import", response_model=RunState, status_code=201,
    operation_id="importTopology", tags=["topology"],
)
async def import_topology(request: Request, body: ImportTopologyRequest) -> RunState:
    return request.app.state.workflow.import_topology(body.topology)


@router.get("/runs/{run_id}", response_model=RunState, operation_id="getRun", tags=["workflow"])
async def get_run(request: Request, run_id: Identifier) -> RunState:
    return request.app.state.workflow.state(run_id)


@router.get(
    "/topology/risks", response_model=TopologyRisksResponse, operation_id="getTopologyRisks", tags=["topology"],
)
async def get_topology_risks(request: Request) -> TopologyRisksResponse:
    return TopologyRisksResponse(findings=await request.app.state.workflow.topology_risks())


@router.post("/security/scan", response_model=FindingsResponse, operation_id="scanSecurity", tags=["security"])
async def scan_security(request: Request, body: RunReference) -> FindingsResponse:
    return FindingsResponse(findings=await request.app.state.workflow.scan(body))


@router.post("/security/protect", response_model=ProtectResponse, operation_id="protectSecurity", tags=["security"])
async def protect_security(request: Request, body: RunReference) -> ProtectResponse:
    status = await request.app.state.workflow.protect(body)
    return ProtectResponse(**body.model_dump(), status=status)


@router.post("/security/retest", response_model=ResultsResponse, operation_id="retestSecurity", tags=["security"])
async def retest_security(request: Request, body: RunReference) -> ResultsResponse:
    return ResultsResponse(results=await request.app.state.workflow.retest(body))


@router.get("/keys/status", response_model=KeysStatusResponse, operation_id="getKeyStatus", tags=["keys"])
async def get_key_status(request: Request) -> KeysStatusResponse:
    return KeysStatusResponse(providers=await request.app.state.workflow.key_status())


@router.post(
    "/incidents", response_model=Incident, status_code=201,
    operation_id="createIncident", tags=["incidents"],
)
async def create_incident(request: Request, body: IncidentRequest) -> Incident:
    return await request.app.state.workflow.declare_incident(body, body.type, body.target_id)


@router.post("/recovery/optimize", response_model=RecoveryPlan, operation_id="optimizeRecovery", tags=["recovery"])
async def optimize_recovery(request: Request, body: RunReference) -> RecoveryPlan:
    return await request.app.state.workflow.optimize(body)


@router.post(
    "/recovery/execute", response_model=RecoveryReceipt, status_code=202,
    operation_id="executeRecovery", tags=["recovery"],
)
async def execute_recovery(request: Request, body: RecoveryExecuteRequest) -> RecoveryReceipt:
    return await request.app.state.workflow.execute(body, body.plan_id, body.plan_version)


@router.post(
    "/recovery/validate", response_model=ResultsResponse,
    operation_id="validateRecovery", tags=["recovery"],
)
async def validate_recovery(request: Request, body: RunReference) -> ResultsResponse:
    return ResultsResponse(results=await request.app.state.workflow.validate(body))


@router.get("/results", response_model=ResultsResponse, operation_id="getResults", tags=["results"])
async def get_results(request: Request, run_id: Identifier | None = None) -> ResultsResponse:
    return ResultsResponse(results=request.app.state.workflow.results(run_id))


@router.post(
    "/reports/generate", response_model=Report, status_code=201,
    operation_id="generateReport", tags=["reports"],
)
async def generate_report(request: Request, body: RunReference) -> Report:
    return await request.app.state.workflow.report(body)


@router.get("/reports", response_model=ReportsResponse, operation_id="getReports", tags=["reports"])
async def get_reports(request: Request, run_id: Identifier | None = None) -> ReportsResponse:
    return ReportsResponse(reports=request.app.state.workflow.reports(run_id))


def create_app(
    database_path: Path | None = None,
    *,
    integrations: Integrations | None = None,
    lab_mode: str = "disabled",
    enable_qkd: bool = True,
) -> FastAPI:
    @asynccontextmanager
    async def lifespan(application: FastAPI) -> AsyncIterator[None]:
        path = database_path
        if path is None:
            path = Path(os.environ.get("ORBITALSHIELD_DB", ".orbitalshield/backend.sqlite3"))
        services = integrations
        if services is None and lab_mode != "disabled":
            from orchestration.adapters.demo import build_demo_integrations

            services = build_demo_integrations(KeySource(lab_mode))
        with ExitStack() as resources:
            services = services or Integrations()
            if enable_qkd:
                from orchestration.adapters.key_manager import build_qkd_services

                qkd = build_qkd_services(resources)
                application.state.qkd_manager = qkd.manager
                services = qkd.attach(services)
            if integrations is None:  # callers passing their own integrations keep full control
                from orchestration.adapters.optimizer import attach_optimizer

                services = attach_optimizer(services)
            application.state.workflow = Workflow(StateStore(path), services)
            yield

    application = FastAPI(title="OrbitalShield C3-ORBIT", version="0.1.0", lifespan=lifespan)

    @application.get("/health", response_model=HealthCheck, operation_id="getHealth", tags=["system"])
    async def health() -> HealthCheck:
        return HealthCheck()

    @application.exception_handler(WorkflowError)
    async def workflow_error(_request: Request, error: WorkflowError) -> JSONResponse:
        body = ErrorResponse(error=ErrorDetail(code=error.code, message=str(error)))
        return JSONResponse(body.model_dump(mode="json"), status_code=WORKFLOW_ERRORS[error.code])

    @application.exception_handler(RequestValidationError)
    async def validation_error(_request: Request, _error: RequestValidationError) -> JSONResponse:
        body = ErrorResponse(error=ErrorDetail(
            code="validation_error", message="Request does not match the API contract",
        ))
        return JSONResponse(body.model_dump(mode="json"), status_code=422)

    application.include_router(router)
    if enable_qkd:
        from security.qkd_api import create_qkd_router

        async def get_qkd_manager(request: Request):
            return request.app.state.qkd_manager

        qkd_router = create_qkd_router(get_qkd_manager)
        if qkd_router.prefix != "/api/keys/qkd":
            raise RuntimeError("Use the P5 router from current master with the /api/keys/qkd prefix")
        application.include_router(qkd_router)
    return application


app = create_app(lab_mode=os.environ.get("ORBITALSHIELD_LAB_MODE", "disabled"))
