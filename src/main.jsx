import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, useNavigate } from 'react-router-dom'
import { ClerkProvider } from '@clerk/clerk-react'
import './index.css'
import App from './App.jsx'

const clerkPublishableKey = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY;
const clerkDomain = String(import.meta.env.VITE_CLERK_DOMAIN || '').trim();
const clerkProxyUrl = String(import.meta.env.VITE_CLERK_PROXY_URL || '').trim();

if (!clerkPublishableKey) {
  console.error('Missing VITE_CLERK_PUBLISHABLE_KEY in .env');
}

const ClerkWithRoutes = () => {
  const navigate = useNavigate();

  return (
    <ClerkProvider
      publishableKey={clerkPublishableKey}
      navigate={(to) => navigate(to)}
      signInUrl="/sign-in"
      signUpUrl="/sign-up"
      signInForceRedirectUrl="/create"
      signInFallbackRedirectUrl="/create"
      signUpForceRedirectUrl="/create"
      signUpFallbackRedirectUrl="/create"
      afterSignOutUrl="/"
      {...(clerkDomain ? { domain: clerkDomain } : {})}
      {...(clerkProxyUrl ? { proxyUrl: clerkProxyUrl } : {})}
    >
      <App />
    </ClerkProvider>
  );
};

if (!clerkPublishableKey) {
  const errorMsg = 'Missing VITE_CLERK_PUBLISHABLE_KEY in .env';
  console.error(errorMsg);
  createRoot(document.getElementById('root')).render(
    <div style={{
      display: 'flex',
      justifyContent: 'center',
      alignItems: 'center',
      height: '100vh',
      backgroundColor: '#0f0f0f',
      color: '#ff4444',
      fontFamily: 'sans-serif',
      flexDirection: 'column',
      gap: '20px'
    }}>
      <h1>Configuration Error</h1>
      <p>{errorMsg}</p>
      <p style={{ color: '#888' }}>Please add your Clerk Publishable Key to the .env file.</p>
    </div>
  );
} else {
  createRoot(document.getElementById('root')).render(
    <StrictMode>
      <BrowserRouter>
        <ClerkWithRoutes />
      </BrowserRouter>
    </StrictMode>,
  )
}
