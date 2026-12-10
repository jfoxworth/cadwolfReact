-- Which company and exact model each AI charge was for, how much of the output was thinking, the
-- prices applied, and the LangSmith trace. Apply this BEFORE deploying the code that uses it; the
-- older code keeps working, because provider has a default and the rest are optional.
ALTER TABLE "ai_usage_log"
    ADD COLUMN IF NOT EXISTS "provider" TEXT NOT NULL DEFAULT 'anthropic',
    ADD COLUMN IF NOT EXISTS "model_id" TEXT,
    ADD COLUMN IF NOT EXISTS "reasoning_tokens" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "rates" JSONB,
    ADD COLUMN IF NOT EXISTS "trace_id" TEXT;
