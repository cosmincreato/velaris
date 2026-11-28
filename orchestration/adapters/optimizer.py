"""Bind the P3 recovery optimizer to Integrations.optimize.

The optimizer reads live key availability through the already-wired key_status integration (P5), so
QKD outages applied by the key manager change the plan. If OR-Tools is not installed (slim backend
image), optimize stays unwired and the endpoint keeps answering 503 dependency_unavailable.
"""

from dataclasses import replace
import logging

from orchestration.integrations import Integrations

log = logging.getLogger(__name__)


def attach_optimizer(integrations: Integrations) -> Integrations:
    if integrations.optimize is not None:
        return integrations
    try:
        from optimizer.integration import make_optimize
    except ImportError as error:
        log.warning("Recovery optimizer not wired: %s", error)
        return integrations
    return replace(integrations, optimize=make_optimize(key_status=integrations.key_status))
