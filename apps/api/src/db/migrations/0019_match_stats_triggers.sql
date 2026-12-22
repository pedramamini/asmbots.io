-- `match_stats` follows each finished match as it is stored or its result rewritten, as
-- `match_entrants` does (0017). Until now `readSiteStats` summed the matches finished since its
-- last read inside that read: each read scanned every match for one with no row (prod 2026-12-22:
-- 142k rows read, 1.6 s a read on average, a cold /api/stats in 3.2 s).

CREATE TRIGGER matches_stats_insert AFTER INSERT ON matches
  WHEN NEW.result_json IS NOT NULL
BEGIN
  INSERT OR IGNORE INTO match_stats (match_id, day, deaths, survivals, cycles,
      fastest_kill, fastest_winner, longest_kill, longest_winner)
    SELECT match_id, day, COALESCE(SUM(deaths), 0), COALESCE(SUM(survivors), 0),
        COALESCE(SUM(cycles), 0),
        MIN(died * 2 + winner) / 2, MIN(died * 2 + winner) % 2,
        MAX(cycles * 2 + winner) / 2, MAX(cycles * 2 + winner) % 2
      FROM (SELECT *, json_extract(round, '$.survival[' || (1 - winner) || ']') AS died
        FROM (SELECT m.id AS match_id, substr(m.finished_at, 1, 10) AS day, x.value AS round,
            json_array_length(x.value, '$.order') - json_array_length(x.value, '$.survivors')
              AS deaths,
            json_array_length(x.value, '$.survivors') AS survivors,
            json_extract(x.value, '$.durationCycles') AS cycles,
            CASE WHEN json_array_length(m.participants_json) = 2
              AND json_array_length(x.value, '$.survivors') = 1
              THEN json_extract(x.value, '$.survivors[0]') END AS winner
          FROM matches m LEFT JOIN json_each(m.result_json, '$.rounds') x
          WHERE m.rowid = NEW.rowid))
      GROUP BY match_id;
END;

-- A result stored late or rewritten (a script that backfills rounds): its row is summed again.
CREATE TRIGGER matches_stats_update
  AFTER UPDATE OF participants_json, result_json, finished_at ON matches
BEGIN
  DELETE FROM match_stats WHERE match_id = OLD.id;
  INSERT INTO match_stats (match_id, day, deaths, survivals, cycles,
      fastest_kill, fastest_winner, longest_kill, longest_winner)
    SELECT match_id, day, COALESCE(SUM(deaths), 0), COALESCE(SUM(survivors), 0),
        COALESCE(SUM(cycles), 0),
        MIN(died * 2 + winner) / 2, MIN(died * 2 + winner) % 2,
        MAX(cycles * 2 + winner) / 2, MAX(cycles * 2 + winner) % 2
      FROM (SELECT *, json_extract(round, '$.survival[' || (1 - winner) || ']') AS died
        FROM (SELECT m.id AS match_id, substr(m.finished_at, 1, 10) AS day, x.value AS round,
            json_array_length(x.value, '$.order') - json_array_length(x.value, '$.survivors')
              AS deaths,
            json_array_length(x.value, '$.survivors') AS survivors,
            json_extract(x.value, '$.durationCycles') AS cycles,
            CASE WHEN json_array_length(m.participants_json) = 2
              AND json_array_length(x.value, '$.survivors') = 1
              THEN json_extract(x.value, '$.survivors[0]') END AS winner
          FROM matches m LEFT JOIN json_each(m.result_json, '$.rounds') x
          WHERE m.rowid = NEW.rowid AND m.result_json IS NOT NULL))
      GROUP BY match_id;
END;

-- The matches finished since the last read before this migration (prod: a few hundred at most).
INSERT OR IGNORE INTO match_stats (match_id, day, deaths, survivals, cycles,
    fastest_kill, fastest_winner, longest_kill, longest_winner)
  SELECT match_id, day, COALESCE(SUM(deaths), 0), COALESCE(SUM(survivors), 0),
      COALESCE(SUM(cycles), 0),
      MIN(died * 2 + winner) / 2, MIN(died * 2 + winner) % 2,
      MAX(cycles * 2 + winner) / 2, MAX(cycles * 2 + winner) % 2
    FROM (SELECT *, json_extract(round, '$.survival[' || (1 - winner) || ']') AS died
      FROM (SELECT m.id AS match_id, substr(m.finished_at, 1, 10) AS day, x.value AS round,
          json_array_length(x.value, '$.order') - json_array_length(x.value, '$.survivors')
            AS deaths,
          json_array_length(x.value, '$.survivors') AS survivors,
          json_extract(x.value, '$.durationCycles') AS cycles,
          CASE WHEN json_array_length(m.participants_json) = 2
            AND json_array_length(x.value, '$.survivors') = 1
            THEN json_extract(x.value, '$.survivors[0]') END AS winner
        FROM matches m LEFT JOIN json_each(m.result_json, '$.rounds') x
        WHERE m.result_json IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM match_stats s WHERE s.match_id = m.id)))
    GROUP BY match_id;
