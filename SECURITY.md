# Security Policy — CYBER PANDA MD

## Security best practices

1. Never share your WhatsApp `session/` directory, QR code, pairing code, `.env`, or `data/admin.json`.
2. The dashboard is designed for one private admin account and one bot instance. Do not expose it directly to the public internet over plain HTTP.
3. If hosting publicly, use HTTPS through a trusted reverse proxy and set `COOKIE_SECURE=true` in `.env`.
4. Use a unique admin password with at least 12 characters. The dashboard stores a salted scrypt hash, not the plain password.
5. Keep Node.js and npm dependencies updated. Review dependency changes before applying them to a live bot.
6. Only grant bot admin permissions in groups you trust. Review plugins before enabling or modifying them.
7. Baileys is an unofficial WhatsApp Web client. Account availability and compatibility are not guaranteed.

## Reporting

Do not publish session files, credentials, QR codes, pairing codes, or personal WhatsApp information in a public issue. Remove secrets from any diagnostic output before sharing it.
