-- The leaderboard's and a profile's match numbers, kept as each match is stored, so a read sums a
-- few thousand version rows instead of parsing every round of every finished match (prod
-- 2026-12-19: 65k matches, ~7 s a leaderboard, "internal error" when misses stacked up).
--
-- `match_entrants`: one row an entrant of each finished match, its numbers in that match.
-- `version_stats`: each version's running totals over its `match_entrants` rows, and the first
--   match (by matches.rowid) of each badge event anyone may watch, a hill's or a tournament's.
-- `version_days`: each version's matches and wins by the day they finished.
-- Triggers keep all three in step with `matches` for every writer: the runner, the seed, a script.
-- What can change after a match (whose bot is living or public, who owns it) is joined on read.

-- One entrant's numbers in one finished match, as `readLeaderboard` counted them from the JSON.
-- `open`: a hill's or a tournament's match with a replay, which anyone may watch. `giant`: a duel
-- won against a version at least twice the size (the reader checks the other bot still lives).
-- `fastest_kill`: the least cycle the other bot died in a duel round this entrant ended alone.
CREATE VIEW match_entrant_facts AS
SELECT match_rowid, match_id, slot, version_id, other_id, day, finished_at, open,
    won, tied, 1 - won - tied AS lost,
    won * (n = 2 AND other_pts = 0 AND match_rounds >= 5) AS flawless,
    won * (n = 2 AND COALESCE((SELECT size FROM bot_versions WHERE id = version_id), 0) > 0
      AND COALESCE((SELECT size FROM bot_versions WHERE id = other_id), 0)
        >= 2 * (SELECT size FROM bot_versions WHERE id = version_id)) AS giant,
    CASE WHEN n = 2 THEN (SELECT COUNT(*) FROM json_each(result, '$.rounds') r
      WHERE json_array_length(r.value, '$.survivors') = 1
        AND json_extract(r.value, '$.survivors[0]') = slot) ELSE 0 END AS kills,
    CASE WHEN n = 2 THEN (SELECT MIN(COALESCE(json_extract(r.value, '$.survival[' || (1 - slot) || ']'), 0))
      FROM json_each(result, '$.rounds') r
      WHERE json_array_length(r.value, '$.survivors') = 1
        AND json_extract(r.value, '$.survivors[0]') = slot) END AS fastest_kill,
    (SELECT COUNT(*) FROM json_each(result, '$.rounds')) AS rounds,
    (SELECT COUNT(*) FROM json_each(result, '$.rounds') r
      WHERE EXISTS (SELECT 1 FROM json_each(r.value, '$.survivors') s WHERE s.value = slot))
      AS survived,
    (SELECT COALESCE(SUM(COALESCE(json_extract(r.value, '$.survival[' || slot || ']'), 0)), 0)
      FROM json_each(result, '$.rounds') r) AS cycles,
    CASE WHEN n <> 2 THEN (SELECT COUNT(*) FROM json_each(result, '$.rounds') r
      WHERE json_array_length(r.value, '$.survivors') = 1
        AND json_extract(r.value, '$.survivors[0]') = slot) ELSE 0 END AS last_standing
  FROM (SELECT *,
      COALESCE(pts = top AND (SELECT COUNT(*) FROM json_each(result, '$.points') x
        WHERE x.value = top) = 1, 0) AS won,
      COALESCE(pts = top AND (SELECT COUNT(*) FROM json_each(result, '$.points') x
        WHERE x.value = top) <> 1, 0) AS tied
    FROM (SELECT m.rowid AS match_rowid, m.id AS match_id, p.key AS slot, p.value AS version_id,
        CASE WHEN json_array_length(m.participants_json) = 2
          THEN json_extract(m.participants_json, '$[' || (1 - p.key) || ']') END AS other_id,
        json_array_length(m.participants_json) AS n,
        substr(m.finished_at, 1, 10) AS day, m.finished_at,
        (m.replay_key IS NOT NULL AND (m.hill_id IS NOT NULL OR m.tournament_id IS NOT NULL))
          AS open,
        m.rounds AS match_rounds, m.result_json AS result,
        COALESCE(json_extract(m.result_json, '$.points[' || p.key || ']'), 0) AS pts,
        CASE WHEN json_array_length(m.participants_json) = 2
          THEN COALESCE(json_extract(m.result_json, '$.points[' || (1 - p.key) || ']'), 0) END
          AS other_pts,
        (SELECT MAX(x.value) FROM json_each(m.result_json, '$.points') x) AS top
      FROM matches m, json_each(m.participants_json) p
      WHERE m.result_json IS NOT NULL));

