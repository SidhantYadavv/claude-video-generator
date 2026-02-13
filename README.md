# VEO App (Vertex + Stripe)

This app includes:
- Vertex-powered generation flow (Gemini planning + Veo video generation)
- Subscription enforcement and usage tracking in Postgres
- Stripe subscription checkout + customer portal + webhook sync

## Pricing plans in DB

The backend seeds these plans in `plans`:
- `free_trial` (default: one generation limit)
- `starter`
- `pro`
- `business`
- `uwaterloo_free` (special internal plan)

`subscription_usage` stores usage counters per active subscription period.

## Required environment variables

Set these on backend (`server/index.js`) runtime:

```bash
GCP_PROJECT_ID=uwaterlooveo3
GCP_LOCATION=us-central1
VERTEX_VEO_MODEL_ID=veo-3.1-fast-generate-001
VERTEX_GEMINI_MODEL_ID=vertexai/gemini-2.0-flash
VERTEX_GEMINI_INTENT_MODEL_ID=vertexai/gemini-2.0-flash
VERTEX_GEMINI_ANALYSIS_MODEL_ID=vertexai/gemini-2.0-flash

DATABASE_URL=postgresql://...
CLIENT_ORIGIN=https://your-frontend-domain

STRIPE_SECRET_KEY=sk_live_or_test_...
STRIPE_WEBHOOK_SECRET=whsec_...
STRIPE_PRICE_STARTER=price_...
STRIPE_PRICE_PRO=price_...
STRIPE_PRICE_BUSINESS=price_...
STRIPE_SUCCESS_URL=https://your-frontend-domain/billing?status=success
STRIPE_CANCEL_URL=https://your-frontend-domain/billing?status=cancel
```

Optional plan tuning:

```bash
TRIAL_VIDEO_GENERATIONS_LIMIT=1
STARTER_VIDEO_GENERATIONS_LIMIT=80
PRO_VIDEO_GENERATIONS_LIMIT=400
BUSINESS_VIDEO_GENERATIONS_LIMIT=1400
STARTER_PRICE_CENTS=3900
PRO_PRICE_CENTS=14900
BUSINESS_PRICE_CENTS=39900
```

## Stripe setup (Dashboard)

1. Create products and recurring monthly prices:
   - Starter
   - Pro
   - Business
2. Copy each Price ID (`price_...`) into:
   - `STRIPE_PRICE_STARTER`
   - `STRIPE_PRICE_PRO`
   - `STRIPE_PRICE_BUSINESS`
3. Create webhook endpoint:
   - URL: `https://YOUR_BACKEND_DOMAIN/api/stripe/webhook`
   - Events:
     - `checkout.session.completed`
     - `customer.subscription.created`
     - `customer.subscription.updated`
     - `customer.subscription.deleted`
4. Copy webhook signing secret to `STRIPE_WEBHOOK_SECRET`.
5. Set `STRIPE_SECRET_KEY` for the same account/mode (test vs live).
6. Deploy backend.

## Billing UI

Protected route:
- `/billing`

Features:
- List plans from `/api/plans`
- Start checkout via `/api/billing/checkout-session`
- Open Stripe portal via `/api/billing/portal-session`
- Show current usage badge + plan status

## Local development

```bash
npm install
npm run dev        # frontend
npm run dev:server # backend
```

If stitching locally, install ffmpeg:

```bash
brew install ffmpeg
```
