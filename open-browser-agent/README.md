# OpenPilot ChatGPT Bridge

A Railway-hosted MCP server that connects ChatGPT to the user's active Chrome tab through the OpenPilot extension.

## Required Railway variables
- OPENPILOT_MCP_KEY: private key for the ChatGPT MCP endpoint.
- OPENPILOT_DEVICE_KEY: separate private key for the Chrome extension.

The service listens on Railway's PORT, exposes /health and /mcp, and uses /api/extension/next and /api/extension/result for extension polling.

## Safety
The extension does not read or transmit passwords, payment details, or security codes. Filling a form field does not submit the form. Applications, messages, purchases, and other external side effects require separate explicit user approval.
