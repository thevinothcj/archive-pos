# archive. POS

Billing counter for archive. coffee. It is a plain website: no build step, nothing to install.

## Put it online

Free GitHub accounts cannot host a site from a private repository, so host it on Netlify:

1. On this repository's page, choose **Code > Download ZIP** and unzip it on a computer.
2. Drag the folder onto https://app.netlify.com/drop. You get a live link. Create a free account when it offers, so the link stays up.

With GitHub Pro you can use **Settings > Pages** here instead: branch `main`, folder `/ (root)`.

On the iPad or iPhone, open that link in Safari and tap **Share > Add to Home Screen**. Always open it from that icon.

## Before using it for real bills

- **Data stays on one device.** Bills, menu changes and stock are saved in that device's browser. Other devices do not see them, and clearing the browser's data deletes them.
- **Back up daily:** Settings > Backup > Download backup. Restore it from the same place.
- **No logins.** Anyone holding the device can edit prices and cancel bills. Anyone with the link can open the app, but they see an empty copy, never your bills.
- Never upload a backup file here: it holds customer names and phone numbers.
- GST is set to 5%, added on top of menu prices at checkout. Change the rate, and add the GSTIN, FSSAI number and address, in Settings.

## Files

| File | What it is |
|---|---|
| `index.html` | The app |
| `store.js` | Saving, and the starting menu |
| `fonts.css` | Fonts (DM Serif Display, Instrument Sans, JetBrains Mono; SIL Open Font License) |
| `sw.js` | Lets it open without internet |
| `manifest.webmanifest`, `icon-*.png` | Home screen name and icon |

Editing the menu in `store.js` only affects devices that have never opened the app. On a device in use, change the menu inside the app.
