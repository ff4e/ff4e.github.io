-- `at` is the server's clock, in unix seconds. No table holds an IP address, a user agent or
-- anything that lasts beyond one sitting: see public/privacy.html before adding a column.
CREATE TABLE sessions (
  session TEXT PRIMARY KEY,
  at INTEGER NOT NULL,
  country TEXT NOT NULL,
  platform TEXT NOT NULL,
  version TEXT NOT NULL,
  touch INTEGER NOT NULL,
  referrer TEXT NOT NULL
) WITHOUT ROWID;
CREATE INDEX sessions_at ON sessions (at);

CREATE TABLE visits (
  session TEXT NOT NULL,
  seq INTEGER NOT NULL,
  at INTEGER NOT NULL,
  room INTEGER NOT NULL,
  seconds INTEGER NOT NULL,
  moves INTEGER NOT NULL,
  undos INTEGER NOT NULL,
  restarts INTEGER NOT NULL,
  deaths INTEGER NOT NULL,
  solved INTEGER NOT NULL,
  solution INTEGER,
  first INTEGER NOT NULL,
  progress INTEGER NOT NULL,
  ended INTEGER NOT NULL,
  PRIMARY KEY (session, seq)
) WITHOUT ROWID;
CREATE INDEX visits_at ON visits (at);
