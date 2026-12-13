# OpsSignal

**Make the invisible work visible.**

OpsSignal is a lightweight operational clarity workspace for small teams. It captures the rework, manual workarounds, handoff gaps, waiting, and knowledge gaps that quietly consume time.

## MVP features
- Signal board with seeded example signals
- Capture new work signals with category and estimated weekly time impact
- Search and filter signals
- Resolve signals as the team addresses them
- Live summary metrics and CSV export
- Responsive layout for desktop and mobile
- Health endpoint at `/health`

## Run locally
```powershell
npm start
```
Open http://localhost:3000.

## Deploy
Designed for Railway. Railway provides the `PORT` environment variable; the server binds to `0.0.0.0`.

## Data note
This first demo stores user-created signals in the current browser using localStorage. Data does not sync across browsers or teammates and is not a production multi-user database yet. Use sample or non-sensitive information only.