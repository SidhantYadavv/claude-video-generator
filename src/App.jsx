import React from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { SignIn, SignUp, SignedIn, SignedOut, RedirectToSignIn } from '@clerk/clerk-react';
import LandingPage from './components/LandingPage';
import Studio from './components/Studio';

function App() {
  return (
    <Routes>
      <Route path="/" element={<LandingPage />} />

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

      {/* Auth Routes */}
      <Route
        path="/sign-in/*"
        element={
          <div className="min-h-screen flex items-center justify-center bg-brand-dark text-white">
            <SignIn
              routing="path"
              path="/sign-in"
              signUpUrl="/sign-up"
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
              fallbackRedirectUrl="/create"
            />
          </div>
        }
      />
    </Routes>
  );
}

export default App;
