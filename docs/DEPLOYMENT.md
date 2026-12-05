# STRATUM Free-Tier Deployment Guide (₹0 Budget)

**Target Stack:** Vercel Hobby (Frontend) · Render Free (Backend + Supervised Worker) · MongoDB Atlas M0 Free (Database + GridFS) · Clerk Free (Authentication)

---

## 1. MongoDB Atlas M0
1. Database `stratum` with `$jsonSchema` validators (`projects`, `users`), indexes, and GridFS bucket `ml_artifacts`.
2. Network Access: allow Render outbound IPs (or `0.0.0.0/0` if dynamic Render Free egress IPs are used, protected by strong SCRAM credentials + TLS).
3. Database User: `readWrite` on `stratum` (or `readWriteAnyDatabase`).

## 2. Clerk Production / Staging Domain & Webhook Setup
1. In **Clerk Dashboard → Domains / Configure**, add your Vercel production URL (e.g., `https://<your-app>.vercel.app`) and custom domain if used.
2. In **Clerk Dashboard → Webhooks**, create an endpoint pointing to `https://<your-render-service>.onrender.com/api/v1/webhooks/clerk` subscribing to `user.created`, `user.updated`, `user.deleted`, `session.created`, `session.ended`, `session.revoked`, and `session.removed`, then copy the Signing Secret (`whsec_...`) into Render as `CLERK_WEBHOOK_SECRET`.
3. Note: Clerk Free supports production instances (`pk_live_` / `sk_live_`) and custom domains. If using a dev instance (`pk_test_`), restrict access to authorized test users and configure **Authorized Parties** (`CLERK_AUTHORIZED_PARTIES`).

## 3. Render Free (Backend Web Service)
1. Connect your GitHub repository and select **`render.yaml`** (or configure manually with `Root Directory: backend`, `Build Command: pip install --no-cache-dir -r requirements.lock.txt && pip install --no-cache-dir --no-deps .`, `Start Command: uvicorn stratum.main:app --host 0.0.0.0 --port $PORT --workers 1`, `Health Check Path: /health/ready`).
2. Set the secret/domain environment variables in Render Dashboard:
   - `MONGODB_URI=mongodb+srv://<user>:<url_encoded_password>@<cluster>.mongodb.net/?appName=Stratum`
   - `MONGODB_DATABASE=stratum`
   - `MONGODB_TIMEOUT_MS=10000`
   - `MONGODB_MAX_POOL_SIZE=20`
   - `AUTH_MODE=clerk`
   - `CLERK_PUBLISHABLE_KEY=pk_...`
   - `CLERK_SECRET_KEY=sk_...`
   - `CLERK_AUTHORIZED_PARTIES=https://<your-vercel-app>.vercel.app`
   - `ALLOWED_HOSTS=<your-render-service>.onrender.com`
   - `CORS_ORIGINS=https://<your-vercel-app>.vercel.app`
   - `EMBEDDED_WORKER_ENABLED=true`
   - `ARTIFACT_STORAGE_BACKEND=gridfs`
   - `MEMORY_LIMIT_MB=512`

## 4. Vercel Hobby (Frontend SPA)
1. Import the GitHub repository with **`Root Directory: frontend`** (`frontend/vercel.json` handles SPA routing and security headers).
2. Set environment variables in Vercel Project Settings:
   - `VITE_API_BASE_URL=https://<your-render-service>.onrender.com`
   - `VITE_CLERK_PUBLISHABLE_KEY=pk_...`
3. Deploy.

## 5. Free-Tier Limitations
- **Render Free Idle Spin-Down:** Spins down after 15 minutes of inactivity (~60s cold start on next request). Do **not** use artificial keep-alive traffic.
- **Interrupted Jobs:** If Render spins down mid-job, `WorkerLeaseManager` expires the lease (`15s` TTL) and the embedded worker reclaims `queued` / expired-lease jobs on next wake-up.
- **512 MB RAM Ceiling:** Oversized ML dataset generation (`numConfigs * replicationsPerConfig > 200`) and oversized optimization sweeps (`maxCandidates * screeningSeeds + validationSeeds > 250`) are explicitly rejected with `422 workload_too_large` rather than silently degrading simulation accuracy.
