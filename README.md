# MAASH.v.1.0 - Multilingual Frontline Voice Copilot

MAASH is a Gemini-powered voice copilot prototype for frontline staff. It supports English, Tamil, Hindi, Kannada, Malayalam, and Telugu; retrieves synthetic order/policy context; drafts support responses; and keeps support-ticket approval in the staff flow.

> Hack2Skill / Built with Gemini prototype. This is a demo, not a production support system. Use synthetic sample data only; never submit real customer information or credentials.

## Prototype assets

- Final deck: [`docs/MAASH-Prototype.pdf`](docs/MAASH-Prototype.pdf)
- **MAASH v1.0 (116 seconds):** [`demo/MAASHV1.0_Prototype_Demo_116sec.mp4`](demo/MAASHV1.0_Prototype_Demo_116sec.mp4)
- Stage demo: <https://stage.epeace.in/maash/>

## Run locally

Requirements: Node.js 24+ and npm. `bun.lock` is included for Bun users; the Docker deployment uses npm.

```powershell
npm install
Copy-Item .env.example .env
# Put your own GEMINI_API_KEY into .env; never commit it.
npm run dev
```

Open <http://127.0.0.1:3000/>. The database and mock-order CSV are generated locally on first run and are ignored by Git.

Type-check:

```powershell
npm run build
```

## Stage deployment

The public judge URL is `https://stage.epeace.in/maash/`. The TypeScript/Express service runs on Cloud Run and stage Nginx proxies only `/maash/` to it. Cloud Run receives `GEMINI_API_KEY` from Secret Manager, never from Git or the container image. For public deployment, set `MAASH_DEMO_MODE=true`; this disables the database console and SQL preview/write endpoints, suppresses SMTP delivery, and enables request limits. Keep the instance maximum bounded and monitor Cloud Run/Gemini usage and billing alerts through December 31, 2026.

Cloud Run local storage is ephemeral; demo tickets/database state may reset when instances scale or restart. This is intended for a prototype showcase, not durable production use.

## Public-demo security

- Never commit `.env`, API keys, databases/exports, or real customer information.
- Store API credentials in Cloud Run Secret Manager or the hosting platform's secret store.
- Keep demo mode on for public deployments; do not expose the SQL console.
- Do not configure real SMTP credentials for the public demo.
- Browser microphone access requires HTTPS and user permission; speech recognition support varies by browser.

## Repository contents

- `server.ts`, `src/` - Express API, Gemini orchestration, language detection, conflict handling, policy grounding, and guardrails.
- `frontend/` - multilingual voice copilot UI.
- `console/` - local-only SQL sandbox, hidden in demo mode.
- `data/policies_faqs.json` - demo policies/FAQ seed data.
- `docs/` and `demo/` - final presentation and compressed recording.
- `Dockerfile` / `.gcloudignore` - Cloud Run image and safe source-upload rules.

Local secrets, generated database/CSV files, tickets, and build artifacts are intentionally excluded from Git.
