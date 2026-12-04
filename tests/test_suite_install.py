"""Real host loader registration for the complete distribution."""

import importlib.metadata
from pathlib import Path

import yaml
from deerflow.config.app_config import AppConfig
from deerflow.extensions.loader import ExtensionSpec, load_extensions
from deerflow.knowledge.providers import resolve_knowledge_provider

ENTRY = "deerflow_extension_knowledge_suite:install"
LEGACY = (
    "deerflow-extension-knowledge-center",
    "deerflow-extension-knowledge-platform",
    "deerflow-extension-knowledge-management",
    "deerflow-extension-weknora",
)


def load(config):
    return load_extensions([ExtensionSpec(name="knowledge-suite", use=ENTRY, required=True, config=config)])


def test_single_loader_registers_the_compatibility_surface(monkeypatch):
    monkeypatch.setenv("KNOWLEDGE_PLATFORM_DATABASE_URL", "postgresql://test.invalid/suite")
    loaded, diagnostics = load({"management_enabled": True, "retrieval": {"use_platform_catalog": True}})
    assert not diagnostics
    plugins = {contribution.namespace: contribution for source, contribution in loaded.plugins if source == ENTRY}
    assert set(plugins) == {"knowledge-management", "knowledge-platform", "knowledge-center"}
    ui = plugins["knowledge-center"].frontend
    assert ui.module == "knowledge-center.v1"
    assert ui.entry == "static/index.mjs"
    ((source, (provider_id, provider)),) = loaded.knowledge_providers
    assert source == ENTRY and provider_id == "weknora"
    assert provider.settings.use_platform_catalog
    ((source, router),) = loaded.routers
    assert source == ENTRY
    routes = {(route.path, method) for route in router.routes for method in route.methods}
    for route in [
        ("/libraries", "GET"),
        ("/models", "GET"),
        ("/retrieval/settings", "PUT"),
        ("/libraries/{resource}/documents/{document}/chunks", "GET"),
        ("/libraries/{resource}/wiki/graph", "GET"),
        ("/spaces/{space}/resources/{resource}/files", "POST"),
    ]:
        assert ("/api/extensions/knowledge-platform" + route[0], route[1]) in routes


def test_default_installed_config_is_browse_only(monkeypatch):
    monkeypatch.setenv("KNOWLEDGE_PLATFORM_DATABASE_URL", "postgresql://test.invalid/suite")
    loaded, diagnostics = load({})
    assert not diagnostics
    assert {item.namespace for _, item in loaded.plugins} == {"knowledge-platform", "knowledge-center"}
    assert loaded.knowledge_providers[0][1][1].settings.use_platform_catalog


def test_installed_metadata_has_a_single_entry_and_no_legacy_dependency():
    package = importlib.metadata.distribution("deerflow-extension-knowledge-suite")
    assert [(ep.name, ep.value) for ep in package.entry_points if ep.group == "deerflow.extensions"] == [("knowledge-suite", ENTRY)]
    assert not any(requirement.lower().startswith(LEGACY) for requirement in package.requires)


def test_sample_config_resolves_the_installed_chat_provider(monkeypatch):
    monkeypatch.setenv("KNOWLEDGE_PLATFORM_DATABASE_URL", "postgresql://test.invalid/suite")
    config = Path(__file__).resolve().parents[1] / "config.example.yaml"
    if not config.is_file():
        config = Path("/suite-install/config.example.yaml")
    app_config = AppConfig.model_validate({"sandbox": {"use": "deerflow.sandbox.local:LocalSandboxProvider"}, **yaml.safe_load(config.read_text())})
    (spec,) = app_config.plugins
    loaded, diagnostics = load_extensions([spec])
    assert not diagnostics
    assert resolve_knowledge_provider(app_config, extensions=loaded) is loaded.knowledge_providers[0][1][1]


def test_management_disabled_cannot_use_separately_enabled_namespace(monkeypatch):
    from deerflow_extension_api.auth import (
        EXTENSION_PLUGIN_AUTHZ_RESOLVER_ASYNC_KEY,
        EXTENSION_PRINCIPAL_RESOLVER_KEY,
        ExtensionPrincipal,
    )
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    monkeypatch.setenv("KNOWLEDGE_PLATFORM_DATABASE_URL", "postgresql://test.invalid/suite")
    loaded, _ = load({})
    app = FastAPI()
    setattr(app.state, EXTENSION_PRINCIPAL_RESOLVER_KEY, lambda _: ExtensionPrincipal("admin", is_admin=True))
    scopes = []

    async def permitted(request, namespace, scope):
        scopes.append((namespace, scope))
        return True

    setattr(app.state, EXTENSION_PLUGIN_AUTHZ_RESOLVER_ASYNC_KEY, permitted)
    app.include_router(loaded.routers[0][1])
    result = TestClient(app).get("/api/extensions/knowledge-platform/models")
    assert result.status_code == 403
    assert scopes == [("knowledge-platform", "read")]
