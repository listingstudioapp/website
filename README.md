# Listing Studio website

The public site at https://listing-studio.app/: home page, prices, and later the cabinet. The extension lives in its own private repository, `Balbesik65/ListingStudio`. Its `docs/WEBSITE.md` has the to-do, and its `CLAUDE.md` has the rules for working with the owner.

## How it is built

- `src/` holds the page templates (`*.html` with `{{key}}` placeholders, also in subfolders such as `account/`), `style.css`, `site.js` and images.
  - `account/index.html` with `account.js` is the sign-in and the cabinet. It talks to Supabase with the public key from `build.ps1`, and its security policy allows scripts only from the site (hence `theme.js`).
  - `feedback/index.html` with `feedback.js` is the feedback form. It calls `send_feedback` in Supabase with the public key and has the same security policy.
- `i18n/<lang>.json` holds the texts per language. `en.json` is the source, and a missing key falls back to English.
  - Languages: en, ru, de, cs, pl, nl, sk, fr, es.
- `build.ps1` writes `docs/`. English goes to the root, and every other language to `docs/<lang>/`.
  - Each page gets hreflang links and the language menu.
  - The build warns about missing texts.
- GitHub Pages serves `docs/`. Commit `docs/` after every build.
- Link previews: every page has Open Graph tags (`_parts/head.html`, plus `og:title` and `og:description` in each page). The pictures `src/og-<lang>.png` show `hero_title` and `hero_note`; after changing those texts, run `og.ps1` and then `build.ps1`.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File build.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File serve.ps1   # http://localhost:8790/
```

## Rules

- Light and dark themes. They follow the system, and the switch is remembered in `localStorage`.
- The accent is `#14656b` in light and `#3fb0a8` in dark.
- No outside scripts, fonts or trackers.
- The texts on the page are filled at build time. Page data never goes through `innerHTML`.
- The site may talk to Supabase only with the public key, guarded by row-level security. It never holds secrets.
- Prices are hidden for now: the home page shows the free trial and "coming soon". When prices return, they must follow the `plans` table in Supabase (`server/schema.sql` in the extension repo).
- `src/_parts/` holds the shared head, header and footer, put into a page with `{{> name}}`. Pages are `src/index.html`, `account/`, `privacy/`, `terms/`, `roadmap/` and `feedback/`.
- The privacy page must say the same as `privacy.html` on the update site, which the Chrome Web Store links to. Only the sections on the website itself (the site and the feedback form) are here alone.
