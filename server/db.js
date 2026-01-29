import { Pool } from 'pg';

const shouldUseSsl = process.env.PGSSL === 'true';

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: shouldUseSsl ? { rejectUnauthorized: false } : false,
});

export async function ensureSchema() {
  await pool.query(`
    CREATE EXTENSION IF NOT EXISTS "pgcrypto";

    CREATE TABLE IF NOT EXISTS users (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      clerk_user_id TEXT UNIQUE NOT NULL,
      email TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS generate_requests (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      clerk_user_id TEXT NOT NULL,
      prompt TEXT NOT NULL,
      model TEXT NOT NULL,
      ratio TEXT,
      duration_seconds INTEGER,
      resolution TEXT,
      prompt_enhancement BOOLEAN NOT NULL DEFAULT false,
      watermark BOOLEAN NOT NULL DEFAULT true,
      status TEXT NOT NULL DEFAULT 'started',
      error TEXT,
      operation_name TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      completed_at TIMESTAMPTZ
    );
  `);
}

export async function upsertUser({ clerkUserId, email }) {
  await pool.query(
    `
    INSERT INTO users (clerk_user_id, email)
    VALUES ($1, $2)
    ON CONFLICT (clerk_user_id)
    DO UPDATE SET email = EXCLUDED.email
  `,
    [clerkUserId, email || null]
  );
}

export async function createGenerateRequest(payload) {
  const {
    clerkUserId,
    prompt,
    model,
    ratio,
    durationSeconds,
    resolution,
    promptEnhancement,
    watermark,
  } = payload;

  const result = await pool.query(
    `
    INSERT INTO generate_requests (
      clerk_user_id,
      prompt,
      model,
      ratio,
      duration_seconds,
      resolution,
      prompt_enhancement,
      watermark
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
    RETURNING id
  `,
    [
      clerkUserId,
      prompt,
      model,
      ratio,
      durationSeconds,
      resolution,
      promptEnhancement,
      watermark,
    ]
  );

  return result.rows[0]?.id;
}

export async function markGenerateSuccess({ requestId, operationName }) {
  await pool.query(
    `
    UPDATE generate_requests
    SET status = 'succeeded',
        operation_name = $2,
        completed_at = NOW()
    WHERE id = $1
  `,
    [requestId, operationName || null]
  );
}

export async function markGenerateFailure({ requestId, error }) {
  await pool.query(
    `
    UPDATE generate_requests
    SET status = 'failed',
        error = $2,
        completed_at = NOW()
    WHERE id = $1
  `,
    [requestId, error || 'Unknown error']
  );
}
