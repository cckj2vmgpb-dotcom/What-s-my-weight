# Training log

Personal strength training log, installable as a home screen app.

- `src/` – the app (shared with the claude.ai version).
- `hosted/` – what the hosted version adds: Supabase sign-in and sync (`hosted.js`), offline support (`sw.js`), manifest and icons.
- `docs/` – the built site that GitHub Pages serves. Rebuild with `python3 build.py`.
- `supabase-setup.sql` – run once in the Supabase SQL Editor to create the private data table.
