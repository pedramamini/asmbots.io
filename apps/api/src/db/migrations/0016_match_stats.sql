-- The stats page's numbers of each finished match (`readSiteStats`), so it reads one small row a
-- match instead of every round of every match's result. A duel's kill columns hold its round with
-- one bot alive that ended first (fastest) or last (longest), and which entrant won it; null for a
-- melee or a duel with no such round. `readSiteStats` adds the rows of matches finished since.
CREATE TABLE match_stats (
  match_id        TEXT PRIMARY KEY REFERENCES matches (id) ON DELETE CASCADE,
  day             TEXT,                -- YYYY-MM-DD the match finished
  deaths          INTEGER NOT NULL,
  survivals       INTEGER NOT NULL,
  cycles          INTEGER NOT NULL,
  fastest_kill    INTEGER,             -- the cycle the loser died
  fastest_winner  INTEGER,             -- entrant index, 0 or 1
  longest_kill    INTEGER,             -- the round's cycles
  longest_winner  INTEGER
);
CREATE INDEX match_stats_fastest ON match_stats (fastest_kill);
CREATE INDEX match_stats_longest ON match_stats (longest_kill);

-- The matches finished before this migration (prod: 60k matches, about 6 s).
INSERT INTO match_stats (match_id, day, deaths, survivals, cycles, fastest_kill, fastest_winner,
    longest_kill, longest_winner)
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
        WHERE m.result_json IS NOT NULL))
    GROUP BY match_id;
