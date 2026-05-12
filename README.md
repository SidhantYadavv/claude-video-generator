# ClawdVideo: AI-Powered Video Generation Platform

ClawdVideo is a production-ready web application designed for automated video creation and subscription-based service management. The platform integrates Google Vertex AI's state-of-the-art models for video generation and planning, combined with Stripe for robust monetization and Clerk for secure user authentication.

---

## Core Features

- **Vertex AI Integration**: Utilizes Gemini for complex scene planning and Veo for high-fidelity video generation.
- **Subscription Management**: Full-tier subscription enforcement including Free Trial, Starter, Pro, and Business plans.
- **Usage Tracking**: Real-time monitoring of video generation limits persisted in a PostgreSQL database.
- **Automated Billing**: Seamless checkout flows and customer portal integration via Stripe.
- **Identity Management**: Secure user authentication and session handling powered by Clerk.
- **Cloud Native Deployment**: Optimized for Google Cloud Platform with ready-to-use Dockerfiles and Cloud Build configurations.

---

## Technical Stack

| Category | Technology |
| :--- | :--- |
| **Frontend** | React, Next.js, Tailwind CSS, Vite |
| **Backend** | Node.js, Express |
| **Artificial Intelligence** | Google Vertex AI (Gemini 2.0 Flash, Veo 3.1) |
| **Database** | PostgreSQL |
| **Authentication** | Clerk |
| **Payments** | Stripe |
| **Containerization** | Docker, Docker Compose |
| **Deployment** | Google Cloud Build, Cloud Run |

---

## System Architecture

The application is architected to handle complex asynchronous tasks and secure payment processing:

1. **AI Generation Pipeline**:
   - Gemini Planning: Parses user intent and generates detailed scene descriptions.
   - Veo Generation: Converts descriptions into high-quality video assets.
2. **Subscription & Usage Layer**:
   - Backend seeds predefined plans in the database.
   - Middleware validates user entitlements before initiating AI generation requests.
   - Usage counters are updated atomically within subscription periods.
3. **Infrastructure**:
   - Dual Dockerization: Separate container configurations for frontend and backend services.
   - Cloud SQL Proxy: Secure database connectivity for local development and cloud execution.

---

## Configuration Requirements

The system requires several environment variables for full functionality across its integrated services:

### Backend Configuration
- `GCP_PROJECT_ID`: Google Cloud Project identifier.
- `VERTEX_VEO_MODEL_ID`: Targeted model for video generation.
- `DATABASE_URL`: PostgreSQL connection string.
- `STRIPE_SECRET_KEY`: Private key for Stripe API interactions.
- `CLERK_SECRET_KEY`: Private key for Clerk user management.

### Frontend Configuration
- `VITE_API_BASE_URL`: Endpoint for the backend API service.
- `VITE_CLERK_PUBLISHABLE_KEY`: Public key for frontend authentication.
- `VITE_CLERK_DOMAIN`: Custom domain for Clerk authentication services.

---

## Getting Started

### Installation
```bash
# Clone the repository
git clone https://github.com/SidhantYadavv/claude-video-generator.git
cd claude-video-generator

# Install dependencies
npm install
```

### Local Development
To launch the application in development mode:
```bash
# Start the frontend
npm run dev

# Start the backend server
npm run dev:server
```

### Production Build
To generate a production-ready build of the frontend:
```bash
npm run build
```

---

## Deployment and Orchestration
The project includes specialized scripts and configurations for GCP deployment:
- `Dockerfile.backend` / `Dockerfile.frontend`: Multi-stage build configurations.
- `cloudbuild.yaml`: Automated CI/CD pipelines for Google Cloud Build.
- `nginx.conf`: Pre-configured server settings for static asset delivery.

---

Developed by Sidhant Yadav
