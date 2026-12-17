-- Рейтинг игроков. Для базы, созданной до этой версии (например, уже развёрнутой в Supabase).
-- Скрипт безопасно запускать повторно. В новой базе таблица уже есть в schema.sql.

BEGIN;

-- Оценки игроков после игры: 1-5 звёзд, один игрок оценивает другого один раз за игру.
CREATE TABLE IF NOT EXISTS player_ratings (
    game_id    BIGINT      NOT NULL REFERENCES games (id) ON DELETE CASCADE,
    rater_id   BIGINT      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    ratee_id   BIGINT      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    stars      SMALLINT    NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (game_id, rater_id, ratee_id),
    CONSTRAINT player_ratings_stars_check CHECK (stars BETWEEN 1 AND 5),
    CONSTRAINT player_ratings_self_check  CHECK (rater_id <> ratee_id)
);

CREATE INDEX IF NOT EXISTS player_ratings_ratee_idx ON player_ratings (ratee_id);

-- Бэкенд подключается ролью postgres и RLS обходит, а прямой доступ через Supabase API закрываем.
ALTER TABLE player_ratings ENABLE ROW LEVEL SECURITY;

COMMIT;
