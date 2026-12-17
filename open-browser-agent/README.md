# Open Browser Agent

Independent, open-source Playwright + Model Context Protocol browser service. It does not call TinyFish.

## Tools
- `browser_start` — create an isolated temporary cloud browser.
- `browser_open` — navigate.
- `browser_snapshot` — inspect visible text and controls.
- `browser_click` — click text, role, or CSS target.
- `browser_fill` — fill a labeled/placeholder/CSS field.
- `browser_press` — keyboard input.
- `browser_new_tab` — open another tab.
- `browser_close` — discard the session.

## Deploy
This folder is configured for a Render free web service. Free instances sleep after 15 minutes of inactivity and cold-start; their memory is 512 MB. Chromium may exceed that limit under heavier pages, so this is an experimental prototype, not production-grade hosting. Browser sessions/cookies are in memory and disappear on restart/sleep/redeploy. Do not use it for sensitive accounts or payments until persistent, encrypted session storage and stronger isolation are added.

1. Create a Web Service from this GitHub repository and set its Root Directory to `open-browser-agent`.
2. Use the included `render.yaml` blueprint or Dockerfile.
3. Set `MCP_API_KEY` to a long random secret.
4. Verify `/health` returns `{"ok":true,...}`.
5. Configure a remote MCP connection to `https://YOUR-SERVICE.onrender.com/mcp` using Bearer authentication with that key.

## Security limits
- Bearer key protects the MCP endpoint; use HTTPS.
- Only HTTP(S) navigation is allowed.
- Three concurrent browser sessions, five tabs per session.
- No password collection through chat. Sign in only in the browser UI.
- Browser actions that submit, purchase, message, or change accounts must be explicitly approved by the user.
- The free Render service sleeps and is not a dependable always-on browser.
