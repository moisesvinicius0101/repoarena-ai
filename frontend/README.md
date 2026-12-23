# RepoArena AI dashboard

The React and TypeScript frontend uses Vite. It opens the latest local report or a labeled demo when no report exists. Samples are generated locally. Submitting a URL always requests a real audit, and a failed request leaves the last report in place.

## Local development

Use Node.js 22.12+ or 24 and run these commands from the frontend directory.

```sh
npm ci
npm run dev
```

Open the local address Vite prints. The demo needs no credentials. For live requests, start the team's FastAPI app separately on http://127.0.0.1:8000. Vite proxies POST /audit and POST /feedback there. Set API_PROXY_TARGET in the shell before starting Vite to use another development target.

## Production

```sh
npm test
npm run build
npm run preview
```

Serve the generated dist directory at the site root. Route /audit and /feedback to FastAPI on the same origin, or set VITE_API_URL to the public API origin before building. For cross-origin requests, add the exact frontend origin to the backend's comma-separated CORS_ALLOWED_ORIGINS. Include the scheme and port, and omit paths and trailing slashes. The API URL must omit the endpoint name. Do not put credentials in VITE_ variables. These are readable by every browser.

For local development, leave `VITE_API_URL` empty to use the Vite proxy to `http://127.0.0.1:8000`. The backend exposes interactive API documentation at `/docs`. For a separate API origin, set `VITE_API_URL` to the origin before starting Vite or building. Configure CORS for the actual frontend origin.

## Google sign-in

The demo defaults to `VITE_AUTH_ENABLED=false`. To enable [Google sign-in](https://firebase.google.com/docs/auth/web/google-signin), enable Google in Firebase Authentication and authorize the hostname you will open, including `localhost` or `127.0.0.1` for local testing. Use HTTPS in production.

Set `VITE_AUTH_ENABLED=true` and copy the public web app settings from Firebase project settings into the build environment. Map `apiKey`, `authDomain`, `projectId` and `appId` to `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID` and `VITE_FIREBASE_APP_ID` respectively. Keep all server credentials out of Vite. Restart Vite or rebuild, and [enable the matching project on the API](../README.md#optional-google-sign-in).

The app uses Google’s sign-in popup. Open **My workspace** to sign out. The Firebase SDK manages the session. Each request asks it for a current ID token. The dashboard keeps local reports separate by UID in this browser. Signing out leaves those reports on the device. Clear local history before signing out on a shared computer.

## Pages and navigation

Audit history and saved audits show a sortable table with one row per audit. Select any row to view its findings, agent reviews, file coverage and feedback. The agent cards take you straight to each review. Open a finding for the evidence, recommendation and suggested patch when available. The browser Back button restores table filters and sorting. Local report links only work in browsers with the corresponding saved data.

The line chart draws on entry and the score counts up. The light beneath the lines and behind the score keeps moving until you leave the page. The system reduced-motion preference disables these animations.

## Behavior

- The browser submits each audit once. The backend handles AI retries. The dashboard waits up to 15 minutes by default to allow for both agent stages and retry delays. Set `VITE_AUDIT_TIMEOUT_SECONDS` to a positive whole number before building to change the wait. A proxy may time out earlier. Cancel stops the browser from waiting and the server may continue processing.
- A size warning identifies whether the repository context or the Tech Recruiter input exceeded the server limit. The dashboard distinguishes the provider's daily quota and cooldown from temporary traffic limits and the API's hourly audit limit. A failed audit keeps the previous report and the entered URL.
- The form normalizes public GitHub HTTPS and clone URLs, strips query strings, and posts `{"repo_url":"https://github.com/owner/repo"}`.
- Structured reports follow the project README and app/schemas.py. Each finding with an ID accepts one confirmed vote in this browser. Architecture findings use `agent: "architect"`. The Tech Recruiter report accepts a single rating with `agent: "recruiter"` and `finding_id: "recruiter_report"`, as registered in app/memory.py. Individual strengths and next steps have no IDs.
- The API validates votes against its SQLite audit registry. An old local report may remain readable after the server removes its record. To submit feedback in that case, run a fresh audit. The dashboard reports hourly audit and vote limits separately.
- Open the score to inspect project maturity, the server’s readiness score, the five weighted criteria and review limitations. Expand any criterion to read the rationale. The browser uses the score supplied by the API.
- Findings show confidence, repository evidence, evidence classification and CWE when available. The architect separates design issues from improvement opportunities. The file count opens a searchable view of analyzed, discovered, excluded, truncated and unavailable files when the API supplies coverage.
- Older saved reports and the initial agent-list response format remain readable with their original feedback fields. Legacy candidate levels do not imply project maturity.
- The chart counts security and architecture findings from the last audit per period for the current repository. Weeks begin on Monday. Missing periods are left empty.
- The history table lists every local audit. Reports can include source excerpts. When browser storage is full, a warning explains that new changes may be lost on refresh. Workspace settings allow local clearing and downloading the current report. Clearing local data does not remove backend votes. Demo bookmarks and votes stay in memory and never reach the server.
- The app renders report text and suggested code as plain text. It does not apply patches, execute repository code or run simulations itself.

## Integration checks

The tests mock HTTP requests and cover both response formats, malformed reports, backend failures, positive and negative votes, cancellation, local history and demo isolation. To verify live integration, use an authorized public repository with FastAPI running. Confirm its name, score and agents, then check one vote in the backend's feedback store.
