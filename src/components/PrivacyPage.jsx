import React from 'react';
import { Link, useLocation } from 'react-router-dom';

function PrivacyPage() {
    const location = useLocation();
    const fromLandingPage = location.state?.fromLandingPage;

    return (
        <div className="min-h-screen bg-brand-dark text-white px-6 py-10">
            <div className="max-w-4xl mx-auto">
                <div className="flex items-center justify-between mb-8">
                    <h1 className="text-3xl font-semibold">Privacy Policy</h1>
                    <Link
                        to={fromLandingPage ? "/" : "/billing"}
                        className="px-4 py-2 rounded-full border border-white/20 text-sm text-gray-300 hover:bg-white/10"
                    >
                        {fromLandingPage ? "Back" : "Back to Billing"}
                    </Link>
                </div>
                <div className="space-y-6 text-sm text-gray-200 leading-7">
                    <section>
                        <h2 className="text-lg font-semibold mb-2">1. Data Collected</h2>
                        <p>We collect account identifiers, billing metadata, prompts, generation request logs, and usage counters required to operate subscriptions and enforce limits.</p>
                    </section>
                    <section>
                        <h2 className="text-lg font-semibold mb-2">2. How Data Is Used</h2>
                        <p>Data is used for authentication, billing operations, content generation workflows, abuse prevention, and service analytics.</p>
                    </section>
                    <section>
                        <h2 className="text-lg font-semibold mb-2">3. Third-Party Processors</h2>
                        <p>Payments are processed by Stripe. Authentication is handled by Clerk. Generation and storage rely on Google Cloud services.</p>
                    </section>
                    <section>
                        <h2 className="text-lg font-semibold mb-2">4. Retention and Deletion</h2>
                        <p>Generated metadata and usage records are retained for billing and operational reasons. You can request account-level data deletion through support.</p>
                    </section>
                    <section>
                        <h2 className="text-lg font-semibold mb-2">5. Security</h2>
                        <p>We use access controls, least-privilege service roles, and secure transport. No method of transmission or storage is guaranteed 100% secure.</p>
                    </section>
                </div>
            </div>
        </div>
    );
}

export default PrivacyPage;
