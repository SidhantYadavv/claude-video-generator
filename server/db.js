import { Pool } from 'pg';
import { GoogleAuth } from 'google-auth-library';
import { URL } from 'url';

const shouldUseSsl = process.env.PGSSL === 'true';
const useIamAuth = process.env.USE_IAM_AUTH === 'true';

let pool = null;

try {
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
        return token;
      } catch (err) {
        console.error('Failed to generate IAM token:', err);
        throw err;
      }
    };
  } else if (dbUrl.password) {
    config.password = decodeURIComponent(dbUrl.password);
  }

  pool = new Pool(config);

  // Add an error handler to the pool to prevent uncaught exceptions crashing the process
  pool.on('error', (err) => {
    console.error('Unexpected error on idle client', err);
    // Don't exit process, just log
  });

} catch (err) {
  console.warn('Invalid DATABASE_URL or configuration, running in no-db mode:', err.message);
}

export { pool };

// Helper execution wrapper
async function safeQuery(text, params) {
  if (!pool) return null;
  try {
    return await pool.query(text, params);
  } catch (err) {
    console.warn('Database query failed (continuing without DB):', err.message);
    return null;
  }
}

export async function ensureSchema() {
  if (!pool) return;
  try {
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

      CREATE TABLE IF NOT EXISTS agent_memory_entries (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        clerk_user_id TEXT NOT NULL,
        conversation_id TEXT NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS idx_agent_memory_user_conversation_created
      ON agent_memory_entries (clerk_user_id, conversation_id, created_at DESC);
    `);
    console.log('Database schema ensured.');
  } catch (err) {
    console.warn('Failed to ensure schema (continuing without DB):', err.message);
  }
}

export async function upsertUser({ clerkUserId, email }) {
  await safeQuery(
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

  const result = await safeQuery(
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

  return result?.rows?.[0]?.id || `mock-${Date.now()}`;
}

export async function markGenerateSuccess({ requestId, operationName }) {
  await safeQuery(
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
  await safeQuery(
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

export async function addAgentMemoryEntry({ clerkUserId, conversationId, role, content }) {
  if (!clerkUserId || !conversationId || !role || !content) return;
  await safeQuery(
    `
    INSERT INTO agent_memory_entries (
      clerk_user_id,
      conversation_id,
      role,
      content
    )
    VALUES ($1, $2, $3, $4)
  `,
    [clerkUserId, conversationId, role, content]
  );
}

export async function getRecentAgentMemory({ clerkUserId, conversationId, limit = 12 }) {
  if (!clerkUserId || !conversationId) return [];
  const safeLimit = Math.max(1, Math.min(Number(limit) || 12, 50));
  const result = await safeQuery(
    `
    SELECT role, content, created_at
    FROM agent_memory_entries
    WHERE clerk_user_id = $1 AND conversation_id = $2
    ORDER BY created_at DESC
    LIMIT $3
  `,
    [clerkUserId, conversationId, safeLimit]
  );
  return result?.rows?.reverse?.() || [];
}
