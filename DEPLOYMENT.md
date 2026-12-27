# Deployment

## Free team preview

Use Render Free for the FastAPI service and Vercel Hobby for the frontend where the account is eligible. Render Free has an ephemeral filesystem. SQLite rate counters and feedback can be lost on restart or redeploy. No persistent disk is provisioned by the Blueprint.

Render sets `RENDER=true`, which enables API authentication by default. Set `API_ACCESS_TOKEN` to a randomly generated secret of at least 32 characters in Render's Environment panel. Set `REQUIRE_API_AUTH=true` explicitly if needed. The API rejects protected requests until the token is configured. Share the token privately with teammates. They enter it in Workspace settings in the frontend. It stays in browser memory until reload.

The local file `.team-access-token` contains a generated token for this setup. It is ignored by Git and has restricted file permissions. Copy it directly into Render's secret field. Never commit it or paste it into chat.

Set `GROQ_API_KEY` in Render and optionally `GITHUB_TOKEN` with minimal permissions. Set `CORS_ALLOWED_ORIGINS` to the exact Vercel production origin after deployment. Use `VITE_API_URL` for the Render origin in Vercel. Never put API secrets in `VITE_` variables.

The backend start command is

```sh
uvicorn app.main:app --host 0.0.0.0 --port $PORT --proxy-headers --forwarded-allow-ips='*'
```

This trusts forwarded headers. Confirm the ingress strips or replaces client-supplied forwarding headers. After authentication is configured, `/internal/proxy-check` returns the interpreted client IP to an authenticated caller. Compare it to your actual public IP and check how a deliberately supplied forwarding header is handled. Use trusted proxy ranges if Render supplies them.

Enable Vercel Authentication under project Settings → Deployment Protection → All Deployments for team access. This protects Vercel URLs. Render still needs its own token.

## Limits

The SQLite rate limiter reserves requests atomically. Defaults are 10 audits per IP per hour, 20 globally per hour, 100 globally per day and 200 outbound model calls per day. Limits and feedback last only as long as the local filesystem on Free. They apply per instance and do not measure spending.

Groq spending caps are organization wide and require a paid Groq tier and owner permissions. On Free, monitor usage and retain the application call limits. Do not upgrade without the account owner's decision.

## GitHub Actions

CI runs backend tests, frontend tests and the Vite build on pull requests and pushes to main. Optional deployment hooks are configured as GitHub production environment secrets named `RENDER_DEPLOY_HOOK` and `VERCEL_DEPLOY_HOOK`. The workflow skips a provider if its hook is absent. Avoid enabling both hooks and automatic Git deployments.

## Verification

Check the backend root for its online response. Open the frontend, enter the team token in Workspace settings, and submit an authorized public repository for a live audit. A live audit uses Groq quota.
