-- One row per label given. Rows are never changed or deleted: when a label is given again,
-- a new row is added and the newest row for (label_set, name_key, item, question) is the one that counts.
CREATE TABLE labels (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  label_set  TEXT NOT NULL,
  name_key   TEXT NOT NULL,
  name       TEXT NOT NULL,
  item       TEXT NOT NULL,
  question   TEXT NOT NULL,
  value      TEXT NOT NULL,
  note       TEXT,
  client_at  TEXT,
  server_at  TEXT NOT NULL
);
CREATE INDEX labels_newest ON labels (label_set, name_key, item, question, id);
