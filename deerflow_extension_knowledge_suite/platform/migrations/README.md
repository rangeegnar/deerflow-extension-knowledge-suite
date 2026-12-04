# PostgreSQL knowledge-platform migrations

- Fresh installs: the schema owner applies 001_initial.sql. Its sole table is
  knowledge_platform.state. Reapplying it never replaces an existing row or revision.
- Existing installs: 002_remove_audit_log.sql explicitly drops only the legacy
  knowledge_platform.audit_log table. Apply as the table owner after stopping or
  upgrading old writers and taking an external table backup if its history is
  needed. Use a transaction (or psql with ON_ERROR_STOP and single transaction).
  RESTRICT refuses the migration if other objects depend on that table. Do not
  use CASCADE or drop the knowledge_platform schema. The migration is idempotent
  and does not change existing policy JSON or its revision.
- Runtime database grants: USAGE on schema knowledge_platform and SELECT and
  UPDATE on knowledge_platform.state. Do not grant the runtime role DDL.
- Rollback: before restarting an old wheel that inserts into the legacy audit
  table, restore that table and its grants from the external backup. A legacy
  policy format must separately be verified or restored from a compatible
  snapshot; this SQL migration does not convert policy data. Without a backup,
  the previous audit rows cannot be recovered by recreating the table.
