# CYBER PANDA MD — V2 Control Panel

A rebranded community fork of XLICON-V2-MD. Existing command plugin files are retained. Original upstream credits and the MIT license are preserved in `UPSTREAM-CREDITS.md` and `LICENSE`.

## Included in V2

- Responsive dark web dashboard for mobile and desktop.
- First-run admin account setup, then private login (public signup is disabled).
- Salted `scrypt` password hashes; the plain password is never saved.
- HTTP-only, SameSite session cookie and sign-in rate limiting.
- Live bot connection status and uptime.
- WhatsApp QR pairing and phone-number pairing code.
- Read-only inventory of the 77 JavaScript plugin files in this archive.
- Command-prefix settings saved to `config.json`.
- Basic Node.js runtime and memory information.

## Requirements

- Node.js 20 or newer (Node.js 22 LTS is recommended).
- npm.
- A WhatsApp account that you own or are authorized to link.

## Setup on Termux

1. Extract the ZIP and open the project folder in Termux.
2. Copy the example environment file:

   ```sh
   cp .env.example .env
   ```

3. Edit `.env` if needed. `PORT=8000` and `BOT_PREFIX=.` are suitable defaults. Add your own WhatsApp number to `OWNER_NUMBERS` using international digits only, for example `94771234567`.
4. Install dependencies:

   ```sh
   npm install
   ```

5. Start the bot and dashboard:

   ```sh
   npm start
   ```

6. Open `http://localhost:8000` in your phone browser. On first launch, copy the one-time setup token printed in the Termux console and enter it on the setup page. Then create your private admin username and a strong password (at least 12 characters). After that, sign in to the dashboard.
7. Open **WhatsApp connection** and either scan the QR code from WhatsApp → Linked devices, or request a pairing code using your own number.

## Important data and security notes

- `data/admin.json` stores the admin username and salted password hash. It does not store the plain password.
- `session/` contains WhatsApp login credentials. Keep it private and back it up securely. Never upload or share this folder.
- Never share QR codes, pairing codes, `session/`, `.env`, or `data/admin.json`.
- The dashboard is a **single-admin, single-bot-instance** panel. The first admin account requires a one-time token printed only in the server console. It is not yet a multi-user SaaS platform and does not use MongoDB in this version.
- For public hosting, put the panel behind HTTPS and set `COOKIE_SECURE=true` in `.env`. Do not expose it directly over plain HTTP. If your hosting provider has an ephemeral filesystem, attach persistent storage for both `session/` and `data/` or WhatsApp login/admin data may be lost after a restart.
- Some plugins depend on third-party APIs and may stop working if those services change, impose limits, or require keys.
- Baileys is an unofficial WhatsApp Web client. WhatsApp compatibility, account availability, and uninterrupted uptime cannot be guaranteed.

## Admin account recovery

If you forget the admin password, stop the bot, delete only `data/admin.json`, restart the project, and create a new admin account at the first-run setup page. **Do not delete `session/`** unless you intentionally want to unlink the WhatsApp session.

## Current scope / next phase

V2 provides a working dashboard for one running bot instance. Multi-user accounts, MongoDB-backed user records, per-user bot instances, plugin enable/disable controls, and live plugin reload are not included yet; those require a separate multi-instance runtime and database design.
