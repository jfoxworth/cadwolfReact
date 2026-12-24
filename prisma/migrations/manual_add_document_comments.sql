-- Comments on documents (see utils/documentComments.ts). component_id is the block's components row, NULL for a
-- comment on the whole document; parent_id is the comment this one replies to.
CREATE TABLE IF NOT EXISTS "document_comments" (
    "id"           SERIAL PRIMARY KEY,
    "file_id"      INTEGER NOT NULL,
    "component_id" INTEGER,
    "parent_id"    INTEGER,
    "author_id"    INTEGER NOT NULL,
    "body"         TEXT NOT NULL,
    "created_at"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "edited_at"    TIMESTAMP(3),
    "resolved_at"  TIMESTAMP(3),
    "resolved_by"  INTEGER,
    "deleted_at"   TIMESTAMP(3),
    CONSTRAINT "document_comments_file_id_fkey"
        FOREIGN KEY ("file_id") REFERENCES "files"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "document_comments_file_id_deleted_at_idx" ON "document_comments"("file_id", "deleted_at");
CREATE INDEX IF NOT EXISTS "document_comments_component_id_idx" ON "document_comments"("component_id");
