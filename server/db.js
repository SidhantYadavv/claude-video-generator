import { Pool } from 'pg';
import { GoogleAuth } from 'google-auth-library';
import { URL } from 'url';

const shouldUseSsl = process.env.PGSSL === 'true';
const useIamAuth = process.env.USE_IAM_AUTH === 'true';
const defaultTrialDays = Number(process.env.DEFAULT_TRIAL_DAYS || 14);
const defaultTrialVideoLimit = Number(process.env.TRIAL_VIDEO_GENERATIONS_LIMIT || 20);
const defaultTrialSecondsLimit = Number(process.env.TRIAL_GENERATION_SECONDS_LIMIT || 240);
const defaultTrialStorageMbLimit = Number(process.env.TRIAL_STORAGE_MB_LIMIT || 2048);
const uwaterlooVideoLimit = Number(process.env.UWATERLOO_VIDEO_GENERATIONS_LIMIT || 100);
const specialWaterlooEmails = new Set(
  String(process.env.UWATERLOO_SPECIAL_EMAILS || 'martinochwat1@gmail.com')
    .split(',')
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean)
);

let pool = null;

try {
  // Parse DATABASE_URL manually to ensure explicit config properties take precedence
  const dbUrl = new URL(process.env.DATABASE_URL);
  
  const config = {
    user: decodeURIComponent(dbUrl.username),
    host: dbUrl.searchParams.get('host') || dbUrl.hostname,
    database: dbUrl.pathname.split('/')[1],
    ssl: shouldUseSsl ? { rejectUnauthorized: false } : false,
  };
  if (dbUrl.port) {
    config.port = Number(dbUrl.port);
  }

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
        full_name TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      ALTER TABLE users
      ADD COLUMN IF NOT EXISTS full_name TEXT;

      ALTER TABLE users
      ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

      CREATE TABLE IF NOT EXISTS generate_requests (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        clerk_user_id TEXT NOT NULL,
        conversation_id TEXT NOT NULL DEFAULT 'default',
        prompt TEXT NOT NULL,
        user_response TEXT,
        model TEXT NOT NULL,
        ratio TEXT,
        duration_seconds INTEGER,
        resolution TEXT,
        prompt_enhancement BOOLEAN NOT NULL DEFAULT false,
        watermark BOOLEAN NOT NULL DEFAULT true,
        status TEXT NOT NULL DEFAULT 'started',
        error TEXT,
        operation_name TEXT,
        video_uri TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        completed_at TIMESTAMPTZ
      );

      ALTER TABLE generate_requests
      ADD COLUMN IF NOT EXISTS conversation_id TEXT NOT NULL DEFAULT 'default';

      ALTER TABLE generate_requests
      ADD COLUMN IF NOT EXISTS user_response TEXT;

      ALTER TABLE generate_requests
      ADD COLUMN IF NOT EXISTS video_uri TEXT;

      ALTER TABLE generate_requests
      ADD COLUMN IF NOT EXISTS reference_image_uri TEXT;

      ALTER TABLE generate_requests
      ADD COLUMN IF NOT EXISTS rating SMALLINT;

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

      CREATE TABLE IF NOT EXISTS plans (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        code TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        price_cents INTEGER NOT NULL DEFAULT 0,
        billing_interval TEXT NOT NULL DEFAULT 'month',
        trial_days INTEGER NOT NULL DEFAULT 0,
        video_generations_limit INTEGER,
        generation_seconds_limit INTEGER,
        storage_mb_limit NUMERIC(12,2),
        is_active BOOLEAN NOT NULL DEFAULT true,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS subscriptions (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id TEXT NOT NULL,
        plan_id UUID NOT NULL REFERENCES plans(id),
        status TEXT NOT NULL CHECK (status IN ('trialing', 'active', 'past_due', 'canceled', 'expired', 'paused')),
        provider TEXT NOT NULL DEFAULT 'internal',
        provider_customer_id TEXT,
        provider_subscription_id TEXT UNIQUE,
        started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        trial_end_at TIMESTAMPTZ,
        current_period_start TIMESTAMPTZ NOT NULL,
        current_period_end TIMESTAMPTZ NOT NULL,
        cancel_at_period_end BOOLEAN NOT NULL DEFAULT false,
        canceled_at TIMESTAMPTZ,
        ended_at TIMESTAMPTZ,
        last_event_type TEXT,
        last_event_id TEXT,
        last_event_at TIMESTAMPTZ,
        billing_event_log JSONB NOT NULL DEFAULT '[]'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS idx_subscriptions_user_id ON subscriptions(user_id);
      CREATE INDEX IF NOT EXISTS idx_subscriptions_status ON subscriptions(status);

      CREATE TABLE IF NOT EXISTS subscription_usage (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        subscription_id UUID NOT NULL REFERENCES subscriptions(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL,
        period_start TIMESTAMPTZ NOT NULL,
        period_end TIMESTAMPTZ NOT NULL,
        video_generations_used INTEGER NOT NULL DEFAULT 0,
        generation_seconds_used INTEGER NOT NULL DEFAULT 0,
        storage_mb_used NUMERIC(12,2) NOT NULL DEFAULT 0,
        event_count INTEGER NOT NULL DEFAULT 0,
        last_event_at TIMESTAMPTZ,
        last_event_type TEXT,
        usage_events_log JSONB NOT NULL DEFAULT '[]'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE(subscription_id, period_start)
      );

      CREATE INDEX IF NOT EXISTS idx_subscription_usage_user_id ON subscription_usage(user_id);
      CREATE INDEX IF NOT EXISTS idx_subscription_usage_period ON subscription_usage(period_start, period_end);

      CREATE TABLE IF NOT EXISTS shared_chats (
        id TEXT PRIMARY KEY,
        owner_clerk_user_id TEXT NOT NULL,
        title TEXT,
        chat_payload JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS idx_shared_chats_owner_created
      ON shared_chats(owner_clerk_user_id, created_at DESC);
    `);

    await pool.query(
      `
      UPDATE users
      SET email = NULL
      WHERE email IS NOT NULL
        AND btrim(email) = ''
    `
    );

    await pool.query(
      `
      DELETE FROM users
      WHERE clerk_user_id LIKE 'user_REPLACE_WITH_NEW_CLERK_ID%'
    `
    );

    await pool.query(
      `
      DELETE FROM users u
      USING (
        SELECT id,
          ROW_NUMBER() OVER (
            PARTITION BY lower(email)
            ORDER BY created_at DESC, id DESC
          ) AS rn
        FROM users
        WHERE email IS NOT NULL
      ) ranked
      WHERE u.id = ranked.id
        AND ranked.rn > 1
    `
    );

    await pool.query(
      `
      CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_unique_ci
      ON users (lower(email))
      WHERE email IS NOT NULL
    `
    );

    // One-time cleanup: merge duplicate usage rows per subscription into one row.
    await pool.query(
      `
      WITH merged AS (
        SELECT
          subscription_id,
          (MIN(id::text))::uuid AS keep_id,
          MIN(period_start) AS period_start,
          MAX(period_end) AS period_end,
          SUM(video_generations_used) AS video_generations_used,
          SUM(generation_seconds_used) AS generation_seconds_used,
          SUM(storage_mb_used) AS storage_mb_used,
          SUM(event_count) AS event_count,
          MAX(last_event_at) AS last_event_at,
          MAX(updated_at) AS updated_at
        FROM subscription_usage
        GROUP BY subscription_id
      )
      UPDATE subscription_usage su
      SET
        period_start = m.period_start,
        period_end = m.period_end,
        video_generations_used = m.video_generations_used,
        generation_seconds_used = m.generation_seconds_used,
        storage_mb_used = m.storage_mb_used,
        event_count = m.event_count,
        last_event_at = m.last_event_at,
        updated_at = m.updated_at
      FROM merged m
      WHERE su.id = m.keep_id
    `
    );

    await pool.query(
      `
      DELETE FROM subscription_usage su
      USING (
        SELECT id,
          ROW_NUMBER() OVER (PARTITION BY subscription_id ORDER BY created_at ASC, id ASC) AS rn
        FROM subscription_usage
      ) ranked
      WHERE su.id = ranked.id
        AND ranked.rn > 1
    `
    );

    await pool.query(
      `
      CREATE UNIQUE INDEX IF NOT EXISTS idx_subscription_usage_one_row_per_subscription
      ON subscription_usage(subscription_id)
    `
    );

    // One-time cleanup: if duplicate active subscriptions exist for the same user,
    // keep the newest and expire the others.
    await pool.query(
      `
      WITH ranked AS (
        SELECT
          id,
          user_id,
          ROW_NUMBER() OVER (
            PARTITION BY user_id
            ORDER BY created_at DESC, id DESC
          ) AS rn
        FROM subscriptions
        WHERE status IN ('trialing', 'active', 'past_due')
      )
      UPDATE subscriptions s
      SET
        status = 'expired',
        ended_at = COALESCE(s.ended_at, NOW()),
        updated_at = NOW(),
        last_event_type = 'dedup_expired',
        last_event_at = NOW()
      FROM ranked r
      WHERE s.id = r.id
        AND r.rn > 1
    `
    );

    await pool.query(
      `
      CREATE UNIQUE INDEX IF NOT EXISTS idx_subscriptions_one_active_per_user
      ON subscriptions(user_id)
      WHERE status IN ('trialing', 'active', 'past_due')
    `
    );

    await pool.query(
      `
      INSERT INTO plans (
        code,
        name,
        price_cents,
        billing_interval,
        trial_days,
        video_generations_limit,
        generation_seconds_limit,
        storage_mb_limit,
        is_active
      )
      VALUES ($1, $2, 0, 'month', $3, $4, $5, $6, true)
      ON CONFLICT (code)
      DO UPDATE SET
        trial_days = EXCLUDED.trial_days,
        video_generations_limit = EXCLUDED.video_generations_limit,
        generation_seconds_limit = EXCLUDED.generation_seconds_limit,
        storage_mb_limit = EXCLUDED.storage_mb_limit,
        is_active = true,
        updated_at = NOW()
    `,
      [
        'free_trial',
        'Free Trial',
        defaultTrialDays,
        defaultTrialVideoLimit,
        defaultTrialSecondsLimit,
        defaultTrialStorageMbLimit,
      ]
    );

    await pool.query(
      `
      INSERT INTO plans (
        code,
        name,
        price_cents,
        billing_interval,
        trial_days,
        video_generations_limit,
        generation_seconds_limit,
        storage_mb_limit,
        is_active
      )
      VALUES ($1, $2, 0, 'month', 0, $3, NULL, NULL, true)
      ON CONFLICT (code)
      DO UPDATE SET
        video_generations_limit = EXCLUDED.video_generations_limit,
        is_active = true,
        updated_at = NOW()
    `,
      ['uwaterloo_free', 'University of Waterloo Free', uwaterlooVideoLimit]
    );

    console.log('Database schema ensured.');
  } catch (err) {
    console.warn('Failed to ensure schema (continuing without DB):', err.message);
  }
}

async function ensureFreeTrialSubscription(clerkUserId) {
  if (!clerkUserId) return;

  const emailLookup = await safeQuery(
    `
    SELECT lower(email) AS email
    FROM users
    WHERE clerk_user_id = $1
    LIMIT 1
  `,
    [clerkUserId]
  );
  const email = String(emailLookup?.rows?.[0]?.email || '').toLowerCase();
  const isWaterlooAccount =
    Boolean(email && email.endsWith('@uwaterloo.ca')) || specialWaterlooEmails.has(email);
  const targetPlanCode = isWaterlooAccount ? 'uwaterloo_free' : 'free_trial';
  const targetStatus = isWaterlooAccount ? 'active' : 'trialing';
  const durationDays = isWaterlooAccount ? 36500 : null;

  if (isWaterlooAccount) {
    await safeQuery(
      `
      UPDATE subscriptions s
      SET
        plan_id = p.id,
        status = 'active',
        trial_end_at = NULL,
        current_period_end = NOW() + interval '36500 days',
        updated_at = NOW(),
        last_event_type = 'waterloo_upgrade',
        last_event_at = NOW()
      FROM plans p
      WHERE s.user_id = $1
        AND s.status IN ('trialing', 'active', 'past_due')
        AND p.code = 'uwaterloo_free'
    `,
      [clerkUserId]
    );
  }

  await safeQuery(
    `
    WITH active_existing AS (
      SELECT 1
      FROM subscriptions s
      WHERE s.user_id = $1
        AND s.status IN ('trialing', 'active', 'past_due')
      LIMIT 1
    ),
    selected_plan AS (
      SELECT id, trial_days
      FROM plans
      WHERE code = $2 AND is_active = true
      LIMIT 1
    ),
    inserted AS (
      INSERT INTO subscriptions (
        user_id,
        plan_id,
        status,
        provider,
        started_at,
        trial_end_at,
        current_period_start,
        current_period_end
      )
      SELECT
        $1,
        p.id,
        $3::text,
        'internal',
        NOW(),
        CASE
          WHEN $3::text = 'trialing' THEN NOW() + (p.trial_days || ' days')::interval
          ELSE NULL
        END,
        NOW(),
        NOW() + ((COALESCE($4::integer, p.trial_days)) || ' days')::interval
      FROM selected_plan p
      WHERE NOT EXISTS (SELECT 1 FROM active_existing)
      ON CONFLICT DO NOTHING
      RETURNING id
    ),
    current_subscription AS (
      SELECT
        s.id,
        s.user_id,
        s.current_period_start,
        s.current_period_end
      FROM subscriptions s
      WHERE s.user_id = $1
        AND s.status IN ('trialing', 'active', 'past_due')
      ORDER BY s.created_at DESC, s.id DESC
      LIMIT 1
    )
    INSERT INTO subscription_usage (
      subscription_id,
      user_id,
      period_start,
      period_end
    )
    SELECT
      s.id,
      $1,
      s.current_period_start,
      s.current_period_end
    FROM current_subscription s
    WHERE NOT EXISTS (
        SELECT 1
        FROM subscription_usage su
        WHERE su.subscription_id = s.id
          AND su.period_start = s.current_period_start
      )
    ON CONFLICT (subscription_id)
    DO UPDATE SET
      user_id = EXCLUDED.user_id,
      period_start = EXCLUDED.period_start,
      period_end = EXCLUDED.period_end,
      updated_at = NOW()
  `,
    [clerkUserId, targetPlanCode, targetStatus, durationDays]
  );
}

export async function upsertUser({ clerkUserId, email, fullName }) {
  const normalizedEmail = typeof email === 'string' && email.trim() ? email.trim().toLowerCase() : null;

  const updatedByClerkId = await safeQuery(
    `
    UPDATE users
    SET
      email = COALESCE($2, users.email),
      full_name = COALESCE($3, users.full_name),
      updated_at = NOW()
    WHERE clerk_user_id = $1
    RETURNING id
  `,
    [clerkUserId, normalizedEmail, fullName || null]
  );

  if (!(updatedByClerkId?.rowCount > 0) && normalizedEmail) {
    const updatedByEmail = await safeQuery(
      `
      UPDATE users
      SET
        clerk_user_id = $1,
        email = $2,
        full_name = COALESCE($3, users.full_name),
        updated_at = NOW()
      WHERE lower(email) = lower($2)
      RETURNING id
    `,
      [clerkUserId, normalizedEmail, fullName || null]
    );

    if (!(updatedByEmail?.rowCount > 0)) {
      await safeQuery(
        `
        INSERT INTO users (clerk_user_id, email, full_name)
        VALUES ($1, $2, $3)
        ON CONFLICT (clerk_user_id)
        DO UPDATE SET
          email = COALESCE(EXCLUDED.email, users.email),
          full_name = COALESCE(EXCLUDED.full_name, users.full_name),
          updated_at = NOW()
      `,
        [clerkUserId, normalizedEmail, fullName || null]
      );
    }
  } else if (!(updatedByClerkId?.rowCount > 0)) {
    await safeQuery(
      `
      INSERT INTO users (clerk_user_id, email, full_name)
      VALUES ($1, $2, $3)
      ON CONFLICT (clerk_user_id)
      DO UPDATE SET
        email = COALESCE(EXCLUDED.email, users.email),
        full_name = COALESCE(EXCLUDED.full_name, users.full_name),
        updated_at = NOW()
    `,
      [clerkUserId, normalizedEmail, fullName || null]
    );
  }

  await ensureFreeTrialSubscription(clerkUserId);
}

export async function createGenerateRequest(payload) {
  const {
    clerkUserId,
    conversationId,
    prompt,
    userResponse,
    model,
    ratio,
    durationSeconds,
    resolution,
    promptEnhancement,
    watermark,
    referenceImageUri,
  } = payload;

  const result = await safeQuery(
    `
    INSERT INTO generate_requests (
      clerk_user_id,
      conversation_id,
      prompt,
      user_response,
      model,
      ratio,
      duration_seconds,
      resolution,
      reference_image_uri,
      prompt_enhancement,
      watermark
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
    RETURNING id
  `,
    [
      clerkUserId,
      conversationId || 'default',
      prompt,
      userResponse || null,
      model,
      ratio,
      durationSeconds,
      resolution,
      referenceImageUri || null,
      promptEnhancement,
      watermark,
    ]
  );

  return result?.rows?.[0]?.id || `mock-${Date.now()}`;
}

export async function markGenerateSuccess({ requestId, operationName, videoUri }) {
  await safeQuery(
    `
    UPDATE generate_requests
    SET status = 'succeeded',
      operation_name = $2,
      video_uri = $3,
      completed_at = NOW()
    WHERE id = $1
  `,
    [requestId, operationName || null, videoUri || null]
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

export async function getAllAgentMemory({ clerkUserId, limit = 800 }) {
  if (!clerkUserId) return [];
  const safeLimit = Math.max(1, Math.min(Number(limit) || 800, 2000));
  const result = await safeQuery(
    `
    SELECT conversation_id, role, content, created_at
    FROM agent_memory_entries
    WHERE clerk_user_id = $1
    ORDER BY created_at ASC
    LIMIT $2
  `,
    [clerkUserId, safeLimit]
  );
  return result?.rows || [];
}

export async function getSuccessfulVideoRequests({ clerkUserId, limit = 200 }) {
  if (!clerkUserId) return [];
  const safeLimit = Math.max(1, Math.min(Number(limit) || 200, 1000));
  const result = await safeQuery(
    `
    SELECT
      id,
      conversation_id,
      prompt,
      user_response,
      video_uri,
      rating,
      created_at,
      completed_at,
      COALESCE(completed_at, created_at) AS event_at
    FROM generate_requests
    WHERE clerk_user_id = $1
      AND status = 'succeeded'
      AND video_uri IS NOT NULL
    ORDER BY COALESCE(completed_at, created_at) ASC
    LIMIT $2
  `,
    [clerkUserId, safeLimit]
  );
  return result?.rows || [];
}

async function getActiveSubscription(clerkUserId) {
  if (!clerkUserId) return null;
  const result = await safeQuery(
    `
    SELECT
      s.id,
      s.user_id,
      s.status,
      s.trial_end_at,
      s.current_period_start,
      s.current_period_end,
      p.code AS plan_code,
      p.video_generations_limit,
      p.generation_seconds_limit,
      p.storage_mb_limit
    FROM subscriptions s
    JOIN plans p ON p.id = s.plan_id
    WHERE s.user_id = $1
      AND s.status IN ('trialing', 'active', 'past_due')
    ORDER BY s.created_at DESC
    LIMIT 1
  `,
    [clerkUserId]
  );
  return result?.rows?.[0] || null;
}

async function enforceSingleActiveSubscription(clerkUserId) {
  if (!clerkUserId) return;
  await safeQuery(
    `
    WITH ranked AS (
      SELECT
        id,
        ROW_NUMBER() OVER (ORDER BY created_at DESC, id DESC) AS rn
      FROM subscriptions
      WHERE user_id = $1
        AND status IN ('trialing', 'active', 'past_due')
    )
    UPDATE subscriptions s
    SET
      status = 'expired',
      ended_at = COALESCE(s.ended_at, NOW()),
      updated_at = NOW(),
      last_event_type = 'dedup_expired',
      last_event_at = NOW()
    FROM ranked r
    WHERE s.id = r.id
      AND r.rn > 1
  `,
    [clerkUserId]
  );
}

async function ensureUsagePeriodRow(subscription) {
  if (!subscription?.id) return;
  await safeQuery(
    `
    WITH per_sub AS (
      SELECT
        subscription_id,
        (MIN(id::text))::uuid AS keep_id,
        MIN(period_start) AS period_start,
        MAX(period_end) AS period_end,
        SUM(video_generations_used) AS video_generations_used,
        SUM(generation_seconds_used) AS generation_seconds_used,
        SUM(storage_mb_used) AS storage_mb_used,
        SUM(event_count) AS event_count,
        MAX(last_event_at) AS last_event_at,
        MAX(updated_at) AS updated_at
      FROM subscription_usage
      WHERE subscription_id = $1
      GROUP BY subscription_id
    )
    UPDATE subscription_usage su
    SET
      period_start = p.period_start,
      period_end = p.period_end,
      video_generations_used = p.video_generations_used,
      generation_seconds_used = p.generation_seconds_used,
      storage_mb_used = p.storage_mb_used,
      event_count = p.event_count,
      last_event_at = p.last_event_at,
      updated_at = p.updated_at
    FROM per_sub p
    WHERE su.id = p.keep_id
  `,
    [subscription.id]
  );

  await safeQuery(
    `
    DELETE FROM subscription_usage su
    USING (
      SELECT id,
        ROW_NUMBER() OVER (PARTITION BY subscription_id ORDER BY created_at ASC, id ASC) AS rn
      FROM subscription_usage
      WHERE subscription_id = $1
    ) ranked
    WHERE su.id = ranked.id
      AND ranked.rn > 1
  `,
    [subscription.id]
  );

  const updateResult = await safeQuery(
    `
    WITH target AS (
      SELECT id
      FROM subscription_usage
      WHERE subscription_id = $1
      ORDER BY created_at ASC, id ASC
      LIMIT 1
    )
    UPDATE subscription_usage su
    SET
      user_id = $2::text,
      period_start = $3::timestamptz,
      period_end = $4::timestamptz,
      updated_at = NOW()
    FROM target t
    WHERE su.id = t.id
    RETURNING su.id
  `,
    [
      subscription.id,
      subscription.user_id,
      subscription.current_period_start,
      subscription.current_period_end,
    ]
  );

  if (updateResult?.rowCount > 0) return;

  await safeQuery(
    `
    INSERT INTO subscription_usage (
      subscription_id,
      user_id,
      period_start,
      period_end
    )
    VALUES ($1::uuid, $2::text, $3::timestamptz, $4::timestamptz)
    ON CONFLICT (subscription_id)
    DO UPDATE SET
      user_id = EXCLUDED.user_id,
      period_start = EXCLUDED.period_start,
      period_end = EXCLUDED.period_end,
      updated_at = NOW()
  `,
    [
      subscription.id,
      subscription.user_id,
      subscription.current_period_start,
      subscription.current_period_end,
    ]
  );
}

export async function checkGenerateAllowed({ clerkUserId }) {
  if (!clerkUserId) {
    return { allowed: true };
  }

  await ensureFreeTrialSubscription(clerkUserId);
  await enforceSingleActiveSubscription(clerkUserId);
  const subscription = await getActiveSubscription(clerkUserId);
  if (!subscription) {
    return { allowed: false, reason: 'No active subscription found for this user.' };
  }

  const now = new Date();
  const trialEndAt = subscription.trial_end_at ? new Date(subscription.trial_end_at) : null;
  const periodEndAt = subscription.current_period_end ? new Date(subscription.current_period_end) : null;

  if (
    subscription.status === 'trialing' &&
    ((trialEndAt && now > trialEndAt) || (periodEndAt && now > periodEndAt))
  ) {
    await safeQuery(
      `
      UPDATE subscriptions
      SET status = 'expired',
          ended_at = NOW(),
          updated_at = NOW(),
          last_event_type = 'trial_expired',
          last_event_at = NOW()
      WHERE id = $1
    `,
      [subscription.id]
    );
    return { allowed: false, reason: 'Your free trial has ended. Please upgrade to continue generating.' };
  }

  await ensureUsagePeriodRow(subscription);
  const usageResult = await safeQuery(
    `
    SELECT COALESCE(SUM(video_generations_used), 0) AS video_generations_used
    FROM subscription_usage
    WHERE subscription_id = $1
  `,
    [subscription.id]
  );
  const used = Number(usageResult?.rows?.[0]?.video_generations_used || 0);
  const limit = subscription.video_generations_limit == null
    ? null
    : Number(subscription.video_generations_limit);

  if (limit != null && used >= limit) {
    const planLabel = subscription.plan_code === 'uwaterloo_free' ? 'Waterloo plan' : 'Trial';
    return {
      allowed: false,
      reason: `${planLabel} limit reached (${used}/${limit} videos).`,
      usage: { used, limit },
    };
  }

  return {
    allowed: true,
    usage: { used, limit },
    subscriptionId: subscription.id,
  };
}

export async function getSubscriptionStatus({ clerkUserId }) {
  if (!clerkUserId) return null;

  await ensureFreeTrialSubscription(clerkUserId);
  await enforceSingleActiveSubscription(clerkUserId);
  const subscription = await getActiveSubscription(clerkUserId);
  if (!subscription) {
    return {
      hasSubscription: false,
      allowed: false,
      reason: 'No active subscription found for this user.',
      usage: { used: 0, limit: null },
    };
  }

  await ensureUsagePeriodRow(subscription);
  const usageResult = await safeQuery(
    `
    SELECT COALESCE(SUM(video_generations_used), 0) AS video_generations_used
    FROM subscription_usage
    WHERE subscription_id = $1
  `,
    [subscription.id]
  );
  const used = Number(usageResult?.rows?.[0]?.video_generations_used || 0);
  const limit = subscription.video_generations_limit == null
    ? null
    : Number(subscription.video_generations_limit);

  const now = new Date();
  const trialEndAt = subscription.trial_end_at ? new Date(subscription.trial_end_at) : null;
  const periodEndAt = subscription.current_period_end ? new Date(subscription.current_period_end) : null;
  const trialExpired =
    subscription.status === 'trialing' &&
    ((trialEndAt && now > trialEndAt) || (periodEndAt && now > periodEndAt));
  const limitReached = limit != null && used >= limit;

  return {
    hasSubscription: true,
    allowed: !trialExpired && !limitReached,
    reason: trialExpired
      ? 'Your free trial has ended. Please upgrade to continue generating.'
      : limitReached
        ? `Usage limit reached (${used}/${limit} videos).`
        : null,
    planCode: subscription.plan_code,
    status: subscription.status,
    periodEnd: subscription.current_period_end,
    usage: { used, limit },
  };
}

export async function recordGenerationUsage({ clerkUserId, durationSeconds = 0, requestId }) {
  if (!clerkUserId) return;
  await enforceSingleActiveSubscription(clerkUserId);
  const subscription = await getActiveSubscription(clerkUserId);
  if (!subscription) return;
  await ensureUsagePeriodRow(subscription);

  const seconds = Number(durationSeconds || 0);

  const updateResult = await safeQuery(
    `
    WITH target AS (
      SELECT id
      FROM subscription_usage
      WHERE subscription_id = $1
      ORDER BY created_at ASC, id ASC
      LIMIT 1
    )
    UPDATE subscription_usage su
    SET
      user_id = $2::text,
      video_generations_used = su.video_generations_used + 1,
      generation_seconds_used = su.generation_seconds_used + $5::integer,
      event_count = su.event_count + 1,
      period_start = $3::timestamptz,
      period_end = $4::timestamptz,
      last_event_at = NOW(),
      last_event_type = 'video_generate',
      updated_at = NOW(),
      usage_events_log = CASE
        WHEN jsonb_array_length(su.usage_events_log) < 100
          THEN su.usage_events_log || jsonb_build_array(
            jsonb_build_object(
              'type', 'video_generate',
              'at', NOW(),
              'seconds', $5::integer,
              'request_id', $6::text
            )
          )
        ELSE su.usage_events_log
      END
    FROM target t
    WHERE su.id = t.id
    RETURNING su.id
  `,
    [
      subscription.id,
      clerkUserId,
      subscription.current_period_start,
      subscription.current_period_end,
      seconds,
      requestId || null,
    ]
  );

  if (!(updateResult?.rowCount > 0)) {
    await safeQuery(
    `
    INSERT INTO subscription_usage (
      subscription_id,
      user_id,
      period_start,
      period_end,
      video_generations_used,
      generation_seconds_used,
      event_count,
      last_event_at,
      last_event_type,
      usage_events_log
    )
    VALUES (
      $1::uuid,
      $2::text,
      $3::timestamptz,
      $4::timestamptz,
      1,
      $5::integer,
      1,
      NOW(),
      'video_generate',
      jsonb_build_array(
        jsonb_build_object(
          'type', 'video_generate',
          'at', NOW(),
          'seconds', $5::integer,
          'request_id', $6::text
      )
      )
    )
    ON CONFLICT (subscription_id)
    DO UPDATE SET
      video_generations_used = subscription_usage.video_generations_used + 1,
      generation_seconds_used = subscription_usage.generation_seconds_used + EXCLUDED.generation_seconds_used,
      event_count = subscription_usage.event_count + 1,
      period_start = EXCLUDED.period_start,
      period_end = EXCLUDED.period_end,
      last_event_at = NOW(),
      last_event_type = 'video_generate',
      updated_at = NOW()
  `,
      [
        subscription.id,
        clerkUserId,
        subscription.current_period_start,
        subscription.current_period_end,
        seconds,
        requestId || null,
      ]
    );
  }

  await safeQuery(
    `
    UPDATE subscriptions
    SET
      last_event_type = 'video_generate',
      last_event_id = $2::text,
      last_event_at = NOW(),
      updated_at = NOW()
    WHERE id = $1
  `,
    [subscription.id, requestId || null]
  );
}

export async function rateGenerateRequest({ clerkUserId, requestId, rating }) {
  if (!clerkUserId || !requestId) return null;
  const normalizedRating = Math.max(1, Math.min(5, Number(rating || 0)));
  const result = await safeQuery(
    `
    UPDATE generate_requests
    SET rating = $3::smallint
    WHERE id = $1
      AND clerk_user_id = $2
    RETURNING id, prompt, user_response, rating
  `,
    [requestId, clerkUserId, normalizedRating]
  );
  return result?.rows?.[0] || null;
}

export async function getTopRatedGeneratePatterns({ clerkUserId, limit = 12 }) {
  if (!clerkUserId) return [];
  const safeLimit = Math.max(1, Math.min(Number(limit) || 12, 50));
  const result = await safeQuery(
    `
    SELECT prompt, user_response, rating, created_at
    FROM generate_requests
    WHERE clerk_user_id = $1
      AND status = 'succeeded'
      AND rating = 5
    ORDER BY created_at DESC
    LIMIT $2
  `,
    [clerkUserId, safeLimit]
  );
  return result?.rows || [];
}

export async function createSharedChatSnapshot({ shareId, ownerClerkUserId, title, chatPayload }) {
  if (!shareId || !ownerClerkUserId || !chatPayload) return null;
  const result = await safeQuery(
    `
    INSERT INTO shared_chats (id, owner_clerk_user_id, title, chat_payload)
    VALUES ($1, $2, $3, $4::jsonb)
    ON CONFLICT (id) DO UPDATE SET
      owner_clerk_user_id = EXCLUDED.owner_clerk_user_id,
      title = EXCLUDED.title,
      chat_payload = EXCLUDED.chat_payload
    RETURNING id, title, chat_payload, created_at
  `,
    [shareId, ownerClerkUserId, title || 'Shared Story', JSON.stringify(chatPayload)]
  );
  return result?.rows?.[0] || null;
}

export async function getSharedChatSnapshot({ shareId }) {
  if (!shareId) return null;
  const result = await safeQuery(
    `
    SELECT id, title, chat_payload, created_at
    FROM shared_chats
    WHERE id = $1
    LIMIT 1
  `,
    [shareId]
  );
  return result?.rows?.[0] || null;
}