CREATE TABLE match_entrants (
  match_rowid    INTEGER NOT NULL,     -- matches.rowid: the order badges take their first match in
  match_id       TEXT NOT NULL,
  slot           INTEGER NOT NULL,     -- the entrant's index in participants_json
  version_id     TEXT NOT NULL,
  other_id       TEXT,                 -- a duel's other version
  day            TEXT,                 -- YYYY-MM-DD the match finished
  finished_at    TEXT,
  open           INTEGER NOT NULL,
  won            INTEGER NOT NULL,
  tied           INTEGER NOT NULL,
  lost           INTEGER NOT NULL,
  flawless       INTEGER NOT NULL,
  giant          INTEGER NOT NULL,
  kills          INTEGER NOT NULL,
  fastest_kill   INTEGER,
  rounds         INTEGER NOT NULL,
  survived       INTEGER NOT NULL,
  cycles         INTEGER NOT NULL,
  last_standing  INTEGER NOT NULL,
  PRIMARY KEY (match_id, slot)
);
CREATE INDEX match_entrants_version ON match_entrants (version_id);
CREATE INDEX match_entrants_rowid ON match_entrants (match_rowid);
CREATE INDEX match_entrants_giant ON match_entrants (version_id) WHERE giant = 1;
CREATE INDEX match_entrants_closed ON match_entrants (version_id) WHERE open = 0;

-- A version's totals over its `match_entrants` rows. `first_*`: the least match_rowid of an open
-- match with a win, a flawless win, a last-alive round, and a kill as fast as `fastest_kill`.
-- (fastest_kill, match_rowid) is packed into one integer to take the least of both at once.
CREATE VIEW version_stats_facts AS
SELECT version_id, matches, wins, ties, losses, kills, rounds, survived, cycles, flawless,
    last_standing, fastest_kill,
    CASE WHEN packed / 4294967296 = fastest_kill THEN packed % 4294967296 END AS first_fastest,
    first_win, first_flawless, first_last, last_at
  FROM (SELECT version_id, COUNT(*) AS matches, SUM(won) AS wins, SUM(tied) AS ties,
      SUM(lost) AS losses, SUM(kills) AS kills, SUM(rounds) AS rounds, SUM(survived) AS survived,
      SUM(cycles) AS cycles, SUM(flawless) AS flawless, SUM(last_standing) AS last_standing,
      MIN(fastest_kill) AS fastest_kill,
      MIN(CASE WHEN open AND fastest_kill IS NOT NULL
        THEN fastest_kill * 4294967296 + match_rowid END) AS packed,
      MIN(CASE WHEN open AND won THEN match_rowid END) AS first_win,
      MIN(CASE WHEN open AND flawless THEN match_rowid END) AS first_flawless,
      MIN(CASE WHEN open AND last_standing > 0 THEN match_rowid END) AS first_last,
      MAX(finished_at) AS last_at
    FROM match_entrants GROUP BY version_id);

CREATE TABLE version_stats (
  version_id      TEXT PRIMARY KEY,
  matches         INTEGER NOT NULL,
  wins            INTEGER NOT NULL,
  ties            INTEGER NOT NULL,
  losses          INTEGER NOT NULL,
  kills           INTEGER NOT NULL,
  rounds          INTEGER NOT NULL,
  survived        INTEGER NOT NULL,
  cycles          INTEGER NOT NULL,
  flawless        INTEGER NOT NULL,
  last_standing   INTEGER NOT NULL,
  fastest_kill    INTEGER,
  first_fastest   INTEGER,
  first_win       INTEGER,
  first_flawless  INTEGER,
  first_last      INTEGER,
  last_at         TEXT
);

CREATE TABLE version_days (
  version_id  TEXT NOT NULL,
  day         TEXT NOT NULL,
  matches     INTEGER NOT NULL,
  wins        INTEGER NOT NULL,
  PRIMARY KEY (version_id, day)
);

-- The matches stored before this migration are added by `scripts/backfill-version-stats.ts`, a
-- rowid range a statement, after the triggers below are in place: D1 gives a whole migration 30 s,
-- and summing 65k matches' rounds in one statement takes longer. Rows the triggers added first stay.

-- A finished match stored, changed, or deleted: its entrants follow.
CREATE TRIGGER matches_entrants_insert AFTER INSERT ON matches
  WHEN NEW.result_json IS NOT NULL
