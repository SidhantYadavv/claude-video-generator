import React from 'react';
import { Link, useLocation } from 'react-router-dom';

function TermsPage() {
    const location = useLocation();
    const fromLandingPage = location.state?.fromLandingPage;

    return (
        <div className="min-h-screen bg-brand-dark text-white px-6 py-10">
            <div className="max-w-4xl mx-auto">
                <div className="flex items-center justify-between mb-8">
                    <h1 className="text-3xl font-semibold">Terms of Service</h1>
                    <Link
                        to={fromLandingPage ? "/" : "/billing"}
                        className="px-4 py-2 rounded-full border border-white/20 text-sm text-gray-300 hover:bg-white/10"
                    >
                        {fromLandingPage ? "Back" : "Back to Billing"}
                    </Link>
                </div>
                <div className="space-y-6 text-sm text-gray-200 leading-7">
                    <section>
                        <h2 className="text-lg font-semibold mb-2">1. Service Use</h2>
                        <p>You may use this platform to generate video content in accordance with applicable law and platform policies. You are responsible for all prompts, uploads, and generated outputs under your account.</p>
                    </section>
                    <section>
                        <h2 className="text-lg font-semibold mb-2">2. Billing and Subscriptions</h2>
                        <p>Paid features are provided via recurring subscription. Trial access includes one 8-second generation. Additional usage requires an active paid plan. Subscription renewals and cancellations are managed through Stripe billing portal.</p>
                    </section>
                    <section>
                        <h2 className="text-lg font-semibold mb-2">3. Content and Safety</h2>
                        <p>You must not generate unlawful, deceptive, or abusive content. We may suspend access for policy violations or abuse.</p>
                    </section>
                    <section>
                        <h2 className="text-lg font-semibold mb-2">4. Availability and Changes</h2>
                        <p>Model availability, output quality, and features may change. We may update plan limits and pricing with advance notice.</p>
                    </section>
                    <section>
                        <h2 className="text-lg font-semibold mb-2">5. Contact</h2>
                        <p>For billing or legal inquiries, contact your support channel configured for this deployment.</p>
                    </section>
                </div>
            </div>
        </div>
    );
}

export default TermsPage;
