import { Pool } from 'pg';
import { GoogleAuth } from 'google-auth-library';
import { URL } from 'url';

const shouldUseSsl = process.env.PGSSL === 'true';
const useIamAuth = process.env.USE_IAM_AUTH === 'true';

// Parse DATABASE_URL manually to ensure explicit config properties take precedence
const dbUrl = new URL(process.env.DATABASE_URL);

const config = {
  user: decodeURIComponent(dbUrl.username),
  host: dbUrl.hostname,
  database: dbUrl.pathname.split('/')[1],
  port: dbUrl.port,
  ssl: shouldUseSsl ? { rejectUnauthorized: false } : false,
};

// If using IAM Auth, we override the password with a dynamic token fetcher
if (useIamAuth) {
  const auth = new GoogleAuth({
    scopes: ['https://www.googleapis.com/auth/sqlservice.admin'],
  });

  config.password = async () => {
    try {
      // Use the high-level getAccessToken method which simplifies retrieval
      const token = await auth.getAccessToken();
      
      if (!token) {
         console.error('CRITICAL: GoogleAuth returned an empty token.');
         throw new Error('GoogleAuth returned empty token');
      }

      // console.log('DEBUG: IAM Token generated successfully');
      return token;
    } catch (err) {
      console.error('Failed to generate IAM token:', err);
      throw err;
    }
  };
} else if (dbUrl.password) {
  config.password = decodeURIComponent(dbUrl.password);
}

export const pool = new Pool(config);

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
