# Deployment

## GitHub Actions

The workflow in `.github/workflows/ci-cd.yml` runs backend and frontend tests and builds the frontend on pull requests and pushes to `main`. After both jobs pass on `main`, the deployment job can trigger Render and Vercel.

To enable deployment, create the hosting services first. In GitHub, open Settings → Environments → production and add the environment secrets `RENDER_DEPLOY_HOOK` and `VERCEL_DEPLOY_HOOK` using the deploy hook URLs from each provider. Keep these URLs private. The workflow skips each provider when its secret is absent.

Disable the providers' automatic Git deployments if using these hooks so deployments run after CI succeeds. Configure the Vercel hook for the production branch. A successful hook request confirms the deployment was requested. Check the provider dashboard for its final status.

## Backend on Render

Create a Blueprint from `render.yaml`. The configuration uses a paid Starter web service and a 1 GB persistent disk for SQLite. Review the hosting charges before provisioning.

Set `GROQ_API_KEY` in the service environment. Set `GITHUB_TOKEN` if available to increase GitHub API limits. Set `CORS_ALLOWED_ORIGINS` to the exact frontend origin once Vercel assigns it. Keep secrets in the hosting dashboard.

The service listens on the platform's `PORT` and accepts forwarded client headers. Use the platform's reverse proxy as the only public entry point. The root endpoint returns the health status. SQLite is stored at `/var/data/feedback_memory.db` on the mounted disk. Run one instance with this disk configuration.

The configured wildcard trusts forwarded headers from every peer. Before exposing the service, confirm the hosting proxy removes or replaces client-supplied forwarding headers and prevents direct access to the application port. If the platform provides trusted proxy IP ranges, use those in `--forwarded-allow-ips` instead. Otherwise clients may spoof their IP and bypass rate limits.

The audit endpoint is public and consumes paid provider quota. Set provider spending limits where available and monitor usage. Per-IP limits are held in process memory and do not stop distributed abuse.

## Frontend on Vercel

Import the repository and select `frontend` as the root directory. The configuration sets the Vite build command and `dist` output directory. Use Node.js 24.15 or later in the 24 release line, or another version supported by the dependencies.

Set `VITE_API_URL` to the public backend origin, including `https://` and without an endpoint path. Redeploy after changing this build variable. Add the production frontend origin to the backend's `CORS_ALLOWED_ORIGINS` and restart the backend. Preview deployments need their own allowed origins if used.

## Smoke check

Open the backend root and `/docs`, then open the frontend. Submit a public GitHub repository and confirm the report loads. Submit feedback on a finding and confirm it is recorded. Live audits require a valid Groq key and may take several minutes.
