import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { SignedIn, SignedOut } from '@clerk/clerk-react';

const BILLING_MODES = {
    monthly: 'monthly',
    yearly: 'yearly',
};

const tiers = [
    {
        code: 'free_trial',
        name: 'Free',
        subtitle: 'For individuals exploring the product.',
        monthlyPrice: 0,
        monthlyCredits: 0,
        usageLine: 'One-time 8-second generation',
        featureGroups: [
            {
                heading: 'Includes',
                items: ['Prompt refinement', 'Basic scene direction', 'Standard render queue'],
            },
            {
                heading: 'Limits',
                items: ['1 trial generation', 'No 4K export', 'No batch stitching'],
            },
        ],
        ctaSignedIn: 'Start Free Trial',
    },
    {
        code: 'starter',
        name: 'Starter',
        subtitle: 'For creators and small teams shipping weekly.',
        monthlyPrice: 39,
        monthlyCredits: 80,
        usageLine: '80 video credits / month',
        featureGroups: [
            {
                heading: 'Everything in Free, plus',
                items: ['4K output', 'Batch generation + stitching', 'Template library'],
            },
            {
                heading: 'Workspace',
                items: ['Single workspace', 'Usage analytics', 'Priority over trial queue'],
            },
        ],
        ctaSignedIn: 'Subscribe to Starter',
    },
    {
        code: 'pro',
        name: 'Pro',
        subtitle: 'For teams running repeat campaigns and ad testing.',
        monthlyPrice: 149,
        monthlyCredits: 400,
        usageLine: '400 video credits / month',
        featureGroups: [
            {
                heading: 'Everything in Starter, plus',
                items: ['Faster rendering queue', 'Advanced multi-shot workflows', 'Role-ready collaboration'],
            },
            {
                heading: 'Team scale',
                items: ['Higher monthly capacity', 'Creative iteration support', 'Expanded project history'],
            },
        ],
        ctaSignedIn: 'Subscribe to Pro',
    },
    {
        code: 'business',
        name: 'Business',
        subtitle: 'For agencies and high-volume production operations.',
        monthlyPrice: 399,
        monthlyCredits: 1400,
        usageLine: '1,400 video credits / month',
        featureGroups: [
            {
                heading: 'Everything in Pro, plus',
                items: ['Highest throughput limits', 'Priority support', 'Account-level usage controls'],
            },
            {
                heading: 'Operations',
                items: ['Enterprise workflows', 'Centralized billing visibility', 'Large campaign readiness'],
            },
        ],
        ctaSignedIn: 'Subscribe to Business',
    },
];

const formatMoney = (value) => {
    if (!value) return '$0';
    return `$${Number(value).toFixed(0)}`;
};

