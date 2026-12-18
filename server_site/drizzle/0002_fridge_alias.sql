CREATE TABLE fridge_alias (
  alias_id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL
);
CREATE INDEX fridge_alias_user_id_idx ON fridge_alias (user_id);

