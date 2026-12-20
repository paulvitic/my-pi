-- 002_user_credentials: per-user tool credentials, encrypted at the application layer
-- (openspec define-agent-tools-gateway, design D3). The database never sees plaintext.

CREATE TABLE user_credentials (
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  credential_type VARCHAR(50) NOT NULL,
  encrypted_value BYTEA NOT NULL,
  iv              BYTEA NOT NULL,
  auth_tag        BYTEA NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, credential_type)
);
