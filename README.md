# OpsSignal

**Make the invisible work visible.**

OpsSignal is an operational clarity workspace for teams. It helps people capture the rework, manual workarounds, handoff gaps, waiting, and knowledge gaps that quietly consume time.

## Plans and early access
- Public pricing page at `/pricing.html`.
- Free account-level workspace is available now.
- Proposed OpsSignal Plus price: CAD $12/month; paid checkout is not enabled yet. No payment details are collected until a secure payment provider is configured.

## Current capabilities
- Signal board with search, filters, status tracking, and time-impact summaries
- Capture operational friction with category and estimated weekly hours
- Resolve signals and export a CSV snapshot
- Responsive desktop and mobile interface
- Optional PostgreSQL-backed accounts and private signal records
- Password hashing with bcrypt, server-side sessions, HttpOnly cookies, login rate limiting, parameterized SQL, and per-user data ownership
- Health endpoint at `/health`

## Local demo
Without `DATABASE_URL`, the app runs in browser-local demo mode:
```powershell
npm install
npm start
```
Open http://localhost:3000. Demo records are stored in that browser only.

## Enable shared persistent accounts
Set these environment variables on the server:
- `DATABASE_URL`: PostgreSQL connection string
- `SESSION_SECRET`: long, random secret (keep private)
- `NODE_ENV=production`

The server creates the required tables and index on startup. With a database configured, users register and sign in, and signals are stored per account in PostgreSQL. The browser switches to the account flow automatically.

## Deployment
Designed for Railway. The app reads Railway's `PORT` and binds to `0.0.0.0`. Configure the database and session secret before enabling persistent accounts.

## Data and security
Never enter confidential customer, employee, or regulated information until your deployment has been reviewed for your organization's security and privacy requirements. The first version provides account-level separation, not organization/team roles, SSO, audit exports, or enterprise compliance controls.
