export const ACCOUNT_DEVICES_SCHEMA = `
-- APIMes Studio: the hashed phone key (install id, else app-token subject) of each pairing, so a phone pairing the
-- same desktop again replaces its earlier pairing (credentials/account-devices.ts).
CREATE TABLE IF NOT EXISTS relay_phone_app_keys (
  user_id TEXT NOT NULL,
  relay_host_id TEXT NOT NULL,
  relay_device_id TEXT NOT NULL,
  app_key TEXT NOT NULL,
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (user_id, relay_host_id, relay_device_id)
);
CREATE INDEX IF NOT EXISTS relay_phone_app_keys_phone ON relay_phone_app_keys(user_id, relay_host_id, app_key);

-- APIMes Studio: devices the owner's desktop declared as reaching a shared bot. They have their own
-- limit and never take a paired-phone place (credentials/account-devices.ts).
CREATE TABLE IF NOT EXISTS relay_share_devices (
  user_id TEXT NOT NULL,
  relay_host_id TEXT NOT NULL,
  relay_device_id TEXT NOT NULL,
  declared_at BIGINT NOT NULL,
  PRIMARY KEY (user_id, relay_host_id, relay_device_id)
);

-- APIMes Studio: which relay put a credential here (credentials/credential-origins.ts). Keyed by the
-- credential itself, so one replaced by a relay that predates this table has no row: origin unknown.
CREATE TABLE IF NOT EXISTS relay_credential_origins (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  relay_host_id TEXT NOT NULL,
  relay_device_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  cell_id TEXT NOT NULL,
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS relay_credential_origins_cell ON relay_credential_origins(cell_id, created_at);
`
