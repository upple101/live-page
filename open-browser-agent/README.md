# Open Browser Agent

Independent Playwright + Model Context Protocol browser service. It does not call TinyFish.

## Tools

- `browser_start` — create an isolated temporary cloud browser.
- `browser_open` — navigate.
- `browser_snapshot` — inspect visible text and controls.
- `browser_click` — click text, role, or CSS target.
- `browser_fill` — fill a labeled/placeholder/CSS field.
- `browser_press` — keyboard input.
- `browser_new_tab` — open another tab.
- `browser_close` — discard the session.

## Deploy on Render (free prototype)

The repository root contains a `render.yaml` Blueprint for this service. It points Render to this folder, so the existing OpsSignal app and its main branch are not changed.

1. Connect your Render account in ChatGPT.
2. In Render, create a **New Blueprint Instance** and select repository `upple101/live-page`, branch `open-browser-agent`.
3. Render reads the root `render.yaml`, builds this folder with the included Dockerfile, and generates `MCP_API_KEY` and `DASHBOARD_PASSWORD`.
4. Wait for the deployment to finish. Verify `https://YOUR-SERVICE.onrender.com/health` returns JSON with `"ok":true`.
5. Keep both generated secrets private. The dashboard uses `DASHBOARD_PASSWORD`; the MCP endpoint at `/mcp` uses Bearer authentication with `MCP_API_KEY`.

Do not paste either secret into chat or commit them to GitHub. Use the hosting provider's secure environment-variable view and the ChatGPT connection flow when configuring the remote MCP server.

## Limitations and security

- This is an experimental prototype, not production-grade hosting.
- Render free instances sleep after inactivity and cold-start; browser startup can take time and memory is limited.
- Browser sessions and cookies exist only in memory and disappear on restart, sleep, or redeploy. They are not persisted.
- The MCP endpoint is protected by a long random Bearer key; the dashboard has a separate passcode and login rate limiting.
- Only HTTP(S) navigation is allowed. There are three concurrent browser sessions and five tabs per session.
- Do not use it for banking, payments, confidential records, or other high-risk accounts. For LinkedIn, sign in only in the browser UI on your own deployed service; never send passwords or MFA codes in chat.
- Review the page before any action that submits a form, sends a message, purchases, or changes account settings. Those actions require the user's explicit approval.

## Local development

Requires Node.js 20+ and Playwright Chromium.

```powershell
npm install
npx playwright install chromium
$env:MCP_API_KEY = "replace-with-a-long-random-secret-at-least-32-characters"
$env:DASHBOARD_PASSWORD = "set-a-separate-long-random-passcode"
npm start
```

Open http://localhost:3000. The MCP endpoint is http://localhost:3000/mcp (configure a local MCP client with Bearer authentication).

## Health check

`GET /health` returns service health and the current number of temporary sessions.
