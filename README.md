# Image Prompt Vault / 靈感匣

A Chinese image-prompt gallery with a Module Library, a prompt-composition Builder, and an authenticated administrator workspace. This is the full application; Gallery, Modules and Builder are retained.

## Features and stack

- Pinterest-style masonry Gallery, infinite scroll, search, category and AND tag filters.
- Prompt Detail with image browsing, copy, keyboard/touch interactions and responsive navigation.
- Admin prompt CRUD, image management, visibility, taxonomy and explicit thumbnail maintenance.
- Module Library with independent tags/types and image previews; Builder selection, ordering, editing and copying. Builder state is in memory, not a saved account workspace.
- React 18, TypeScript, Vite 6, Tailwind CSS 4, React Router 7 and Lucide icons.
- Supabase Auth, PostgreSQL/RLS, Storage and RPCs; Vercel Functions serve the API. No Express server.

## Local setup

Use a current Node.js release supported by the locked dependencies (PUBLIC-002 checked Node 24 / npm 11) and npm.

1. Install locked dependencies with `npm ci`.
2. Prepare an independent Supabase development project using the [setup prerequisites](docs/SUPABASE-SETUP.md). **There is no verified one-command fresh-database bootstrap.** The SQL directory contains historical cutover migrations and manual prerequisites. Do not blindly run every migration or `supabase db push`, especially against an existing database.
3. Copy [.env.example](.env.example) to `.env.local` and supply only your project's public URL and anon/publishable key. Never use a `service_role` or `sb_secret_` key in the browser or these API functions.
4. Configure Auth/Admin as described below.
5. Run `npm run dev` for the frontend. It does **not** serve `/api` functions; full Gallery image delivery and live Modules/Admin require a compatible Vercel Functions runtime such as an explicitly configured `vercel dev` environment. Keep all settings pointed at independent development resources.

Required in both the frontend build and Vercel Functions runtime:

| Variable | Purpose |
| --- | --- |
| `VITE_SUPABASE_URL` | Supabase project URL |
| `VITE_SUPABASE_ANON_KEY` | Non-privileged anon or publishable key; authorization still depends on user JWTs and RLS |

Optional settings are documented in [.env.example](.env.example): `VITE_MODULE_MOCK_MODE=true` enables synthetic Module Library/Builder data **only in Vite development**. It does not mock Gallery or Auth. `MODULE_WRITES_PAUSED=true` is a server-only Module maintenance control, not a global writer lock. The implementation is in [the Module API handler](server/modules-handler.ts); this source release does not include the historical recovery runbook.

## Auth and Admin

Keep email/password Auth enabled, disable public signups at the Supabase project level, and manually create the intended administrator. Under a separately reviewed setup, add that Auth user's UUID to `public.admin_users`; `public.is_admin()` checks the allowlist. Never put an administrator UUID or credential into committed configuration. Authenticated users without an allowlist entry are not administrators.

Configure development/deployed Site URL and allowed redirect origins in Supabase Auth. `/admin/login` is the login route; the workspace includes Gallery, Modules and taxonomy management. The frontend has a 30-minute idle timer, an 8-hour maximum session and a 2-minute warning; these do not replace server-side JWT/session settings or RLS.

## Security and image delivery

- Anonymous browsing exposes published prompts/modules; Admin APIs validate Auth and `is_admin()`. RLS, Storage policies and RPC authorization enforce access beyond route guards.
- **All four image buckets must be private:** `prompt-images`, `prompt-images-private`, `module-images`, `module-images-private`. Historical bucket names do not imply public Storage access.
- Public Gallery `/api/gallery/images/:id` requests use anonymous RLS regardless of caller Authorization. `/api/admin/gallery/images/:id` requires a validated allowlisted Admin. Authorized references produce a `no-store` 307 redirect to a 60-second signed Storage URL. Thumbnail requests fall back only to the same authorized original; private previews use authenticated fetch-to-blob.
- Gallery visibility changes are atomic metadata RPC saves with revision checks. Files stay in their existing private bucket; new immutable uploads use `prompt-images-private`. Unknown save outcomes retain uploads for reconciliation, without automatic rollback or object deletion.
- Module visibility uses verified copies, atomic metadata commit, then obsolete-copy cleanup; ambiguous outcomes retain files and a persistent lease. The implementation is in [the Module API handler](server/modules-handler.ts) and related [SQL migrations](supabase/migrations/20261022010000_module_visibility_commit_first.sql). This is not a verified live-recovery procedure.
- Signed URLs are temporary bearer capabilities. Previously issued URLs, downloaded files and caches cannot be instantly recalled; the application's 60-second request is not a database-enforced maximum for direct Storage signing.
- Prompt content renders as text. Real environment files and Vercel local state are ignored by Git. Source availability does not validate a live backend's policies, grants, bucket flags or Auth settings.

