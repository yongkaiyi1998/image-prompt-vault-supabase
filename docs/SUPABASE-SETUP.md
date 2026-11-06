# Supabase setup — dependency manifest and review gates

This source-only setup reference describes prerequisites; **no SQL execution, hosted environment verification or fresh-install rehearsal is established by this document**. It is not an executable installation recipe. Current runtime behavior is summarized in the [README](../README.md).

## Choose the target before setup

Use an independent development/staging Supabase project and synthetic data. A Git branch or Vercel Preview does not isolate a backend. Never infer actual schema, grants, applied migrations, bucket flags or Auth settings from filenames. Reconcile the migration ledger with effective objects, owners, RLS/FORCE RLS, restrictive/permissive policies and manually applied SQL first.

For an existing installation, review only missing, applicable forward steps after drift reconciliation. **Do not replay all SQL files, reset a database, or blindly run `supabase db push`.** Preserve reviewed backups of schema/data/Auth dependencies and actual Storage bytes; a database backup alone does not establish image-byte recovery. No production operation is authorized by this document.

## Actual SQL dependency chain

Names below are exact repository paths. Some historical documents call the thumbnail change M8; the intervening policy-scope patch is a separate prerequisite and must not be omitted.

| SQL file | Source behavior and prerequisite |
| --- | --- |
| [20261013000000_initial_schema.sql](../supabase/migrations/20261013000000_initial_schema.sql) | Managed Supabase Auth/Storage roles required; creates Gallery, `admin_users`, `is_admin()`, RLS/FORCE RLS and historically PUBLIC `prompt-images`. Seeds no administrator. Contains unconditional creates. This is not the final storage security state. |
| [20261013010000_add_prompt_visibility.sql](../supabase/migrations/20261013010000_add_prompt_visibility.sql) | Depends on the initial Gallery; adds visibility/image bucket metadata and private bucket. Defaults existing records to published; not a privacy backfill. Legacy visibility RPC is not the current client save contract. |
| [20261022000000_module_library.sql](../supabase/migrations/20261022000000_module_library.sql) | Uses existing Auth/admin helpers; creates Module tables/taxonomy, persistent locks, save RPC, object checks and two private Module buckets. Requires compatible managed Storage tables and grants. |
| [20261022010000_module_visibility_commit_first.sql](../supabase/migrations/20261022010000_module_visibility_commit_first.sql) | Requires Module foundation and both Module buckets private; permits retained obsolete copies after commit while preserving reference/existence constraints. |
| [20261025000000_gallery_atomic_protocol.sql](../supabase/migrations/20261025000000_gallery_atomic_protocol.sql) | Historical M5: creates NOLOGIN protocol role, private ledgers, revision and legacy RPCs; requires reviewed hosted ownership, Storage bucket RLS and PostgreSQL role-membership syntax support. M5 alone is maintenance-only. |
| [20261025010000_gallery_private_delivery.sql](../supabase/migrations/20261025010000_gallery_private_delivery.sql) | Historical M6: requires M5, operation-aware `storage.allow_only_operation` / `storage.allow_any_operation` helpers, and **both Gallery buckets already private via separately approved Storage API setup**. Creates reader registry/legacy signing restrictions; a reader account was part of its old app cutover. SQL only asserts bucket privacy. |
| [20261026000000_gallery_simplify.sql](../supabase/migrations/20261026000000_gallery_simplify.sql) | M7 forward transition requires reconciled M5/M6 objects, exact legacy function ownership, RLS/FORCE RLS, private buckets and no prepared operations. Creates `gallery_writer`, current `save_gallery_prompt`, `delete_gallery_prompt`, `mutate_gallery_taxonomy`, and published-reference signing policies; revokes legacy RPC use. No current runtime reader-account dependency. |
| [20261026020000_gallery_module_storage_policy_scope.sql](../supabase/migrations/20261026020000_gallery_module_storage_policy_scope.sql) | Requires M7 `gallery_writer` and the expected PUBLIC-scoped `module_storage_read` policy. Scopes that policy to `anon, authenticated`, keeping its predicate; prevents evaluating Module relations for Gallery writer queries. Stops on drift. |
| [20261029000000_gallery_thumbnails.sql](../supabase/migrations/20261029000000_gallery_thumbnails.sql) | Requires M7 helpers/guards, reviewed preceding scope fix, private Gallery buckets accepting WebP, RLS/FORCE RLS and no reserved thumbnail-path collision. Must run as the existing `gallery_image_readable` owner with policy DDL authority. Adds thumbnail signing/upload guards, not new columns or byte backfill. |

The reviewed files show **why a fresh empty database cannot simply run the directory unattended**: the initial migration creates a public bucket, M6 demands prior manual bucket privacy configuration, M5/M7 assume managed role/ownership details, and M7 explicitly requires legacy objects. A standalone modern bootstrap is not supplied or verified. Do not skip prerequisites, provision the old reader account for the current app, grant broad managed-schema rights or weaken guards to make installation pass. A fresh-install rehearsal needs a separately reviewed plan on disposable resources; these source files do not provide a verified one-command bootstrap.

Historical legacy-retirement SQL is intentionally excluded from this public source release. It is not part of automatic migrations or fresh installation. Legacy retirement requires a separately reviewed and authorized procedure.

## Auth, runtime and acceptance

- Enable email/password, disable public signup, manually create the intended Admin and review the `admin_users` entry. Verify `is_admin()` effective owner/grants with FORCE RLS; SQL text alone does not prove live behavior.
- Configure only `VITE_SUPABASE_URL` and non-privileged `VITE_SUPABASE_ANON_KEY` in frontend and Functions. Current runtime needs no media-reader credentials or `GALLERY_MEDIA_*` settings. `MODULE_WRITES_PAUSED=true` is an optional server-only Module maintenance control (not a global writer lock); see the [Module API handler](../server/modules-handler.ts) for implementation. This document does not provide a complete recovery runbook.
- All four image buckets remain private. Check all effective policies, MIME/size restrictions, Auth URLs/session settings and Vercel API routing in the approved target before enabling writes.
- On an approved independent staging target, test anonymous/non-admin/Admin direct DB/RPC/Storage and APIs: published reads, private-denial, unauthorized writes, signed-image expiry, CRUD/revisions, unknown outcomes, Module locks and recovery, thumbnails and responsive frontend. Never use service role to claim RLS coverage.
- For implementation context, review the [Gallery save library](../src/lib/saveGalleryPrompt.ts), [Module API handler](../server/modules-handler.ts), the migrations listed above and [Gallery thumbnail operations](GALLERY-THUMBNAILS.md). These source references are not an operational cutover or recovery authorization; historical handoff documents are intentionally omitted from this public archive.

Installation readiness, public-source publication and live deployment acceptance are different states. Live ownership/RLS/Storage/CDN/Auth/routing remain **NOT VERIFIED** for this source-only release.
