-- Ties the versions of one document together (see utils/documentVersions.ts).
-- series_id is shared by every version of the same document; file_id is that version's own document ID;
-- the highest version_number in a series is the current (live) version.
CREATE TABLE IF NOT EXISTS "document_versions" (
    "id"             SERIAL PRIMARY KEY,
    "series_id"      TEXT NOT NULL,
    "file_id"        INTEGER NOT NULL,
    "version_number" INTEGER NOT NULL,
    "created_by"     INTEGER NOT NULL,
    "created_at"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "document_versions_file_id_fkey"
        FOREIGN KEY ("file_id") REFERENCES "files"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "document_versions_file_id_key" ON "document_versions"("file_id");
CREATE UNIQUE INDEX IF NOT EXISTS "document_versions_series_id_version_number_key" ON "document_versions"("series_id", "version_number");
CREATE INDEX IF NOT EXISTS "document_versions_series_id_idx" ON "document_versions"("series_id");
