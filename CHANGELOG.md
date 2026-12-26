# Changelog

## 2.0.0 — CYBER PANDA MD Dashboard

- Replaced the basic QR/status page with a responsive control dashboard.
- Added one-time, console-token-protected admin setup and private login.
- Added salted scrypt password hashing, HTTP-only SameSite cookies, sign-in throttling, and same-origin checks.
- Added authenticated status, pairing, settings, plugin inventory, and system information APIs.
- Added persistent command-prefix settings.
- Kept the existing 77 JavaScript plugin files.
- Added Termux, Docker, and security setup documentation.

Note: this release manages one bot instance. It does not include MongoDB-backed multi-user SaaS features or live plugin toggling/reloading.
