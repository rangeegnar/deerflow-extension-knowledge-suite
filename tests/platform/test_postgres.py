import importlib
import os
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Barrier
from urllib.parse import urlsplit, urlunsplit

import psycopg
import pytest
from psycopg.conninfo import conninfo_to_dict


@pytest.fixture
def database():
    dsn = os.getenv("RANGE_KNOWLEDGE_TEST_DSN")
    if os.getenv("KNOWLEDGE_SUITE_ISOLATED_TEST") != "1" or not dsn:
        pytest.skip("PostgreSQL integration requires tests/run-isolated.sh")
    if not conninfo_to_dict(dsn).get("dbname", "").startswith("rk_test_"):
        pytest.fail("Refusing to reset a database without the disposable rk_test_ prefix")
    with psycopg.connect(dsn, autocommit=True) as conn:
        conn.execute("DROP SCHEMA IF EXISTS knowledge_platform CASCADE")
    return dsn


def migration(name):
    module = importlib.import_module("deerflow_extension_knowledge_suite.platform.postgres")
    path = Path(module.__file__).with_name("migrations") / name
    assert path.is_file(), f"Missing packaged migration: {name}"
    return path.read_text()


def repo(dsn):
    module = importlib.import_module("deerflow_extension_knowledge_suite.platform.postgres")
    with psycopg.connect(dsn) as conn:
        conn.execute(migration("001_initial.sql"))
    return module, module.PostgresState(dsn)


def _table_names(conn):
    return [row[0] for row in conn.execute("SELECT tablename FROM pg_tables WHERE schemaname = 'knowledge_platform' ORDER BY tablename")]


def test_fresh_schema_has_a_single_state_table_and_tenant_seed(database):
    _, store = repo(database)
    with psycopg.connect(database) as conn:
        assert _table_names(conn) == ["state"]
    initial = store.read()
    assert initial.revision == 0
    assert initial.document == {"authorization_mode": "tenant_roles", "connections": []}


def test_reopen_retains_state_and_reapplying_baseline_does_not_reset_it(database):
    _, first = repo(database)
    initial = first.read()
    state = {"authorization_mode": "tenant_roles", "connections": [{"id": "weknora"}]}
    assert first.replace(state, expected_revision=initial.revision) == 1
    _, second = repo(database)
    reopened = second.read()
    assert reopened.revision == 1
    assert reopened.document == state


def test_stale_revision_rejected(database):
    module, state = repo(database)
    state.replace({"connections": [{"id": "new"}]}, expected_revision=0)
    with pytest.raises(module.RevisionConflict):
        state.replace({"connections": [{"id": "stale"}]}, expected_revision=0)
    assert state.read().revision == 1
    assert state.read().document["connections"] == [{"id": "new"}]


def test_concurrent_compare_and_swap_has_one_winner(database):
    module, state = repo(database)
    rendezvous = Barrier(2)

    def update(value):
        rendezvous.wait(timeout=8)
        try:
            return value, state.replace({"connections": [{"id": value}]}, expected_revision=0)
        except module.RevisionConflict:
            return value, None

    with ThreadPoolExecutor(max_workers=2) as pool:
        outcomes = dict(pool.map(update, ("first", "second")))
    winner = [name for name, revision in outcomes.items() if revision == 1]
    assert len(winner) == 1
    assert list(outcomes.values()).count(None) == 1
    assert state.read().document == {"connections": [{"id": winner[0]}]}


def test_upgrade_is_idempotent_and_preserves_state_and_unrelated_tables(database):
    _, state = repo(database)
    before = {"authorization_mode": "explicit", "connections": [{"id": "legacy"}]}
    with psycopg.connect(database) as conn:
        conn.execute("UPDATE knowledge_platform.state SET revision = 5, document = %s", ('{"authorization_mode":"explicit","connections":[{"id":"legacy"}]}',))
        conn.execute("CREATE TABLE IF NOT EXISTS knowledge_platform.audit_log (revision bigint PRIMARY KEY)")
        conn.execute("CREATE TABLE knowledge_platform.unrelated_marker (id bigint PRIMARY KEY)")
        conn.execute("INSERT INTO knowledge_platform.unrelated_marker VALUES (7)")
        conn.execute(migration("002_remove_audit_log.sql"))
        conn.execute(migration("002_remove_audit_log.sql"))
        assert _table_names(conn) == ["state", "unrelated_marker"]
        assert conn.execute("SELECT id FROM knowledge_platform.unrelated_marker").fetchone() == (7,)
    snapshot = state.read()
    assert snapshot.revision == 5
    assert snapshot.document == before


def test_upgrade_refuses_to_remove_dependent_objects(database):
    repo(database)
    with psycopg.connect(database) as conn:
        conn.execute("CREATE TABLE IF NOT EXISTS knowledge_platform.audit_log (revision bigint PRIMARY KEY)")
        conn.execute("CREATE VIEW knowledge_platform.audit_reader AS SELECT revision FROM knowledge_platform.audit_log")
    with pytest.raises(psycopg.errors.DependentObjectsStillExist), psycopg.connect(database) as conn:
        conn.execute(migration("002_remove_audit_log.sql"))
    with psycopg.connect(database) as conn:
        assert _table_names(conn) == ["audit_log", "state"]
        assert conn.execute("SELECT revision FROM knowledge_platform.audit_reader").fetchall() == []


def test_runtime_role_can_replace_without_schema_ddl_privileges(database):
    module, _ = repo(database)
    with psycopg.connect(database) as conn:
        conn.execute("CREATE ROLE rk_state_runtime LOGIN PASSWORD 'runtime_only_test'")
        conn.execute("GRANT USAGE ON SCHEMA knowledge_platform TO rk_state_runtime")
        conn.execute("GRANT SELECT, UPDATE ON knowledge_platform.state TO rk_state_runtime")
    owner = urlsplit(database)
    runtime_dsn = urlunsplit(owner._replace(netloc=f"rk_state_runtime:runtime_only_test@{owner.netloc.rsplit('@', 1)[-1]}"))
    runtime = module.PostgresState(runtime_dsn)
    assert runtime.read().revision == 0
    assert runtime.replace({"connections": []}, expected_revision=0) == 1
    with pytest.raises(psycopg.errors.InsufficientPrivilege), psycopg.connect(runtime_dsn) as conn:
        conn.execute("CREATE TABLE knowledge_platform.runtime_must_not_create (id bigint PRIMARY KEY)")
