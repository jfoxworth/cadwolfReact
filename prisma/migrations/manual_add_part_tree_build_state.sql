-- Where the AI build is for each system and part of a part tree, and one row per build run
-- (utils/buildState.ts). Apply to each database before deploying the code that uses it.
CREATE TABLE IF NOT EXISTS "part_tree_build_states" (
    "id"           SERIAL PRIMARY KEY,
    "file_id"      INTEGER NOT NULL UNIQUE,
    "part_tree_id" INTEGER NOT NULL,
    "state"        TEXT NOT NULL,
    "step"         TEXT NOT NULL DEFAULT '',
    "error"        TEXT NOT NULL DEFAULT '',
    "run_id"       TEXT NOT NULL DEFAULT '',
    "started_at"   TIMESTAMP(3),
    "finished_at"  TIMESTAMP(3),
    "built_at"     TIMESTAMP(3),
    "last_cost"    DOUBLE PRECISION NOT NULL DEFAULT 0,
    "heartbeat_at" TIMESTAMP(3),
    CONSTRAINT "part_tree_build_states_file_id_fkey"
        FOREIGN KEY ("file_id") REFERENCES "files"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "part_tree_build_states_part_tree_id_idx" ON "part_tree_build_states"("part_tree_id");

CREATE TABLE IF NOT EXISTS "part_tree_build_runs" (
    "run_id"       TEXT PRIMARY KEY,
    "part_tree_id" INTEGER NOT NULL,
    "user_id"      INTEGER NOT NULL,
    "scope"        TEXT NOT NULL DEFAULT '{}',
    "status"       TEXT NOT NULL,
    "started_at"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at"  TIMESTAMP(3),
    "heartbeat_at" TIMESTAMP(3),
    "cost"         DOUBLE PRECISION NOT NULL DEFAULT 0,
    CONSTRAINT "part_tree_build_runs_part_tree_id_fkey"
        FOREIGN KEY ("part_tree_id") REFERENCES "files"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "part_tree_build_runs_part_tree_id_idx" ON "part_tree_build_runs"("part_tree_id");
