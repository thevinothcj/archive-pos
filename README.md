# archive. POS

Billing counter for archive. coffee, with staff logins. Hosted on Vercel, with a Neon Postgres database.

| Folder | What it is |
|---|---|
| [`web/`](web) | The live POS and its server. Vercel publishes this folder |
| [`ios/`](ios) | Archive Coffee for iPhone and iPad |
| [`android/`](android) | Archive Coffee for Android |

`.github/workflows/` holds the automatic builds. GitHub only finds them there.

## Web

| Where | What it is |
|---|---|
| `web/public/` | The app people see. `store.js` holds the sign-in page and keeps devices in step |
| `web/api/index.js`, `web/lib/server.js` | The server: logins, access levels, prices, GST and bill numbers |
| `web/lib/menu.js` | Starting menu, used once. Change the menu in the app after that |
| `web/test/` | `npm test` with `DATABASE_URL` pointing at an empty throwaway Postgres. Never the real one |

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

The project's Root Directory in Vercel must be `web`. The tables are created by themselves on first use. Every push to `main` goes live.

**Owner locked out?** Another Superadmin can set a new password. If there is none, it has to be reset in the database.

## iPad and iPhone app

`ios/` is a small native app around the live site. It adds printing, saving files and opening the delivery apps in Safari. Changes to the POS reach it without a new version.

`Actions > Send to TestFlight > Run workflow` builds, signs and uploads it. A TestFlight version stops working after 90 days, so run it again before then. It needs an app with the bundle ID `com.thevinothcj.archivepos` in App Store Connect, and four repository secrets:

| Secret | What it is |
|---|---|
| `APPLE_TEAM_ID` | Membership details on developer.apple.com |
| `ASC_KEY_ID`, `ASC_ISSUER_ID` | App Store Connect > Users and Access > Integrations > Team Keys |
| `ASC_KEY_P8` | The whole text of the downloaded `.p8` file (key with Admin access) |

From a Mac with Xcode, `ios/upload.sh` does the same without the secrets. `ios/install.sh` puts the app on an iPhone or iPad plugged in by cable, and `ios/open.sh` opens it there.

## Android app

`android/` is the same idea for Android phones and tablets: the live site with printing, saving files and delivery links. Changes to the POS reach it without a new version.

`Actions > Android app check` builds it and saves the unsigned app to the `android-check` branch. The signing key is never kept in this repository.

## Without internet

Counter bills can be taken with no internet once a device has signed in. Each device gets its own letters from the server, so its numbers (`ARC-261225-A001`) can't clash with another device's or with online ones. Bills wait in the browser's own storage and upload by themselves. The server keeps them as printed, and marks any that no longer match the menu or settings for the Superadmin to check. Swiggy and Zomato orders need the internet.

## Printing straight to a receipt printer

In the iPhone and iPad app, `web/public/print.js` draws the bill at the printer's dot size and `ios/Archive/Printer.swift` sends it to port 9100 on the shop's network. It works with Epson printers that take ESC/POS over the network.
