CREATE TABLE auth_throttle (
  client_key TEXT PRIMARY KEY NOT NULL,
  failures INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