BEGIN
  INSERT INTO match_entrants SELECT * FROM match_entrant_facts WHERE match_rowid = NEW.rowid;
END;

CREATE TRIGGER matches_entrants_update
  AFTER UPDATE OF participants_json, rounds, result_json, replay_key, finished_at, hill_id,
    tournament_id ON matches
BEGIN
  DELETE FROM match_entrants WHERE match_id = OLD.id;
  INSERT INTO match_entrants SELECT * FROM match_entrant_facts WHERE match_rowid = NEW.rowid;
END;

CREATE TRIGGER matches_entrants_delete AFTER DELETE ON matches
BEGIN
  DELETE FROM match_entrants WHERE match_id = OLD.id;
END;

-- An entrant added: its version's totals and day move by its numbers.
CREATE TRIGGER match_entrants_insert AFTER INSERT ON match_entrants
BEGIN
  INSERT INTO version_stats (version_id, matches, wins, ties, losses, kills, rounds, survived,
      cycles, flawless, last_standing, fastest_kill, first_fastest, first_win, first_flawless,
      first_last, last_at)
    VALUES (NEW.version_id, 1, NEW.won, NEW.tied, NEW.lost, NEW.kills, NEW.rounds, NEW.survived,
      NEW.cycles, NEW.flawless, NEW.last_standing, NEW.fastest_kill,
      CASE WHEN NEW.open AND NEW.fastest_kill IS NOT NULL THEN NEW.match_rowid END,
      CASE WHEN NEW.open AND NEW.won THEN NEW.match_rowid END,
      CASE WHEN NEW.open AND NEW.flawless THEN NEW.match_rowid END,
      CASE WHEN NEW.open AND NEW.last_standing > 0 THEN NEW.match_rowid END,
      NEW.finished_at)
    ON CONFLICT (version_id) DO UPDATE SET
      matches = matches + 1,
      wins = wins + excluded.wins,
      ties = ties + excluded.ties,
      losses = losses + excluded.losses,
      kills = kills + excluded.kills,
      rounds = rounds + excluded.rounds,
      survived = survived + excluded.survived,
      cycles = cycles + excluded.cycles,
      flawless = flawless + excluded.flawless,
      last_standing = last_standing + excluded.last_standing,
      fastest_kill = CASE
        WHEN excluded.fastest_kill IS NULL THEN fastest_kill
        WHEN fastest_kill IS NULL OR excluded.fastest_kill < fastest_kill
          THEN excluded.fastest_kill
        ELSE fastest_kill END,
      first_fastest = CASE
        WHEN excluded.fastest_kill IS NULL THEN first_fastest
        WHEN fastest_kill IS NULL OR excluded.fastest_kill < fastest_kill
          THEN excluded.first_fastest
        WHEN excluded.fastest_kill = fastest_kill
          THEN COALESCE(MIN(first_fastest, excluded.first_fastest), first_fastest,
            excluded.first_fastest)
        ELSE first_fastest END,
      first_win = COALESCE(MIN(first_win, excluded.first_win), first_win, excluded.first_win),
      first_flawless = COALESCE(MIN(first_flawless, excluded.first_flawless), first_flawless,
        excluded.first_flawless),
      first_last = COALESCE(MIN(first_last, excluded.first_last), first_last,
        excluded.first_last),
      last_at = CASE WHEN last_at IS NULL OR excluded.last_at > last_at THEN excluded.last_at
        ELSE last_at END;
  INSERT INTO version_days (version_id, day, matches, wins)
    SELECT NEW.version_id, NEW.day, 1, NEW.won WHERE NEW.day IS NOT NULL
    ON CONFLICT (version_id, day) DO UPDATE SET
      matches = matches + 1, wins = wins + excluded.wins;
END;

-- An entrant removed: its version's totals are summed again (a least or first cannot be taken
-- back), and its day moves back.
CREATE TRIGGER match_entrants_delete AFTER DELETE ON match_entrants
BEGIN
  DELETE FROM version_stats WHERE version_id = OLD.version_id;
  INSERT INTO version_stats SELECT * FROM version_stats_facts WHERE version_id = OLD.version_id;
  UPDATE version_days SET matches = matches - 1, wins = wins - OLD.won
    WHERE version_id = OLD.version_id AND day = OLD.day;
  DELETE FROM version_days WHERE version_id = OLD.version_id AND day = OLD.day AND matches <= 0;
END;
