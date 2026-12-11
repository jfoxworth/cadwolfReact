-- The company whose model the user picked, beside users.ai_model. Run before deploying the code.
ALTER TABLE users ADD COLUMN IF NOT EXISTS ai_provider TEXT NOT NULL DEFAULT 'anthropic';
