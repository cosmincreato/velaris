"""The default app wires the P3 optimizer; apps built with explicit integrations are left alone."""

import asyncio
import builtins

from main import create_app
from orchestration.adapters.optimizer import attach_optimizer
from orchestration.integrations import Integrations


def _workflow_integrations(tmp_path, **kwargs):
    app = create_app(tmp_path / "state.sqlite3", **kwargs)

    async def read():
        async with app.router.lifespan_context(app):
            return app.state.workflow.integrations

    return asyncio.run(read())


def test_default_app_wires_optimizer(tmp_path):
    assert _workflow_integrations(tmp_path).optimize is not None


def test_explicit_integrations_are_not_changed(tmp_path):
    assert _workflow_integrations(tmp_path, integrations=Integrations(), enable_qkd=False).optimize is None


def test_missing_ortools_leaves_optimizer_unwired(monkeypatch):
    real_import = builtins.__import__

    def no_optimizer(name, *args, **kwargs):
        if name.startswith("optimizer"):
            raise ImportError("ortools not installed")
        return real_import(name, *args, **kwargs)

    monkeypatch.setattr(builtins, "__import__", no_optimizer)
    assert attach_optimizer(Integrations()).optimize is None


def test_existing_optimizer_is_kept():
    async def custom(_context):
        return None

    assert attach_optimizer(Integrations(optimize=custom)).optimize is custom
