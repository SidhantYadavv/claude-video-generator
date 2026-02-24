import { Pool } from 'pg';
import { GoogleAuth } from 'google-auth-library';
import { URL } from 'url';

const shouldUseSsl = process.env.PGSSL === 'true';
const useIamAuth = process.env.USE_IAM_AUTH === 'true';
const defaultTrialDays = Number(process.env.DEFAULT_TRIAL_DAYS || 14);
const defaultTrialVideoLimit = Number(process.env.TRIAL_VIDEO_GENERATIONS_LIMIT || 1);
const defaultTrialCreditsLimit = Number(process.env.TRIAL_MONTHLY_CREDITS_LIMIT || 300);
const defaultTrialSecondsLimit = Number(process.env.TRIAL_GENERATION_SECONDS_LIMIT || 240);
const defaultTrialStorageMbLimit = Number(process.env.TRIAL_STORAGE_MB_LIMIT || 2048);
const starterVideoLimit = Number(process.env.STARTER_VIDEO_GENERATIONS_LIMIT || 80);
const proVideoLimit = Number(process.env.PRO_VIDEO_GENERATIONS_LIMIT || 400);
const businessVideoLimit = Number(process.env.BUSINESS_VIDEO_GENERATIONS_LIMIT || 1400);
const starterCreditsLimit = Number(process.env.STARTER_MONTHLY_CREDITS_LIMIT || 6400);
const proCreditsLimit = Number(process.env.PRO_MONTHLY_CREDITS_LIMIT || 32000);
const businessCreditsLimit = Number(process.env.BUSINESS_MONTHLY_CREDITS_LIMIT || 112000);
const starterPriceCents = Number(process.env.STARTER_PRICE_CENTS || 3900);
const proPriceCents = Number(process.env.PRO_PRICE_CENTS || 14900);
const businessPriceCents = Number(process.env.BUSINESS_PRICE_CENTS || 39900);
const stripePriceStarter = String(process.env.STRIPE_PRICE_STARTER || '');
const stripePricePro = String(process.env.STRIPE_PRICE_PRO || '');
const stripePriceBusiness = String(process.env.STRIPE_PRICE_BUSINESS || '');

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

      ALTER TABLE users
      ADD COLUMN IF NOT EXISTS stripe_customer_id TEXT;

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

      ALTER TABLE generate_requests
      ADD COLUMN IF NOT EXISTS credits_cost INTEGER NOT NULL DEFAULT 0;

      CREATE INDEX IF NOT EXISTS idx_generate_requests_user_succeeded_event_desc
      ON generate_requests (clerk_user_id, conversation_id, COALESCE(completed_at, created_at) DESC)
      WHERE status = 'succeeded' AND video_uri IS NOT NULL;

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

      CREATE INDEX IF NOT EXISTS idx_agent_memory_user_created
      ON agent_memory_entries (clerk_user_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS plans (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        code TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        price_cents INTEGER NOT NULL DEFAULT 0,
        billing_interval TEXT NOT NULL DEFAULT 'month',
        stripe_product_id TEXT,
        stripe_price_id TEXT,
        allow_4k BOOLEAN NOT NULL DEFAULT false,
        trial_days INTEGER NOT NULL DEFAULT 0,
        monthly_credits_limit INTEGER,
        video_generations_limit INTEGER,
        generation_seconds_limit INTEGER,
        storage_mb_limit NUMERIC(12,2),
        is_active BOOLEAN NOT NULL DEFAULT true,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      ALTER TABLE plans
      ADD COLUMN IF NOT EXISTS stripe_product_id TEXT;

      ALTER TABLE plans
      ADD COLUMN IF NOT EXISTS stripe_price_id TEXT;

      ALTER TABLE plans
      ADD COLUMN IF NOT EXISTS allow_4k BOOLEAN NOT NULL DEFAULT false;

      ALTER TABLE plans
      ADD COLUMN IF NOT EXISTS monthly_credits_limit INTEGER;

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

      CREATE UNIQUE INDEX IF NOT EXISTS idx_subscriptions_provider_subscription_unique
      ON subscriptions(provider_subscription_id)
      WHERE provider_subscription_id IS NOT NULL;

      CREATE TABLE IF NOT EXISTS subscription_usage (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        subscription_id UUID NOT NULL REFERENCES subscriptions(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL,
        period_start TIMESTAMPTZ NOT NULL,
        period_end TIMESTAMPTZ NOT NULL,
        credits_used INTEGER NOT NULL DEFAULT 0,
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

      ALTER TABLE subscription_usage
      ADD COLUMN IF NOT EXISTS credits_used INTEGER NOT NULL DEFAULT 0;

      CREATE TABLE IF NOT EXISTS stripe_webhook_events (
        id TEXT PRIMARY KEY,
        event_type TEXT NOT NULL,
        payload JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS shared_chats (
        id TEXT PRIMARY KEY,
        owner_clerk_user_id TEXT NOT NULL,
        title TEXT,
        chat_payload JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS idx_shared_chats_owner_created
      ON shared_chats(owner_clerk_user_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS workflow_definitions (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        clerk_user_id TEXT NOT NULL,
        name TEXT NOT NULL,
        description TEXT,
        status TEXT NOT NULL DEFAULT 'active',
        current_version_id UUID,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS idx_workflow_definitions_user_created
      ON workflow_definitions (clerk_user_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS workflow_versions (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        workflow_id UUID NOT NULL REFERENCES workflow_definitions(id) ON DELETE CASCADE,
        version_number INTEGER NOT NULL,
        graph_json JSONB NOT NULL,
        is_published BOOLEAN NOT NULL DEFAULT false,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE(workflow_id, version_number)
      );

      CREATE INDEX IF NOT EXISTS idx_workflow_versions_workflow_created
      ON workflow_versions (workflow_id, created_at DESC);

      ALTER TABLE workflow_definitions
      ADD COLUMN IF NOT EXISTS current_version_id UUID;

      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1
          FROM pg_constraint
          WHERE conname = 'workflow_definitions_current_version_fk'
        ) THEN
          ALTER TABLE workflow_definitions
          ADD CONSTRAINT workflow_definitions_current_version_fk
          FOREIGN KEY (current_version_id)
          REFERENCES workflow_versions(id)
          ON DELETE SET NULL;
        END IF;
      END $$;

      CREATE TABLE IF NOT EXISTS workflow_runs (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        workflow_id UUID NOT NULL REFERENCES workflow_definitions(id) ON DELETE CASCADE,
        workflow_version_id UUID NOT NULL REFERENCES workflow_versions(id) ON DELETE CASCADE,
        clerk_user_id TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'queued',
        input_json JSONB NOT NULL DEFAULT '{}'::jsonb,
        output_json JSONB,
        error_summary TEXT,
        started_at TIMESTAMPTZ,
        finished_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS idx_workflow_runs_user_created
      ON workflow_runs (clerk_user_id, created_at DESC);

      CREATE INDEX IF NOT EXISTS idx_workflow_runs_workflow_created
      ON workflow_runs (workflow_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS workflow_node_runs (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        workflow_run_id UUID NOT NULL REFERENCES workflow_runs(id) ON DELETE CASCADE,
        node_id TEXT NOT NULL,
        node_type TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'queued',
        attempt INTEGER NOT NULL DEFAULT 1,
        input_json JSONB,
        output_json JSONB,
        error_json JSONB,
        started_at TIMESTAMPTZ,
        finished_at TIMESTAMPTZ,
        duration_ms INTEGER,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS idx_workflow_node_runs_run_created
      ON workflow_node_runs (workflow_run_id, created_at ASC);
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

    await pool.query(
      `
      CREATE UNIQUE INDEX IF NOT EXISTS idx_users_stripe_customer_unique
      ON users (stripe_customer_id)
      WHERE stripe_customer_id IS NOT NULL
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
          SUM(credits_used) AS credits_used,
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
        credits_used = m.credits_used,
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
        stripe_product_id,
        stripe_price_id,
        allow_4k,
        trial_days,
        monthly_credits_limit,
        video_generations_limit,
        generation_seconds_limit,
        storage_mb_limit,
        is_active
      )
      VALUES ($1, $2, 0, 'month', NULL, NULL, false, $3, $4, $5, $6, $7, true)
      ON CONFLICT (code)
      DO UPDATE SET
        stripe_product_id = EXCLUDED.stripe_product_id,
        stripe_price_id = EXCLUDED.stripe_price_id,
        allow_4k = EXCLUDED.allow_4k,
        trial_days = EXCLUDED.trial_days,
        monthly_credits_limit = EXCLUDED.monthly_credits_limit,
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
        defaultTrialCreditsLimit,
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
        stripe_product_id,
        stripe_price_id,
        allow_4k,
        trial_days,
        monthly_credits_limit,
        video_generations_limit,
        generation_seconds_limit,
        storage_mb_limit,
        is_active
      )
      VALUES ($1, $2, $3, 'month', NULL, $4, true, 0, $5, $6, NULL, NULL, true)
      ON CONFLICT (code)
      DO UPDATE SET
        price_cents = EXCLUDED.price_cents,
        stripe_price_id = EXCLUDED.stripe_price_id,
        allow_4k = EXCLUDED.allow_4k,
        monthly_credits_limit = EXCLUDED.monthly_credits_limit,
        video_generations_limit = EXCLUDED.video_generations_limit,
        is_active = true,
        updated_at = NOW()
    `,
      ['starter', 'Starter', starterPriceCents, stripePriceStarter || null, starterCreditsLimit, starterVideoLimit]
    );

    await pool.query(
      `
      INSERT INTO plans (
        code,
        name,
        price_cents,
        billing_interval,
        stripe_product_id,
        stripe_price_id,
        allow_4k,
        trial_days,
        monthly_credits_limit,
        video_generations_limit,
        generation_seconds_limit,
        storage_mb_limit,
        is_active
      )
      VALUES ($1, $2, $3, 'month', NULL, $4, true, 0, $5, $6, NULL, NULL, true)
      ON CONFLICT (code)
      DO UPDATE SET
        price_cents = EXCLUDED.price_cents,
        stripe_price_id = EXCLUDED.stripe_price_id,
        allow_4k = EXCLUDED.allow_4k,
        monthly_credits_limit = EXCLUDED.monthly_credits_limit,
        video_generations_limit = EXCLUDED.video_generations_limit,
        is_active = true,
        updated_at = NOW()
    `,
      ['pro', 'Pro', proPriceCents, stripePricePro || null, proCreditsLimit, proVideoLimit]
    );

    await pool.query(
      `
      INSERT INTO plans (
        code,
        name,
        price_cents,
        billing_interval,
        stripe_product_id,
        stripe_price_id,
        allow_4k,
        trial_days,
        monthly_credits_limit,
        video_generations_limit,
        generation_seconds_limit,
        storage_mb_limit,
        is_active
      )
      VALUES ($1, $2, $3, 'month', NULL, $4, true, 0, $5, $6, NULL, NULL, true)
      ON CONFLICT (code)
      DO UPDATE SET
        price_cents = EXCLUDED.price_cents,
        stripe_price_id = EXCLUDED.stripe_price_id,
        allow_4k = EXCLUDED.allow_4k,
        monthly_credits_limit = EXCLUDED.monthly_credits_limit,
        video_generations_limit = EXCLUDED.video_generations_limit,
        is_active = true,
        updated_at = NOW()
    `,
      ['business', 'Business', businessPriceCents, stripePriceBusiness || null, businessCreditsLimit, businessVideoLimit]
    );

    await pool.query(
      `
      UPDATE plans
      SET
        is_active = false,
        updated_at = NOW()
      WHERE code = 'uwaterloo_free'
    `
    );

    console.log('Database schema ensured.');
  } catch (err) {
    console.warn('Failed to ensure schema (continuing without DB):', err.message);
  }
}

async function ensureFreeTrialSubscription(clerkUserId) {
  if (!clerkUserId) return;

  await safeQuery(
    `
    UPDATE subscriptions s
    SET
      status = 'expired',
      ended_at = COALESCE(s.ended_at, NOW()),
      updated_at = NOW(),
      last_event_type = 'legacy_plan_expired',
      last_event_at = NOW()
    FROM plans p
    WHERE s.plan_id = p.id
      AND s.user_id = $1
      AND s.provider = 'internal'
      AND s.status IN ('trialing', 'active', 'past_due')
      AND p.code = 'uwaterloo_free'
  `,
    [clerkUserId]
  );

  const hasStripeActiveResult = await safeQuery(
    `
    SELECT EXISTS (
      SELECT 1
      FROM subscriptions
      WHERE user_id = $1
        AND provider = 'stripe'
        AND status IN ('trialing', 'active', 'past_due')
    ) AS has_stripe_active
  `,
    [clerkUserId]
  );
  const hasStripeActive = Boolean(hasStripeActiveResult?.rows?.[0]?.has_stripe_active);

  if (hasStripeActive) {
    await safeQuery(
      `
      UPDATE subscriptions
      SET
        status = 'expired',
        ended_at = COALESCE(ended_at, NOW()),
        updated_at = NOW(),
        last_event_type = 'internal_replaced_by_stripe',
        last_event_at = NOW()
      WHERE user_id = $1
        AND provider = 'internal'
        AND status IN ('trialing', 'active', 'past_due')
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
      WHERE code = 'free_trial' AND is_active = true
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
        'trialing',
        'internal',
        NOW(),
        NOW() + (p.trial_days || ' days')::interval,
        NOW(),
        NOW() + (p.trial_days || ' days')::interval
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
      JOIN plans p ON p.id = s.plan_id
      WHERE s.user_id = $1
        AND s.status IN ('trialing', 'active', 'past_due')
      ORDER BY
        CASE WHEN s.provider = 'stripe' THEN 0 ELSE 1 END,
        CASE p.code
          WHEN 'business' THEN 0
          WHEN 'pro' THEN 1
          WHEN 'starter' THEN 2
          WHEN 'free_trial' THEN 3
          ELSE 9
        END,
        s.current_period_end DESC,
        s.created_at DESC,
        s.id DESC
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
    [clerkUserId]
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
    creditsCost,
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
      credits_cost,
      reference_image_uri,
      prompt_enhancement,
      watermark
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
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
      Number(creditsCost || 0),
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

export async function getConversationHistoryPage({ clerkUserId, offset = 0, limit = 6 }) {
  if (!clerkUserId) return { rows: [], hasMore: false, nextOffset: 0 };
  const safeOffset = Math.max(0, Number(offset) || 0);
  const safeLimit = Math.max(1, Math.min(Number(limit) || 6, 20));
  const requestLimit = safeLimit + 1;
  const result = await safeQuery(
    `
    WITH combined_events AS (
      SELECT conversation_id, created_at AS event_at
      FROM agent_memory_entries
      WHERE clerk_user_id = $1
      UNION ALL
      SELECT conversation_id, COALESCE(completed_at, created_at) AS event_at
      FROM generate_requests
      WHERE clerk_user_id = $1
        AND status = 'succeeded'
        AND video_uri IS NOT NULL
    ),
    ranked_conversations AS (
      SELECT
        conversation_id,
        MAX(event_at) AS last_event_at
      FROM combined_events
      GROUP BY conversation_id
    ),
    ordered_conversations AS (
      SELECT conversation_id, last_event_at
      FROM ranked_conversations
      ORDER BY last_event_at DESC
      OFFSET $2
      LIMIT $3
    )
    SELECT conversation_id, last_event_at
    FROM ordered_conversations
    ORDER BY last_event_at DESC
  `,
    [clerkUserId, safeOffset, requestLimit]
  );
  const rows = result?.rows || [];
  const hasMore = rows.length > safeLimit;
  const pagedRows = hasMore ? rows.slice(0, safeLimit) : rows;
  return {
    rows: pagedRows,
    hasMore,
    nextOffset: safeOffset + pagedRows.length,
  };
}

export async function getAgentMemoryForConversations({
  clerkUserId,
  conversationIds = [],
  maxMessagesPerConversation = 48,
}) {
  if (!clerkUserId || !Array.isArray(conversationIds) || conversationIds.length === 0) return [];
  const normalizedConversationIds = Array.from(
    new Set(
      conversationIds
        .map((id) => String(id || '').trim())
        .filter(Boolean)
    )
  );
  if (normalizedConversationIds.length === 0) return [];
  const safeMaxPerConversation = Math.max(8, Math.min(Number(maxMessagesPerConversation) || 48, 240));
  const result = await safeQuery(
    `
    WITH ranked AS (
      SELECT
        conversation_id,
        role,
        content,
        created_at,
        ROW_NUMBER() OVER (
          PARTITION BY conversation_id
          ORDER BY created_at DESC
        ) AS rn
      FROM agent_memory_entries
      WHERE clerk_user_id = $1
        AND conversation_id = ANY($2::text[])
        AND role IN ('user_prompt', 'agent_plan', 'agent_plan_payload', 'user_reply', 'agent_answer', 'final_prompt')
    )
    SELECT conversation_id, role, content, created_at
    FROM ranked
    WHERE rn <= $3
    ORDER BY created_at ASC
  `,
    [clerkUserId, normalizedConversationIds, safeMaxPerConversation]
  );
  return result?.rows || [];
}

export async function getSuccessfulVideoRequestsForConversations({
  clerkUserId,
  conversationIds = [],
  maxVideosPerConversation = 32,
}) {
  if (!clerkUserId || !Array.isArray(conversationIds) || conversationIds.length === 0) return [];
  const normalizedConversationIds = Array.from(
    new Set(
      conversationIds
        .map((id) => String(id || '').trim())
        .filter(Boolean)
    )
  );
  if (normalizedConversationIds.length === 0) return [];
  const safeMaxPerConversation = Math.max(4, Math.min(Number(maxVideosPerConversation) || 32, 120));
  const result = await safeQuery(
    `
    WITH ranked AS (
      SELECT
        id,
        conversation_id,
        prompt,
        user_response,
        video_uri,
        rating,
        created_at,
        completed_at,
        COALESCE(completed_at, created_at) AS event_at,
        ROW_NUMBER() OVER (
          PARTITION BY conversation_id
          ORDER BY COALESCE(completed_at, created_at) DESC
        ) AS rn
      FROM generate_requests
      WHERE clerk_user_id = $1
        AND conversation_id = ANY($2::text[])
        AND status = 'succeeded'
        AND video_uri IS NOT NULL
    )
    SELECT
      id,
      conversation_id,
      prompt,
      user_response,
      video_uri,
      rating,
      created_at,
      completed_at,
      event_at
    FROM ranked
    WHERE rn <= $3
    ORDER BY event_at ASC
  `,
    [clerkUserId, normalizedConversationIds, safeMaxPerConversation]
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
      s.provider,
      p.code AS plan_code,
      p.monthly_credits_limit,
      p.video_generations_limit,
      p.generation_seconds_limit,
      p.storage_mb_limit
    FROM subscriptions s
    JOIN plans p ON p.id = s.plan_id
    WHERE s.user_id = $1
      AND s.status IN ('trialing', 'active', 'past_due')
    ORDER BY
      CASE WHEN s.provider = 'stripe' THEN 0 ELSE 1 END,
      CASE p.code
        WHEN 'business' THEN 0
        WHEN 'pro' THEN 1
        WHEN 'starter' THEN 2
        WHEN 'free_trial' THEN 3
        ELSE 9
      END,
      s.current_period_end DESC,
      s.created_at DESC,
      s.id DESC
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
        s.id,
        ROW_NUMBER() OVER (
          ORDER BY
            CASE WHEN s.provider = 'stripe' THEN 0 ELSE 1 END,
            CASE p.code
              WHEN 'business' THEN 0
              WHEN 'pro' THEN 1
              WHEN 'starter' THEN 2
              WHEN 'free_trial' THEN 3
              ELSE 9
            END,
            s.current_period_end DESC,
            s.created_at DESC,
            s.id DESC
        ) AS rn
      FROM subscriptions s
      JOIN plans p ON p.id = s.plan_id
      WHERE s.user_id = $1
        AND s.status IN ('trialing', 'active', 'past_due')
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
        SUM(credits_used) AS credits_used,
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
      credits_used = p.credits_used,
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

async function createFreeTrialIfMissing(clerkUserId) {
  if (!clerkUserId) return;
  await safeQuery(
    `
    WITH active_existing AS (
      SELECT 1
      FROM subscriptions
      WHERE user_id = $1
        AND status IN ('trialing', 'active', 'past_due')
      LIMIT 1
    ),
    selected_plan AS (
      SELECT id, trial_days
      FROM plans
      WHERE code = 'free_trial'
      LIMIT 1
    )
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
      'trialing',
      'internal',
      NOW(),
      NOW() + (p.trial_days || ' days')::interval,
      NOW(),
      NOW() + (p.trial_days || ' days')::interval
    FROM selected_plan p
    WHERE NOT EXISTS (SELECT 1 FROM active_existing)
    ON CONFLICT DO NOTHING
  `,
    [clerkUserId]
  );
}

export async function checkGenerateAllowed({ clerkUserId, requiredCredits = 0 }) {
  if (!clerkUserId) {
    return { allowed: true };
  }

  await ensureFreeTrialSubscription(clerkUserId);
  await enforceSingleActiveSubscription(clerkUserId);
  let subscription = await getActiveSubscription(clerkUserId);
  if (!subscription) {
    // Recovery path: if provisioning raced or failed silently, create free trial once and re-check.
    await createFreeTrialIfMissing(clerkUserId);
    await ensureFreeTrialSubscription(clerkUserId);
    subscription = await getActiveSubscription(clerkUserId);
  }
  if (!subscription) {
    // Avoid hard-blocking freshly signed-up users during provisioning races.
    return {
      allowed: true,
      reason: null,
      usage: { used: 0, limit: defaultTrialCreditsLimit },
      estimatedCost: Math.max(0, Number(requiredCredits || 0)),
      remaining: defaultTrialCreditsLimit,
      subscriptionId: null,
      planCode: 'free_trial',
    };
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
    SELECT COALESCE(SUM(credits_used), 0) AS credits_used
    FROM subscription_usage
    WHERE subscription_id = $1
  `,
    [subscription.id]
  );
  const used = Number(usageResult?.rows?.[0]?.credits_used || 0);
  const limit = subscription.monthly_credits_limit == null
    ? null
    : Number(subscription.monthly_credits_limit);
  const estimatedCost = Math.max(0, Number(requiredCredits || 0));

  if (limit != null && used + estimatedCost > limit) {
    return {
      allowed: false,
      reason: `Credits exceeded (${used}/${limit}). This render needs ${estimatedCost} credits.`,
      usage: { used, limit },
      estimatedCost,
    };
  }

  return {
    allowed: true,
    usage: { used, limit },
    estimatedCost,
    remaining: limit == null ? null : Math.max(0, limit - used),
    subscriptionId: subscription.id,
    planCode: subscription.plan_code,
  };
}

export async function getSubscriptionStatus({ clerkUserId }) {
  if (!clerkUserId) return null;

  await ensureFreeTrialSubscription(clerkUserId);
  await enforceSingleActiveSubscription(clerkUserId);
  let subscription = await getActiveSubscription(clerkUserId);
  if (!subscription) {
    await createFreeTrialIfMissing(clerkUserId);
    await ensureFreeTrialSubscription(clerkUserId);
    subscription = await getActiveSubscription(clerkUserId);
  }
  if (!subscription) {
    // Graceful fallback for newly provisioned accounts before subscription rows settle.
    return {
      hasSubscription: true,
      allowed: true,
      reason: null,
      planCode: 'free_trial',
      status: 'trialing',
      periodEnd: null,
      usage: { used: 0, limit: defaultTrialCreditsLimit },
      usageUnit: 'credits',
      remainingCredits: defaultTrialCreditsLimit,
    };
  }

  await ensureUsagePeriodRow(subscription);
  const usageResult = await safeQuery(
    `
    SELECT COALESCE(SUM(credits_used), 0) AS credits_used
    FROM subscription_usage
    WHERE subscription_id = $1
  `,
    [subscription.id]
  );
  const used = Number(usageResult?.rows?.[0]?.credits_used || 0);
  const limit = subscription.monthly_credits_limit == null
    ? null
    : Number(subscription.monthly_credits_limit);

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
        ? `Usage limit reached (${used}/${limit} credits).`
        : null,
    planCode: subscription.plan_code,
    subscriptionId: subscription.id,
    status: subscription.status,
    periodStart: subscription.current_period_start,
    periodEnd: subscription.current_period_end,
    usage: { used, limit },
    usageUnit: 'credits',
    remainingCredits: limit == null ? null : Math.max(0, limit - used),
  };
}

export async function recordGenerationUsage({
  clerkUserId,
  durationSeconds = 0,
  requestId,
  creditsCost = 0,
}) {
  if (!clerkUserId) return;
  await enforceSingleActiveSubscription(clerkUserId);
  const subscription = await getActiveSubscription(clerkUserId);
  if (!subscription) return;
  await ensureUsagePeriodRow(subscription);

  const seconds = Number(durationSeconds || 0);
  const cost = Math.max(0, Number(creditsCost || 0));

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
      credits_used = su.credits_used + $5::integer,
      video_generations_used = su.video_generations_used + 1,
      generation_seconds_used = su.generation_seconds_used + $6::integer,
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
              'seconds', $6::integer,
              'credits', $5::integer,
              'request_id', $7::text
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
      cost,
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
      credits_used,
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
      $5::integer,
      1,
      $6::integer,
      1,
      NOW(),
      'video_generate',
      jsonb_build_array(
        jsonb_build_object(
          'type', 'video_generate',
          'at', NOW(),
          'seconds', $6::integer,
          'credits', $5::integer,
          'request_id', $7::text
      )
      )
    )
    ON CONFLICT (subscription_id)
    DO UPDATE SET
      credits_used = subscription_usage.credits_used + EXCLUDED.credits_used,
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
        cost,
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

export async function getUserByClerkId({ clerkUserId }) {
  if (!clerkUserId) return null;
  const result = await safeQuery(
    `
    SELECT id, clerk_user_id, email, full_name, stripe_customer_id
    FROM users
    WHERE clerk_user_id = $1
    LIMIT 1
  `,
    [clerkUserId]
  );
  return result?.rows?.[0] || null;
}

export async function getUserByEmail({ email }) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!normalizedEmail) return null;
  const result = await safeQuery(
    `
    SELECT id, clerk_user_id, email, full_name, stripe_customer_id
    FROM users
    WHERE lower(email) = lower($1)
    LIMIT 1
  `,
    [normalizedEmail]
  );
  return result?.rows?.[0] || null;
}

export async function getUserByStripeCustomerId({ stripeCustomerId }) {
  const normalized = String(stripeCustomerId || '').trim();
  if (!normalized) return null;
  const result = await safeQuery(
    `
    SELECT id, clerk_user_id, email, full_name, stripe_customer_id
    FROM users
    WHERE stripe_customer_id = $1
    LIMIT 1
  `,
    [normalized]
  );
  return result?.rows?.[0] || null;
}

export async function setUserStripeCustomerId({ clerkUserId, stripeCustomerId }) {
  const normalizedCustomerId = String(stripeCustomerId || '').trim();
  if (!clerkUserId || !normalizedCustomerId) return null;
  const result = await safeQuery(
    `
    UPDATE users
    SET stripe_customer_id = $2,
        updated_at = NOW()
    WHERE clerk_user_id = $1
    RETURNING clerk_user_id, stripe_customer_id
  `,
    [clerkUserId, normalizedCustomerId]
  );
  return result?.rows?.[0] || null;
}

export async function getPlanCatalog() {
  const result = await safeQuery(
    `
    SELECT
      id,
      code,
      name,
      price_cents,
      billing_interval,
      stripe_price_id,
      allow_4k,
      trial_days,
      monthly_credits_limit,
      video_generations_limit,
      generation_seconds_limit,
      storage_mb_limit
    FROM plans
    WHERE is_active = true
    ORDER BY
      CASE code
        WHEN 'free_trial' THEN 0
        WHEN 'starter' THEN 1
        WHEN 'pro' THEN 2
        WHEN 'business' THEN 3
        ELSE 99
      END,
      price_cents ASC
  `
  );
  return result?.rows || [];
}

export async function getPlanByCode({ code }) {
  const normalizedCode = String(code || '').trim();
  if (!normalizedCode) return null;
  const result = await safeQuery(
    `
    SELECT
      id,
      code,
      name,
      price_cents,
      billing_interval,
      stripe_price_id,
      allow_4k,
      trial_days,
      monthly_credits_limit,
      video_generations_limit,
      generation_seconds_limit,
      storage_mb_limit
    FROM plans
    WHERE code = $1
      AND is_active = true
    LIMIT 1
  `,
    [normalizedCode]
  );
  return result?.rows?.[0] || null;
}

export async function getPlanByStripePriceId({ stripePriceId }) {
  const normalizedPriceId = String(stripePriceId || '').trim();
  if (!normalizedPriceId) return null;
  const result = await safeQuery(
    `
    SELECT
      id,
      code,
      name,
      stripe_price_id,
      price_cents,
      billing_interval,
      allow_4k,
      monthly_credits_limit,
      video_generations_limit
    FROM plans
    WHERE stripe_price_id = $1
      AND is_active = true
    LIMIT 1
  `,
    [normalizedPriceId]
  );
  return result?.rows?.[0] || null;
}

export async function markStripeWebhookEventProcessed({ eventId, eventType, payload }) {
  const normalizedEventId = String(eventId || '').trim();
  if (!normalizedEventId) return false;
  const result = await safeQuery(
    `
    INSERT INTO stripe_webhook_events (id, event_type, payload)
    VALUES ($1, $2, $3::jsonb)
    ON CONFLICT (id) DO NOTHING
    RETURNING id
  `,
    [normalizedEventId, String(eventType || 'unknown'), JSON.stringify(payload || {})]
  );
  return Boolean(result?.rowCount > 0);
}

const mapStripeStatusToInternal = (status) => {
  const normalized = String(status || '').toLowerCase();
  if (normalized === 'trialing') return 'trialing';
  if (normalized === 'active') return 'active';
  if (normalized === 'past_due') return 'past_due';
  if (normalized === 'canceled') return 'canceled';
  if (normalized === 'incomplete_expired') return 'expired';
  if (normalized === 'unpaid') return 'past_due';
  return 'active';
};

export async function upsertStripeSubscription({
  clerkUserId,
  stripeCustomerId,
  stripeSubscriptionId,
  stripePriceId,
  stripeStatus,
  currentPeriodStartEpoch,
  currentPeriodEndEpoch,
  cancelAtPeriodEnd = false,
  eventType,
  eventId,
  eventPayload,
}) {
  if (!clerkUserId || !stripeSubscriptionId) {
    return { ok: false, error: 'Missing user or subscription id' };
  }
  const plan = await getPlanByStripePriceId({ stripePriceId });
  if (!plan?.id) {
    return { ok: false, error: `No active plan found for Stripe price ${stripePriceId || 'unknown'}` };
  }

  const internalStatus = mapStripeStatusToInternal(stripeStatus);
  const periodStart = Number(currentPeriodStartEpoch || Math.floor(Date.now() / 1000));
  const periodEnd = Number(currentPeriodEndEpoch || periodStart + 30 * 24 * 60 * 60);

  const upserted = await safeQuery(
    `
    INSERT INTO subscriptions (
      user_id,
      plan_id,
      status,
      provider,
      provider_customer_id,
      provider_subscription_id,
      started_at,
      trial_end_at,
      current_period_start,
      current_period_end,
      cancel_at_period_end,
      canceled_at,
      ended_at,
      last_event_type,
      last_event_id,
      last_event_at,
      billing_event_log,
      updated_at
    )
    VALUES (
      $1,
      $2::uuid,
      $3,
      'stripe',
      $4,
      $5,
      TO_TIMESTAMP($6),
      NULL,
      TO_TIMESTAMP($6),
      TO_TIMESTAMP($7),
      $8,
      CASE WHEN $3 = 'canceled' THEN NOW() ELSE NULL END,
      CASE WHEN $3 IN ('canceled', 'expired') THEN NOW() ELSE NULL END,
      $9,
      $10,
      NOW(),
      jsonb_build_array($11::jsonb),
      NOW()
    )
    ON CONFLICT (provider_subscription_id)
    DO UPDATE SET
      user_id = EXCLUDED.user_id,
      plan_id = EXCLUDED.plan_id,
      status = EXCLUDED.status,
      provider_customer_id = EXCLUDED.provider_customer_id,
      current_period_start = EXCLUDED.current_period_start,
      current_period_end = EXCLUDED.current_period_end,
      cancel_at_period_end = EXCLUDED.cancel_at_period_end,
      canceled_at = CASE WHEN EXCLUDED.status = 'canceled' THEN NOW() ELSE subscriptions.canceled_at END,
      ended_at = CASE WHEN EXCLUDED.status IN ('canceled', 'expired') THEN NOW() ELSE subscriptions.ended_at END,
      last_event_type = EXCLUDED.last_event_type,
      last_event_id = EXCLUDED.last_event_id,
      last_event_at = NOW(),
      billing_event_log = CASE
        WHEN jsonb_array_length(subscriptions.billing_event_log) < 100
          THEN subscriptions.billing_event_log || jsonb_build_array($11::jsonb)
        ELSE subscriptions.billing_event_log
      END,
      updated_at = NOW()
    RETURNING id, status, current_period_start, current_period_end
  `,
    [
      clerkUserId,
      plan.id,
      internalStatus,
      stripeCustomerId || null,
      stripeSubscriptionId,
      periodStart,
      periodEnd,
      Boolean(cancelAtPeriodEnd),
      String(eventType || 'stripe_event'),
      String(eventId || ''),
      JSON.stringify(eventPayload || {}),
    ]
  );

  const subscriptionId = upserted?.rows?.[0]?.id;
  if (!subscriptionId) {
    return { ok: false, error: 'Unable to upsert subscription row' };
  }

  await safeQuery(
    `
    UPDATE subscriptions
    SET
      status = 'expired',
      ended_at = COALESCE(ended_at, NOW()),
      updated_at = NOW(),
      last_event_type = 'stripe_replace_expired',
      last_event_at = NOW()
    WHERE user_id = $1
      AND id <> $2::uuid
      AND status IN ('trialing', 'active', 'past_due')
  `,
    [clerkUserId, subscriptionId]
  );

  if (['trialing', 'active', 'past_due'].includes(internalStatus)) {
    await safeQuery(
      `
      INSERT INTO subscription_usage (
        subscription_id,
        user_id,
        period_start,
        period_end
      )
      VALUES (
        $1::uuid,
        $2::text,
        TO_TIMESTAMP($3),
        TO_TIMESTAMP($4)
      )
      ON CONFLICT (subscription_id)
      DO UPDATE SET
        user_id = EXCLUDED.user_id,
        period_start = EXCLUDED.period_start,
        period_end = EXCLUDED.period_end,
        updated_at = NOW()
    `,
      [subscriptionId, clerkUserId, periodStart, periodEnd]
    );
  }

  return { ok: true, subscriptionId, planCode: plan.code, status: internalStatus };
}

const normalizeJsonValue = (value, fallback = {}) => {
  if (value == null) return fallback;
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(String(value));
  } catch {
    return fallback;
  }
};

export async function createWorkflowDefinition({
  clerkUserId,
  name,
  description = '',
  graphJson = {},
}) {
  const userId = String(clerkUserId || '').trim();
  const workflowName = String(name || '').trim();
  if (!userId || !workflowName) return null;

  const createdWorkflow = await safeQuery(
    `
    INSERT INTO workflow_definitions (
      clerk_user_id,
      name,
      description,
      status
    )
    VALUES ($1, $2, $3, 'active')
    RETURNING id, clerk_user_id, name, description, status, current_version_id, created_at, updated_at
  `,
    [userId, workflowName.slice(0, 160), String(description || '').slice(0, 1200) || null]
  );
  const workflow = createdWorkflow?.rows?.[0];
  if (!workflow?.id) return null;

  const createdVersion = await safeQuery(
    `
    INSERT INTO workflow_versions (
      workflow_id,
      version_number,
      graph_json,
      is_published
    )
    VALUES ($1::uuid, 1, $2::jsonb, true)
    RETURNING id, workflow_id, version_number, graph_json, is_published, created_at
  `,
    [workflow.id, JSON.stringify(normalizeJsonValue(graphJson, {}))]
  );
  const version = createdVersion?.rows?.[0] || null;
  if (version?.id) {
    await safeQuery(
      `
      UPDATE workflow_definitions
      SET
        current_version_id = $2::uuid,
        updated_at = NOW()
      WHERE id = $1::uuid
    `,
      [workflow.id, version.id]
    );
  }

  return {
    workflow: {
      ...workflow,
      current_version_id: version?.id || workflow.current_version_id || null,
    },
    version,
  };
}

export async function listWorkflowDefinitions({ clerkUserId, limit = 40 }) {
  const userId = String(clerkUserId || '').trim();
  if (!userId) return [];
  const safeLimit = Math.max(1, Math.min(Number(limit) || 40, 120));
  const result = await safeQuery(
    `
    SELECT
      wd.id,
      wd.name,
      wd.description,
      wd.status,
      wd.current_version_id,
      wd.created_at,
      wd.updated_at,
      wv.version_number AS current_version_number,
      wv.created_at AS current_version_created_at
    FROM workflow_definitions wd
    LEFT JOIN workflow_versions wv ON wv.id = wd.current_version_id
    WHERE wd.clerk_user_id = $1
    ORDER BY wd.updated_at DESC, wd.created_at DESC
    LIMIT $2
  `,
    [userId, safeLimit]
  );
  return result?.rows || [];
}

export async function getWorkflowDefinitionById({ clerkUserId, workflowId }) {
  const userId = String(clerkUserId || '').trim();
  const id = String(workflowId || '').trim();
  if (!userId || !id) return null;
  const definitionResult = await safeQuery(
    `
    SELECT
      wd.id,
      wd.clerk_user_id,
      wd.name,
      wd.description,
      wd.status,
      wd.current_version_id,
      wd.created_at,
      wd.updated_at,
      wv.version_number AS current_version_number,
      wv.graph_json AS current_graph_json,
      wv.created_at AS current_version_created_at
    FROM workflow_definitions wd
    LEFT JOIN workflow_versions wv ON wv.id = wd.current_version_id
    WHERE wd.id = $1::uuid
      AND wd.clerk_user_id = $2
    LIMIT 1
  `,
    [id, userId]
  );
  const definition = definitionResult?.rows?.[0];
  if (!definition) return null;

  const versionsResult = await safeQuery(
    `
    SELECT
      id,
      workflow_id,
      version_number,
      graph_json,
      is_published,
      created_at
    FROM workflow_versions
    WHERE workflow_id = $1::uuid
    ORDER BY version_number DESC
    LIMIT 40
  `,
    [id]
  );

  return {
    ...definition,
    versions: versionsResult?.rows || [],
  };
}

export async function createWorkflowVersion({
  clerkUserId,
  workflowId,
  graphJson = {},
  publish = false,
}) {
  const userId = String(clerkUserId || '').trim();
  const id = String(workflowId || '').trim();
  if (!userId || !id) return null;

  const ownership = await safeQuery(
    `
    SELECT id
    FROM workflow_definitions
    WHERE id = $1::uuid
      AND clerk_user_id = $2
    LIMIT 1
  `,
    [id, userId]
  );
  if (!(ownership?.rowCount > 0)) return null;

  const maxVersionResult = await safeQuery(
    `
    SELECT COALESCE(MAX(version_number), 0) AS max_version
    FROM workflow_versions
    WHERE workflow_id = $1::uuid
  `,
    [id]
  );
  const nextVersion = Number(maxVersionResult?.rows?.[0]?.max_version || 0) + 1;
  const createdVersion = await safeQuery(
    `
    INSERT INTO workflow_versions (
      workflow_id,
      version_number,
      graph_json,
      is_published
    )
    VALUES ($1::uuid, $2, $3::jsonb, $4)
    RETURNING id, workflow_id, version_number, graph_json, is_published, created_at
  `,
    [id, nextVersion, JSON.stringify(normalizeJsonValue(graphJson, {})), Boolean(publish)]
  );
  const version = createdVersion?.rows?.[0];
  if (!version?.id) return null;

  if (publish) {
    await safeQuery(
      `
      UPDATE workflow_versions
      SET is_published = false
      WHERE workflow_id = $1::uuid
        AND id <> $2::uuid
    `,
      [id, version.id]
    );
    await safeQuery(
      `
      UPDATE workflow_definitions
      SET
        current_version_id = $2::uuid,
        updated_at = NOW()
      WHERE id = $1::uuid
    `,
      [id, version.id]
    );
  }

  return version;
}

export async function publishWorkflowVersion({
  clerkUserId,
  workflowId,
  versionId,
}) {
  const userId = String(clerkUserId || '').trim();
  const wfId = String(workflowId || '').trim();
  const vId = String(versionId || '').trim();
  if (!userId || !wfId || !vId) return false;

  const ownership = await safeQuery(
    `
    SELECT id
    FROM workflow_definitions
    WHERE id = $1::uuid
      AND clerk_user_id = $2
    LIMIT 1
  `,
    [wfId, userId]
  );
  if (!(ownership?.rowCount > 0)) return false;

  const targetVersion = await safeQuery(
    `
    SELECT id
    FROM workflow_versions
    WHERE id = $1::uuid
      AND workflow_id = $2::uuid
    LIMIT 1
  `,
    [vId, wfId]
  );
  if (!(targetVersion?.rowCount > 0)) return false;

  await safeQuery(
    `
    UPDATE workflow_versions
    SET is_published = CASE WHEN id = $2::uuid THEN true ELSE false END
    WHERE workflow_id = $1::uuid
  `,
    [wfId, vId]
  );
  await safeQuery(
    `
    UPDATE workflow_definitions
    SET
      current_version_id = $2::uuid,
      updated_at = NOW()
    WHERE id = $1::uuid
  `,
    [wfId, vId]
  );
  return true;
}

export async function createWorkflowRun({
  clerkUserId,
  workflowId,
  workflowVersionId,
  inputJson = {},
  status = 'queued',
}) {
  const userId = String(clerkUserId || '').trim();
  const wfId = String(workflowId || '').trim();
  const versionId = String(workflowVersionId || '').trim();
  if (!userId || !wfId || !versionId) return null;

  const result = await safeQuery(
    `
    INSERT INTO workflow_runs (
      workflow_id,
      workflow_version_id,
      clerk_user_id,
      status,
      input_json
    )
    VALUES ($1::uuid, $2::uuid, $3, $4, $5::jsonb)
    RETURNING
      id,
      workflow_id,
      workflow_version_id,
      clerk_user_id,
      status,
      input_json,
      output_json,
      error_summary,
      started_at,
      finished_at,
      created_at
  `,
    [wfId, versionId, userId, String(status || 'queued'), JSON.stringify(normalizeJsonValue(inputJson, {}))]
  );
  return result?.rows?.[0] || null;
}

export async function listWorkflowRuns({
  clerkUserId,
  workflowId,
  limit = 40,
}) {
  const userId = String(clerkUserId || '').trim();
  const wfId = String(workflowId || '').trim();
  if (!userId || !wfId) return [];
  const safeLimit = Math.max(1, Math.min(Number(limit) || 40, 200));
  const result = await safeQuery(
    `
    SELECT
      id,
      workflow_id,
      workflow_version_id,
      clerk_user_id,
      status,
      input_json,
      output_json,
      error_summary,
      started_at,
      finished_at,
      created_at
    FROM workflow_runs
    WHERE clerk_user_id = $1
      AND workflow_id = $2::uuid
    ORDER BY created_at DESC
    LIMIT $3
  `,
    [userId, wfId, safeLimit]
  );
  return result?.rows || [];
}

export async function getWorkflowRunById({
  clerkUserId,
  runId,
}) {
  const userId = String(clerkUserId || '').trim();
  const id = String(runId || '').trim();
  if (!userId || !id) return null;
  const runResult = await safeQuery(
    `
    SELECT
      wr.id,
      wr.workflow_id,
      wr.workflow_version_id,
      wr.clerk_user_id,
      wr.status,
      wr.input_json,
      wr.output_json,
      wr.error_summary,
      wr.started_at,
      wr.finished_at,
      wr.created_at,
      wd.name AS workflow_name,
      wv.version_number,
      wv.graph_json
    FROM workflow_runs wr
    JOIN workflow_definitions wd ON wd.id = wr.workflow_id
    JOIN workflow_versions wv ON wv.id = wr.workflow_version_id
    WHERE wr.id = $1::uuid
      AND wr.clerk_user_id = $2
    LIMIT 1
  `,
    [id, userId]
  );
  const run = runResult?.rows?.[0];
  if (!run) return null;

  const nodesResult = await safeQuery(
    `
    SELECT
      id,
      workflow_run_id,
      node_id,
      node_type,
      status,
      attempt,
      input_json,
      output_json,
      error_json,
      started_at,
      finished_at,
      duration_ms,
      created_at
    FROM workflow_node_runs
    WHERE workflow_run_id = $1::uuid
    ORDER BY created_at ASC
  `,
    [id]
  );

  return {
    ...run,
    node_runs: nodesResult?.rows || [],
  };
}

export async function updateWorkflowRunState({
  runId,
  status,
  outputJson,
  errorSummary,
  markStarted = false,
  markFinished = false,
}) {
  const id = String(runId || '').trim();
  if (!id) return false;
  const updates = [];
  const params = [id];
  let index = 2;
  if (status) {
    updates.push(`status = $${index}`);
    params.push(String(status));
    index += 1;
  }
  if (outputJson !== undefined) {
    updates.push(`output_json = $${index}::jsonb`);
    params.push(JSON.stringify(normalizeJsonValue(outputJson, {})));
    index += 1;
  }
  if (errorSummary !== undefined) {
    updates.push(`error_summary = $${index}`);
    params.push(errorSummary ? String(errorSummary).slice(0, 2000) : null);
    index += 1;
  }
  if (markStarted) {
    updates.push('started_at = COALESCE(started_at, NOW())');
  }
  if (markFinished) {
    updates.push('finished_at = NOW()');
  }
  if (updates.length === 0) return true;
  const result = await safeQuery(
    `
    UPDATE workflow_runs
    SET ${updates.join(', ')}
    WHERE id = $1::uuid
  `,
    params
  );
  return Boolean(result);
}

export async function createWorkflowNodeRun({
  workflowRunId,
  nodeId,
  nodeType,
  status = 'running',
  attempt = 1,
  inputJson = {},
}) {
  const runId = String(workflowRunId || '').trim();
  const normalizedNodeId = String(nodeId || '').trim();
  const normalizedNodeType = String(nodeType || '').trim();
  if (!runId || !normalizedNodeId || !normalizedNodeType) return null;
  const result = await safeQuery(
    `
    INSERT INTO workflow_node_runs (
      workflow_run_id,
      node_id,
      node_type,
      status,
      attempt,
      input_json,
      started_at
    )
    VALUES ($1::uuid, $2, $3, $4, $5, $6::jsonb, NOW())
    RETURNING
      id,
      workflow_run_id,
      node_id,
      node_type,
      status,
      attempt,
      input_json,
      output_json,
      error_json,
      started_at,
      finished_at,
      duration_ms,
      created_at
  `,
    [
      runId,
      normalizedNodeId,
      normalizedNodeType,
      String(status || 'running'),
      Math.max(1, Number(attempt || 1)),
      JSON.stringify(normalizeJsonValue(inputJson, {})),
    ]
  );
  return result?.rows?.[0] || null;
}

export async function updateWorkflowNodeRun({
  nodeRunId,
  status,
  outputJson,
  errorJson,
  markFinished = false,
}) {
  const id = String(nodeRunId || '').trim();
  if (!id) return false;
  const updates = [];
  const params = [id];
  let index = 2;

  if (status) {
    updates.push(`status = $${index}`);
    params.push(String(status));
    index += 1;
  }
  if (outputJson !== undefined) {
    updates.push(`output_json = $${index}::jsonb`);
    params.push(JSON.stringify(normalizeJsonValue(outputJson, {})));
    index += 1;
  }
  if (errorJson !== undefined) {
    updates.push(`error_json = $${index}::jsonb`);
    params.push(JSON.stringify(normalizeJsonValue(errorJson, {})));
    index += 1;
  }
  if (markFinished) {
    updates.push('finished_at = NOW()');
    updates.push('duration_ms = GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (NOW() - COALESCE(started_at, NOW()))) * 1000))::integer');
  }
  if (updates.length === 0) return true;
  const result = await safeQuery(
    `
    UPDATE workflow_node_runs
    SET ${updates.join(', ')}
    WHERE id = $1::uuid
  `,
    params
  );
  return Boolean(result);
}