function PricingPage() {
    const navigate = useNavigate();
    const [billingMode, setBillingMode] = useState(BILLING_MODES.monthly);
    const yearlyDiscount = 0.2;
    const isYearly = billingMode === BILLING_MODES.yearly;

    const displayTiers = useMemo(
        () =>
            tiers.map((tier) => {
                const monthly = Number(tier.monthlyPrice || 0);
                const yearlyMonthly = monthly * (1 - yearlyDiscount);
                const yearlyTotal = yearlyMonthly * 12;
                return {
                    ...tier,
                    displayMonthly: isYearly ? yearlyMonthly : monthly,
                    monthly,
                    yearlyTotal,
                };
            }),
        [isYearly]
    );

    return (
        <div className="min-h-screen bg-brand-dark text-white px-6 py-10 md:py-12">
            <div className="max-w-7xl mx-auto">
                <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between mb-8">
                    <div>
                        <p className="text-xs uppercase tracking-[0.2em] text-cyan-300/80">Pricing</p>
                        <h1 className="text-4xl md:text-5xl font-semibold mt-2">Choose the best plan</h1>
                        <p className="text-gray-300 mt-3 max-w-2xl">
                            Start with one free 8-second generation. Upgrade when you need recurring credits, higher throughput, and 4K output.
                        </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                        <div className="rounded-full border border-white/15 bg-white/[0.04] p-1 flex items-center">
                            <button
                                onClick={() => setBillingMode(BILLING_MODES.monthly)}
                                className={`px-4 py-1.5 rounded-full text-sm transition ${billingMode === BILLING_MODES.monthly ? 'bg-white text-black font-semibold' : 'text-slate-300'}`}
                            >
                                Monthly
                            </button>
                            <button
                                onClick={() => setBillingMode(BILLING_MODES.yearly)}
                                className={`px-4 py-1.5 rounded-full text-sm transition ${billingMode === BILLING_MODES.yearly ? 'bg-white text-black font-semibold' : 'text-slate-300'}`}
                            >
                                Yearly -20%
                            </button>
                        </div>
                        <button onClick={() => navigate('/')} className="px-4 py-2 rounded-full border border-white/20 text-sm text-gray-300 hover:bg-white/10">
                            Home
                        </button>
                        <SignedOut>
                            <button onClick={() => navigate('/sign-in')} className="px-4 py-2 rounded-full bg-white text-black text-sm font-semibold hover:bg-gray-200">
                                Sign In
                            </button>
                        </SignedOut>
                        <SignedIn>
                            <button onClick={() => navigate('/billing')} className="px-4 py-2 rounded-full bg-white text-black text-sm font-semibold hover:bg-gray-200">
                                Manage Billing
                            </button>
                        </SignedIn>
                    </div>
                </div>

                {isYearly && (
                    <div className="mb-5 rounded-xl border border-cyan-300/20 bg-cyan-500/10 px-4 py-3 text-sm text-cyan-100">
                        Yearly view shows discounted pricing estimate. Subscription checkout currently runs on monthly Stripe prices.
                    </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-5">
                    {displayTiers.map((tier) => (
                        <article key={tier.code} className={`rounded-2xl border p-6 h-full flex flex-col ${tier.code === 'pro' ? 'border-cyan-300/35 bg-cyan-500/[0.06]' : 'border-white/10 bg-white/[0.03]'}`}>
                            <p className="text-xs uppercase tracking-wider text-gray-400">{tier.code}</p>
                            <h2 className="text-2xl font-semibold mt-1">{tier.name}</h2>
                            <p className="text-gray-300 text-sm mt-2 min-h-[48px]">{tier.subtitle}</p>
                            <div className="mt-5">
                                <p className="text-4xl font-bold">{formatMoney(tier.displayMonthly)}<span className="text-lg font-medium text-gray-300"> /mo</span></p>
                                {tier.monthly > 0 && isYearly && (
                                    <p className="text-xs text-gray-400 mt-1">billed annually as {formatMoney(tier.yearlyTotal)}</p>
                                )}
                                {tier.monthly > 0 && !isYearly && (
                                    <p className="text-xs text-gray-400 mt-1">billed monthly</p>
                                )}
                                <p className="text-sm text-gray-200 mt-3">{tier.usageLine}</p>
                            </div>

                            <SignedIn>
                                <button onClick={() => navigate('/billing')} className="mt-5 w-full rounded-full bg-indigo-500 py-2.5 text-sm font-semibold text-white hover:bg-indigo-400">
                                    {tier.ctaSignedIn}
                                </button>
                            </SignedIn>
                            <SignedIn>
                                {tier.code === 'free_trial' && (
                                    <p className="text-[11px] text-gray-400 mt-2">Included by default for new accounts.</p>
                                )}
                            </SignedIn>
                            <SignedOut>
                                <button onClick={() => navigate('/sign-up')} className="mt-5 w-full rounded-full bg-indigo-500 py-2.5 text-sm font-semibold text-white hover:bg-indigo-400">
                                    {tier.code === 'free_trial' ? 'Sign Up' : 'Sign In to Subscribe'}
                                </button>
                            </SignedOut>

                            <div className="mt-6 space-y-4 text-sm text-gray-200">
                                {tier.featureGroups.map((group) => (
                                    <div key={`${tier.code}-${group.heading}`}>
                                        <p className="font-semibold mb-2">{group.heading}</p>
                                        <ul className="space-y-1.5 text-gray-300">
                                            {group.items.map((item) => (
                                                <li key={`${tier.code}-${group.heading}-${item}`}>• {item}</li>
                                            ))}
                                        </ul>
                                    </div>
                                ))}
                            </div>
                        </article>
                    ))}
                </div>
            </div>
        </div>
    );
}

export default PricingPage;
