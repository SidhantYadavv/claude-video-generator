import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ClerkProvider, SignIn, SignUp } from '@clerk/clerk-react';
import './index.css';
import App from './App.jsx';

const clerkPublishableKey = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY;

const root = document.getElementById('root');

if (!clerkPublishableKey) {
  console.error('Missing VITE_CLERK_PUBLISHABLE_KEY in .env');
}

createRoot(root).render(
  <StrictMode>
    {clerkPublishableKey ? (
      <ClerkProvider
        publishableKey={clerkPublishableKey}
        signInUrl="/sign-in"
        signUpUrl="/sign-up"
      >
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<App />} />
            <Route
              path="/sign-in"
              element={
                <div className="min-h-screen flex items-center justify-center bg-brand-dark text-white">
                  <SignIn routing="path" path="/sign-in" signUpUrl="/sign-up" />
                </div>
              }
            />
            <Route
              path="/sign-up"
              element={
                <div className="min-h-screen flex items-center justify-center bg-brand-dark text-white">
                  <SignUp routing="path" path="/sign-up" signInUrl="/sign-in" />
                </div>
              }
            />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </ClerkProvider>
    ) : (
      <div className="min-h-screen flex items-center justify-center bg-brand-dark text-white">
        Missing VITE_CLERK_PUBLISHABLE_KEY in .env
      </div>
    )}
  </StrictMode>
);
