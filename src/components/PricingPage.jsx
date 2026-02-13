import React from 'react';
import { useNavigate } from 'react-router-dom';
import { SignedIn, SignedOut } from '@clerk/clerk-react';

const tiers = [
    {
        code: 'starter',
        name: 'Starter',
        price: '$39/mo',
        features: ['80 videos / month', '4k output', 'Batch generation + stitching'],
    },
    {
        code: 'pro',
        name: 'Pro',
        price: '$149/mo',
        features: ['400 videos / month', '4k output + faster queue', 'Team-ready workflow'],
    },
    {
        code: 'business',
        name: 'Business',
        price: '$399/mo',
        features: ['1,400 videos / month', 'Priority support', 'Advanced usage and management'],
    },
];

function PricingPage() {
    const navigate = useNavigate();
    return (
        <div className="min-h-screen bg-brand-dark text-white px-6 py-10">
            <div className="max-w-6xl mx-auto">
                <div className="flex items-center justify-between mb-8">
                    <div>
                        <h1 className="text-4xl font-semibold">Pricing</h1>
                        <p className="text-gray-400 mt-2">Free trial includes one 8-second video. Subscription required for additional generations.</p>
                    </div>
                    <div className="flex items-center gap-2">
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
                                Subscribe
                            </button>
                        </SignedIn>
                    </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                    {tiers.map((tier) => (
                        <div key={tier.code} className="rounded-2xl border border-white/10 bg-white/[0.03] p-6">
                            <p className="text-xs uppercase tracking-wider text-gray-400">{tier.code}</p>
                            <h2 className="text-2xl font-semibold mt-1">{tier.name}</h2>
                            <p className="text-3xl font-bold mt-4">{tier.price}</p>
                            <ul className="mt-5 space-y-2 text-sm text-gray-300">
                                {tier.features.map((feature) => (
                                    <li key={`${tier.code}-${feature}`}>• {feature}</li>
                                ))}
                            </ul>
                            <SignedIn>
                                <button onClick={() => navigate('/billing')} className="mt-6 w-full rounded-full bg-indigo-500 py-2 text-sm font-semibold text-white hover:bg-indigo-400">
                                    Choose {tier.name}
                                </button>
                            </SignedIn>
                            <SignedOut>
                                <button onClick={() => navigate('/sign-in')} className="mt-6 w-full rounded-full bg-indigo-500 py-2 text-sm font-semibold text-white hover:bg-indigo-400">
                                    Sign In to Subscribe
                                </button>
                            </SignedOut>
                        </div>
                    ))}
                </div>
            </div>
        </div>
    );
}

export default PricingPage;
