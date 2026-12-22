-- The anonymous hill (PRODUCT_SPEC §5, 2026-12-22): a player's bot that holds a hill's crown
-- (rank 1) is private while it holds one, so no one but its owner reads its code or its page.
--
-- `bots.crown_visibility`: the visibility the owner chose, kept while the bot is crowned; null when
-- it holds no crown. Taking a crown keeps the owner's choice and makes the bot private; losing its
-- last crown gives the choice back, so a crown never publishes a bot its owner kept private. An
-- owner's visibility change while crowned goes to `crown_visibility` (`PATCH /api/bots/:id`).
-- The house's roster bots are open source, and stay as they are.
-- Triggers on `hill_entries` keep it for every writer: the runner's board write, a deletion, a
-- script. Each fires only when a rank 1 comes or goes.
ALTER TABLE bots ADD COLUMN crown_visibility TEXT
  CHECK (crown_visibility IN ('private', 'unlisted', 'public'));

-- A replay's hill matches, for `GET /api/replays/:key` (`hill-privacy.ts`).
CREATE INDEX matches_replay_key ON matches (replay_key);

-- The bots crowned now: any version of theirs at rank 1 on any hill, the house's left out.
CREATE VIEW crowned_bots AS
SELECT DISTINCT v.bot_id
FROM hill_entries e
JOIN bot_versions v ON v.id = e.bot_version_id
JOIN bots b ON b.id = v.bot_id
JOIN users u ON u.id = b.owner_id
WHERE e.rank = 1 AND u.handle <> 'system';

CREATE TRIGGER hill_entries_crown_insert AFTER INSERT ON hill_entries
WHEN NEW.rank = 1
BEGIN
  UPDATE bots SET crown_visibility = visibility, visibility = 'private'
  WHERE crown_visibility IS NULL AND id IN (SELECT bot_id FROM crowned_bots);
END;

CREATE TRIGGER hill_entries_crown_update AFTER UPDATE OF rank, bot_version_id ON hill_entries
WHEN OLD.rank = 1 OR NEW.rank = 1
BEGIN
  UPDATE bots SET crown_visibility = visibility, visibility = 'private'
  WHERE crown_visibility IS NULL AND id IN (SELECT bot_id FROM crowned_bots);
  UPDATE bots SET visibility = crown_visibility, crown_visibility = NULL
  WHERE crown_visibility IS NOT NULL AND id NOT IN (SELECT bot_id FROM crowned_bots);
END;

CREATE TRIGGER hill_entries_crown_delete AFTER DELETE ON hill_entries
WHEN OLD.rank = 1
BEGIN
  UPDATE bots SET visibility = crown_visibility, crown_visibility = NULL
  WHERE crown_visibility IS NOT NULL AND id NOT IN (SELECT bot_id FROM crowned_bots);
END;

-- The kings of today.
UPDATE bots SET crown_visibility = visibility, visibility = 'private'
WHERE crown_visibility IS NULL AND id IN (SELECT bot_id FROM crowned_bots);
