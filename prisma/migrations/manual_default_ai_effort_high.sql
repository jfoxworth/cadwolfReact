-- New users default to high effort. Existing rows keep whatever effort they have stored.
ALTER TABLE "users" ALTER COLUMN "ai_effort" SET DEFAULT 'high';
