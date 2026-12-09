-- One row per listener per survey. A listener keeps one numbered slot, which fixes the clips they hear.
CREATE TABLE listeners (
  survey     TEXT NOT NULL,
  name_key   TEXT NOT NULL,     -- the name in lower case with spaces tidied: "Evan D" and "evan  d" are one listener
  name       TEXT NOT NULL,     -- the name as first typed
  slot       INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (survey, name_key),
  UNIQUE (survey, slot)
);

-- One row per answer given. Rows are never deleted: an undone answer stays, marked undone.
CREATE TABLE answers (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  survey       TEXT NOT NULL,
  name_key     TEXT NOT NULL,
  slot         INTEGER NOT NULL,
  pos          INTEGER NOT NULL,   -- position in the listener's order, from 0
  clip         TEXT NOT NULL,
  line         TEXT NOT NULL,
  version      TEXT NOT NULL,
  kind         TEXT NOT NULL,      -- study, practice or catch
  answer       TEXT NOT NULL,
  plays        INTEGER NOT NULL,   -- times the clip was started in this showing
  ms_shown     INTEGER,            -- from the clip appearing to the answer
  ms_after_end INTEGER,            -- from the clip first finishing to the answer
  undone       INTEGER NOT NULL DEFAULT 0,
  undone_at    TEXT,
  client_at    TEXT,
  server_at    TEXT NOT NULL
);

-- At most one answer that counts per listener per clip position.
CREATE UNIQUE INDEX answers_counted ON answers (survey, name_key, pos) WHERE undone = 0;
CREATE INDEX answers_listener ON answers (survey, name_key, pos);