## Vercel deployment overview

After owner review, import the intended source repository into Vercel with build command `npm run build` and output directory `dist`. Repository visibility is an owner choice, not an access-control mechanism for deployed data. Configure the two non-privileged variables for each environment and verify that Preview does not share production data unintentionally.

[vercel.json](vercel.json) preserves `/api` and rewrites SPA navigation to `index.html`. Verify direct SPA reloads, Function execution and static `/api/modules/taxonomy` precedence in the chosen runtime. Vite preview verifies only the frontend bundle. Configure Supabase Auth URLs for the actual origin; confirm compatible schema, private buckets and permissions before allowing writes. This guide does not authorize deployment or production changes.

## Commands and tests

| Command | Scope |
| --- | --- |
| `npm ci` | Install the lockfile without upgrading dependencies |
| `npm run dev` | Vite frontend only |
| `npm run lint` | ESLint |
| `npm run build` | TypeScript checks and production Vite build |
| `npm test` | Node tests matching `tests/*.test.mjs`; synthetic API/Storage models and source checks |
| `npm run preview` | Preview the frontend, without Vercel Functions |
| `git diff --check` | Whitespace/error check |

Browser files are **separate from `npm test`**. On Windows with Edge installed, `node tests/gallery.browser.mjs <temporary-evidence-directory>` runs self-contained synthetic Gallery checks. `node tests/admin.fixtures.mjs <temporary-evidence-directory>` starts isolated fixtures and Admin checks; flags `--detail-mobile-only`, `--mobile-only`, `--card-gesture-only`, `--integration-only`, `--taxonomy-only` and `--lists-only` select other suites. Use an absolute temporary evidence directory outside the source export. These harnesses disable env-file loading, replace backend dependencies and block remote browser requests; they are not live RLS/Auth tests.

Standalone Module/Builder browser scripts require a separately started, explicitly synthetic mock server. The [UI fixture harness](tests/ui-final.fixtures.mjs) and [browser callback](tests/ui-final.browser.js) require their documented Playwright runner. Review prerequisites before running browser scripts; do not point them at personal production.

## APIs and documentation

- `GET /api/taxonomy`: public Gallery categories/tags (`id`, `name`, `slug`), no prompt records/private attachments; edge cache 5 minutes, stale-while-revalidate 10 minutes; non-GET returns 405.
- [Public technical documentation index](docs/README.md).
- [Supabase migration dependencies and setup gates](docs/SUPABASE-SETUP.md).
- [Gallery thumbnail maintenance and safety gates](docs/GALLERY-THUMBNAILS.md).
- For Module behavior, see the [Module API handler](server/modules-handler.ts), [Module client library](src/lib/modulesApi.ts), and [Module SQL migration](supabase/migrations/20261022000000_module_library.sql). The internal implementation handoffs and release audit reports are not included in this public source archive.

## Limitations, public source and licensing

The application does not generate images and has no saved account workspace for public visitors. Storage/PostgreSQL do not share a transaction; orphan uploads, interrupted Module leases and CDN caching need reviewed maintenance. No general rate-limit layer is supplied: operators must assess scraping, bandwidth and hosting costs before public traffic.

The owner has selected the [MIT License](LICENSE) for the original project code, SQL migrations, tests and project-authored documentation, except where another notice applies. Third-party software and icon assets retain their original licenses; review [Third-Party Notices](THIRD_PARTY_NOTICES.md) and applicable package license files before distributing builds or vendored dependencies. The MIT License does not grant rights to private Gallery images, prompts, personal data or third-party trademarks.

No photo library or screenshots are included in the reviewed source export manifest. The owner has declared the favicon and synthetic SVG fixtures to be project-original; that declaration does not grant rights to private Gallery media. Typography uses system font stacks; the retired font files are excluded from this source snapshot.

This public repository is intended as a curated, clean-history source snapshot, not a copy of the private development checkout. The export must exclude old `.git` history, real `.env*` files, `node_modules`, `dist`, caches, QA evidence, backups and unrelated local files. Source publication does not imply a tested fresh install or approved deployment.

## License

Copyright (c) 2026 yongkaiyi1998.

The original Image Prompt Vault source code, SQL migrations, tests, and project-authored documentation are licensed under the MIT License, except where another notice applies.

Third-party packages, icons, and materials retain their respective licenses. See [Third-Party Notices](THIRD_PARTY_NOTICES.md) and the license files of the packages used.

This is a source-code release, not a deployed or verified production service. Live Supabase/Vercel configuration, fresh installation and deployment acceptance have not been verified as part of this source release. User-owned images, prompts, personal data, credentials and backups are excluded.