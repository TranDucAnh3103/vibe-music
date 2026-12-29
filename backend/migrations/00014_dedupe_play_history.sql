-- +goose Up
DELETE FROM play_history
WHERE EXISTS (
    SELECT 1 FROM play_history p2
    WHERE p2.user_id = play_history.user_id
      AND p2.track_id = play_history.track_id
      AND (
          p2.played_at > play_history.played_at
          OR (p2.played_at = play_history.played_at AND p2.id > play_history.id)
      )
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_play_history_user_track
    ON play_history (user_id, track_id);

-- +goose Down
DROP INDEX IF EXISTS idx_play_history_user_track;
