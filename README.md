# archive. POS

Billing counter for archive. coffee, with staff logins. Hosted on Vercel, with a Neon Postgres database.

| Where | What it is |
|---|---|
| `public/` | The app people see. `store.js` holds the sign-in page and keeps devices in step |
| `api/index.js`, `lib/server.js` | The server: logins, access levels, prices, GST and bill numbers |
| `lib/menu.js` | Starting menu, used once. Change the menu in the app after that |
| `test/` | `npm test` with `DATABASE_URL` pointing at an empty throwaway Postgres. Never the real one |

## Access

- **Superadmin** (owner): everything, including staff, payroll, store details, GST and backups. Payroll (`emp/`, `adv/`, `pay/`) is never sent to anyone else.
- **Manager**: orders, bills, menu and prices, stock and reports.

There is no public sign-up. The Superadmin adds people under Settings > Staff.

## Settings Vercel needs

| Name | Value |
|---|---|
| `DATABASE_URL` | Added by the Neon integration |
| `SUPERADMIN_EMAIL` | The owner's email |
| `SETUP_CODE_SHA256` | SHA-256 of the one-time setup code, in capitals. It stops working once the owner account exists |

The tables are created by themselves on first use. Every push to `main` goes live.

**Owner locked out?** Another Superadmin can set a new password. If there is none, it has to be reset in the database.

## iPad and iPhone app

`ios/` is a small native app around the live site. It adds printing, saving files and opening the delivery apps in Safari. Changes to the POS reach it without a new version.

`Actions > Send to TestFlight > Run workflow` builds, signs and uploads it. A TestFlight version stops working after 90 days, so run it again before then. It needs an app with the bundle ID `com.thevinothcj.archivepos` in App Store Connect, and four repository secrets:

| Secret | What it is |
|---|---|
| `APPLE_TEAM_ID` | Membership details on developer.apple.com |
| `ASC_KEY_ID`, `ASC_ISSUER_ID` | App Store Connect > Users and Access > Integrations > Team Keys |
| `ASC_KEY_P8` | The whole text of the downloaded `.p8` file (key with Admin access) |
