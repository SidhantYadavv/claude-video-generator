import React from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { SignIn, SignUp, SignedIn, SignedOut } from '@clerk/clerk-react';
import LandingPage from './components/LandingPage';
import Studio from './components/Studio';
import SharedChatPage from './components/SharedChatPage';
import BillingPage from './components/BillingPage';
import PricingPage from './components/PricingPage';
import TermsPage from './components/TermsPage';
import PrivacyPage from './components/PrivacyPage';
import WorkflowBuilderPage from './components/WorkflowBuilderPage';

function App() {
  return (
    <Routes>
      <Route
        path="/"
        element={<LandingPage />}
      />

      {/* Protected Studio Route */}
      <Route
        path="/create"
        element={
          <>
            <SignedIn>
              <Studio />
            </SignedIn>
            <SignedOut>
              <Navigate to="/sign-in" replace />
            </SignedOut>
          </>
        }
      />
      <Route
        path="/create/pro"
        element={
          <>
            <SignedIn>
              <Studio />
            </SignedIn>
            <SignedOut>
              <Navigate to="/sign-in" replace />
            </SignedOut>
          </>
        }
      />

      <Route path="/share/:shareId" element={<SharedChatPage />} />
      <Route
        path="/workflows"
        element={
          <>
            <SignedIn>
              <WorkflowBuilderPage />
            </SignedIn>
            <SignedOut>
              <Navigate to="/sign-in" replace />
            </SignedOut>
          </>
        }
      />
      <Route path="/pricing" element={<PricingPage />} />
      <Route path="/terms" element={<TermsPage />} />
      <Route path="/privacy" element={<PrivacyPage />} />

      <Route
        path="/billing"
        element={
          <>
            <SignedIn>
              <BillingPage />
            </SignedIn>
            <SignedOut>
              <Navigate to="/sign-in" replace />
            </SignedOut>
          </>
        }
      />

      {/* Auth Routes */}
      <Route
        path="/sign-in/*"
        element={
          <div className="min-h-screen flex items-center justify-center bg-brand-dark text-white">
            <SignIn
              routing="path"
              path="/sign-in"
              signUpUrl="/sign-up"
              forceRedirectUrl="/create"
              fallbackRedirectUrl="/create"
            />
          </div>
        }
      />
      <Route
        path="/sign-up/*"
        element={
          <div className="min-h-screen flex items-center justify-center bg-brand-dark text-white">
            <SignUp
              routing="path"
              path="/sign-up"
              signInUrl="/sign-in"
              forceRedirectUrl="/create"
              fallbackRedirectUrl="/create"
            />
          </div>
        }
      />
    </Routes>
  );
}

export default App;
