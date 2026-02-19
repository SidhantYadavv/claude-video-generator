import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '@clerk/clerk-react';
import { createCheckoutSession, createPortalSession, fetchPlans, fetchSubscriptionStatus } from '../services/api';

const tierOrder = {
  free_trial: 0,
  starter: 1,
  pro: 2,
  business: 3,
};

const planDisplay = {
  free_trial: { name: 'Free Trial', tagline: 'One free 8-second video.' },
  starter: { name: 'Starter', tagline: 'For creators publishing weekly.' },
  pro: { name: 'Pro', tagline: 'For teams shipping campaign volume.' },
  business: { name: 'Business', tagline: 'For agencies and high-throughput teams.' },
};

const normalizePlanCode = (value) => String(value || '').trim().toLowerCase();

const statusTone = {
  active: 'text-emerald-200 bg-emerald-500/15 border-emerald-300/40',
  trialing: 'text-sky-200 bg-sky-500/15 border-sky-300/40',
  past_due: 'text-amber-200 bg-amber-500/15 border-amber-300/40',
  canceled: 'text-red-200 bg-red-500/15 border-red-300/40',
  expired: 'text-red-200 bg-red-500/15 border-red-300/40',
};

const formatPrice = (priceCents = 0, interval = 'month') => {
  if (!priceCents) return 'Free';
  const suffix = interval === 'year' ? '/yr' : '/mo';
  return `$${(Number(priceCents) / 100).toFixed(0)}${suffix}`;
};

const formatAmount = (priceCents = 0) => {
  if (!priceCents) return 'Free';
  return `$${(Number(priceCents) / 100).toFixed(2)}`;
};

const formatDate = (value) => {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '-';
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
};

const formatPlanName = (code) => {
  const normalized = normalizePlanCode(code);
  return planDisplay[normalized]?.name || normalized.replace(/_/g, ' ') || 'Unknown';
};

