-- Apply explicitly as the legacy table owner, after any desired external backup.
-- Refuse to remove dependent objects; do not change the policy state or revision.
DROP TABLE IF EXISTS knowledge_platform.audit_log RESTRICT;