function BillingPage() {
  const navigate = useNavigate();
  const { getToken } = useAuth();
  const [searchParams] = useSearchParams();
  const [plans, setPlans] = useState([]);
  const [status, setStatus] = useState(null);
  const [busyPlan, setBusyPlan] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(true);

  const loadBillingData = useCallback(async () => {
    setLoading(true);
    try {
      const [plansData, subscriptionData] = await Promise.all([
        fetchPlans({ getToken }),
        fetchSubscriptionStatus({ getToken }),
      ]);
      setPlans(Array.isArray(plansData?.plans) ? plansData.plans : []);
      setStatus(subscriptionData || null);
    } catch (error) {
      setMessage(error?.message || 'Failed to load billing data.');
    } finally {
      setLoading(false);
    }
  }, [getToken]);

  useEffect(() => {
    loadBillingData();
  }, [loadBillingData]);

  useEffect(() => {
    const billingStatus = searchParams.get('status');
    if (billingStatus === 'success') {
      setMessage('Subscription updated successfully.');
      loadBillingData();
    } else if (billingStatus === 'cancel') {
      setMessage('Checkout cancelled.');
    }
  }, [searchParams, loadBillingData]);

  const handleSubscribe = async (planCode) => {
    try {
      setBusyPlan(planCode);
      const result = await createCheckoutSession({
        planCode,
        successUrl: `${window.location.origin}/billing?status=success`,
        cancelUrl: `${window.location.origin}/billing?status=cancel`,
        getToken,
      });
      if (result?.checkoutUrl) {
        window.location.href = result.checkoutUrl;
      }
    } catch (error) {
      setMessage(error?.message || 'Failed to start checkout.');
    } finally {
      setBusyPlan('');
    }
  };

  const handleManageBilling = async () => {
    try {
      setBusyPlan('portal');
      const result = await createPortalSession({
        returnUrl: `${window.location.origin}/billing`,
        getToken,
      });
      if (result?.portalUrl) {
        window.location.href = result.portalUrl;
      }
    } catch (error) {
      setMessage(error?.message || 'Failed to open billing portal.');
    } finally {
      setBusyPlan('');
    }
  };

  const rawPlanCode = normalizePlanCode(status?.planCode || 'free_trial');
  const currentPlanCode = rawPlanCode === 'uwaterloo_free' ? 'free_trial' : rawPlanCode;
  const currentTier = Number(tierOrder[currentPlanCode] ?? 0);
  const normalizedPlans = useMemo(
    () =>
      plans.map((plan) => ({
        ...plan,
        code: normalizePlanCode(plan.code),
      })),
    [plans]
  );
  const paidPlans = useMemo(
    () =>
      normalizedPlans
        .filter((plan) => plan.code !== 'free_trial' && Number(plan.priceCents || 0) > 0)
        .sort((a, b) => {
          const tierDelta = Number(tierOrder[a.code] ?? 99) - Number(tierOrder[b.code] ?? 99);
          if (tierDelta !== 0) return tierDelta;
          return Number(a.priceCents || 0) - Number(b.priceCents || 0);
        }),
    [normalizedPlans]
  );
  const currentPlan =
    normalizedPlans.find((plan) => plan.code === currentPlanCode) ||
    paidPlans.find((plan) => plan.code === currentPlanCode) ||
    null;
  const upgradePlans = paidPlans.filter((plan) => Number(tierOrder[plan.code] ?? 1) > currentTier);
  const isHighestTier = currentTier >= Math.max(...Object.values(tierOrder));
  const usageUsed = Number(status?.usage?.used || 0);
  const usageLimit = status?.usage?.limit == null ? null : Number(status?.usage?.limit || 0);
  const usageUnit = status?.usageUnit || 'credits';
  const usagePercent = usageLimit && usageLimit > 0 ? Math.min(100, Math.round((usageUsed / usageLimit) * 100)) : 0;
  const currentPlanAmount = currentPlan?.priceCents || 0;
  const currentPlanInterval = currentPlan?.billingInterval || 'month';
  const currentPlanLabel = formatPlanName(currentPlanCode);
  const currentPlanTagline = planDisplay[currentPlanCode]?.tagline || 'Subscription details';
  const statusLabel = String(status?.status || 'active').replace(/_/g, ' ');
  const statusToneClasses = statusTone[String(status?.status || 'active')] || 'text-gray-200 bg-white/10 border-white/20';

  return (
    <div className="relative min-h-screen bg-brand-dark text-white overflow-hidden">
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute -top-28 left-1/3 h-72 w-72 rounded-full bg-cyan-500/10 blur-3xl" />
        <div className="absolute top-24 -left-16 h-64 w-64 rounded-full bg-indigo-500/15 blur-3xl" />
        <div className="absolute -bottom-20 right-12 h-80 w-80 rounded-full bg-emerald-500/10 blur-3xl" />
      </div>

      <div className="relative z-10 mx-auto max-w-7xl px-5 pb-12 pt-8 md:px-8">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div>
            <p className="text-xs uppercase tracking-[0.24em] text-cyan-300/80">Billing Center</p>
            <h1 className="mt-2 text-4xl font-semibold tracking-tight">Billing and usage</h1>
            <p className="mt-2 text-sm text-slate-300">
              One free 8-second trial render, then upgrade to recurring credits and 4K output tiers.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => navigate('/create')}
              className="rounded-full border border-white/20 px-5 py-2.5 text-sm font-semibold text-slate-100 transition hover:bg-white/10"
            >
              Back to Studio
            </button>
            <button
              onClick={handleManageBilling}
              disabled={busyPlan === 'portal' || !status?.hasStripeCustomer}
              className="rounded-full bg-white px-5 py-2.5 text-sm font-semibold text-black transition hover:bg-slate-200 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busyPlan === 'portal' ? 'Opening...' : 'Manage Billing'}
            </button>
          </div>
        </div>

        <section className="mt-5 grid grid-cols-1 gap-3 md:grid-cols-3">
          <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
            <p className="text-[11px] uppercase tracking-[0.18em] text-slate-400">Plan</p>
            <p className="mt-2 text-xl font-semibold">{currentPlanLabel}</p>
            <p className="mt-1 text-xs text-slate-400">{currentPlanTagline}</p>
          </div>
          <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
            <p className="text-[11px] uppercase tracking-[0.18em] text-slate-400">This period</p>
            <p className="mt-2 text-xl font-semibold">
              {usageUsed}/{usageLimit == null ? 'Unlimited' : usageLimit} {usageUnit}
            </p>
            <p className="mt-1 text-xs text-slate-400">Updated in near real-time after successful renders.</p>
          </div>
          <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
            <p className="text-[11px] uppercase tracking-[0.18em] text-slate-400">Next renewal</p>
            <p className="mt-2 text-xl font-semibold">{formatDate(status?.periodEnd)}</p>
            <p className="mt-1 text-xs text-slate-400">
              {currentPlanAmount ? `${formatAmount(currentPlanAmount)} / ${currentPlanInterval}` : 'No recurring charge yet'}
            </p>
          </div>
        </section>

        <section className="mt-8 rounded-3xl border border-white/10 bg-gradient-to-br from-slate-900/95 via-slate-900/90 to-[#10203a] p-5 shadow-2xl md:p-7">
          {loading ? (
            <div className="space-y-4 animate-pulse">
              <div className="h-6 w-48 rounded bg-white/10" />
              <div className="h-10 w-64 rounded bg-white/10" />
              <div className="h-3 w-full rounded bg-white/10" />
              <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
                {Array.from({ length: 4 }).map((_, index) => (
                  <div key={`skeleton-${index}`} className="h-20 rounded-xl bg-white/10" />
                ))}
              </div>
            </div>
          ) : (
            <>
              <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
                <div>
                  <p className="text-xs uppercase tracking-[0.2em] text-cyan-200/80">Current plan</p>
                  <h2 className="mt-1 text-3xl font-semibold">{currentPlanLabel}</h2>
                  <p className="mt-1 text-sm text-slate-300">{currentPlanTagline}</p>
                </div>
                <div className="flex items-center gap-3">
                  <span className={`rounded-full border px-3 py-1 text-xs font-semibold uppercase tracking-wide ${statusToneClasses}`}>
                    {statusLabel}
                  </span>
                  <span className="rounded-full border border-cyan-400/30 bg-cyan-500/10 px-3 py-1 text-xs font-semibold text-cyan-100">
                    {status?.hasStripeCustomer ? 'Billing profile ready' : 'No billing profile'}
                  </span>
                </div>
              </div>

              <div className="mt-6 rounded-2xl border border-white/10 bg-black/25 p-4">
                <div className="flex items-center justify-between text-sm">
                  <span className="text-slate-300">Usage this period</span>
                  <span className="font-semibold text-white">
                    {usageUsed}/{usageLimit == null ? 'unlimited' : usageLimit} {usageUnit}
                  </span>
                </div>
                <div className="mt-3 h-2 rounded-full bg-white/10">
                  <div
                    className="h-2 rounded-full bg-gradient-to-r from-cyan-400 to-indigo-400 transition-all"
                    style={{ width: `${usageLimit == null ? 8 : Math.max(6, usagePercent)}%` }}
                  />
                </div>
              </div>

              <div className="mt-5 grid grid-cols-1 gap-3 md:grid-cols-4">
                <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-4">
                  <p className="text-xs uppercase tracking-widest text-slate-400">Renewal</p>
                  <p className="mt-2 text-lg font-semibold">{formatDate(status?.periodEnd)}</p>
                </div>
                <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-4">
                  <p className="text-xs uppercase tracking-widest text-slate-400">Period Start</p>
                  <p className="mt-2 text-lg font-semibold">{formatDate(status?.periodStart)}</p>
                </div>
                <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-4">
                  <p className="text-xs uppercase tracking-widest text-slate-400">Monthly Amount</p>
                  <p className="mt-2 text-lg font-semibold">
                    {currentPlanAmount ? `${formatAmount(currentPlanAmount)} / ${currentPlanInterval}` : 'Free'}
                  </p>
                </div>
                <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-4">
                  <p className="text-xs uppercase tracking-widest text-slate-400">Generation Limit</p>
                  <p className="mt-2 text-lg font-semibold">
                    {currentPlan?.monthlyCreditsLimit == null ? 'Unlimited' : `${currentPlan.monthlyCreditsLimit} credits / month`}
                  </p>
                </div>
              </div>
            </>
          )}
        </section>

        {message && (
          <div className="mt-5 rounded-2xl border border-indigo-300/30 bg-indigo-500/10 px-4 py-3 text-sm text-indigo-100">
            {message}
          </div>
        )}

        <section className="mt-8">
          <div className="flex items-end justify-between gap-4">
            <div>
              <p className="text-xs uppercase tracking-[0.2em] text-cyan-300/80">Upgrade options</p>
              <h3 className="mt-1 text-2xl font-semibold">Choose your next tier</h3>
            </div>
            <p className="text-xs text-slate-400">Only higher plans are shown.</p>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-3">
            {upgradePlans.length === 0 && (
              isHighestTier ? (
                <div className="lg:col-span-3 rounded-2xl border border-emerald-300/30 bg-emerald-500/10 px-5 py-4 text-sm text-emerald-100">
                  You are already on the highest available tier.
                </div>
              ) : (
                <div className="lg:col-span-3 rounded-2xl border border-amber-300/30 bg-amber-500/10 px-5 py-4 text-sm text-amber-100">
                  Upgrade plans are temporarily unavailable. Refresh this page, then try again.
                </div>
              )
            )}

            {upgradePlans.map((plan, index) => (
              <article key={plan.code} className="rounded-2xl border border-white/10 bg-white/[0.03] p-5 shadow-xl">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-xs uppercase tracking-widest text-slate-400">{plan.code}</p>
                  {index === 0 && (
                    <span className="rounded-full border border-cyan-300/40 bg-cyan-500/10 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide text-cyan-100">
                      Recommended
                    </span>
                  )}
                </div>
                <h4 className="mt-2 text-3xl font-semibold">{plan.name}</h4>
                <p className="mt-3 text-4xl font-bold">{formatPrice(plan.priceCents, plan.billingInterval)}</p>
                <ul className="mt-5 space-y-2 text-sm text-slate-300">
                  <li>• {plan.monthlyCreditsLimit || 0} credits per month</li>
                  <li>• {plan.videoGenerationsLimit || 0} baseline 8s renders / month</li>
                  <li>• 4K output {plan.allow4k ? 'included' : 'not included'}</li>
                  <li>• Batch generation and stitching</li>
                  <li>• Priority rendering queue</li>
                </ul>
                <button
                  onClick={() => handleSubscribe(plan.code)}
                  disabled={busyPlan === plan.code || !plan.isStripeConfigured}
                  className="mt-6 w-full rounded-xl bg-gradient-to-r from-indigo-500 to-cyan-500 py-2.5 text-sm font-semibold text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {plan.isStripeConfigured
                    ? busyPlan === plan.code
                      ? 'Redirecting...'
                      : `Upgrade to ${plan.name}`
                    : 'Not configured'}
                </button>
              </article>
            ))}
          </div>
        </section>

        <div className="mt-10 text-center text-sm text-slate-400">
          <Link to="/terms" className="transition hover:text-white">Terms</Link>
          <span className="mx-2">•</span>
          <Link to="/privacy" className="transition hover:text-white">Privacy</Link>
        </div>
      </div>
    </div>
  );
}

export default BillingPage;
