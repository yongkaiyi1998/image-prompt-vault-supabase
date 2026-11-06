# Gallery private thumbnails — local implementation, remote execution NOT approved

> PUBLIC-002: SETUP CLARIFICATION: M8 is the historical thumbnail label. The later-than-M7 policy-scope fix is also part of the [current dependency manifest](SUPABASE-SETUP.md). The procedure below is explicit owner-approved maintenance only; no live state is established here.

## Approval and order

1. Coordinator reviews the source and `20261029000000_gallery_thumbnails.sql` (M8).
2. Owner confirms the intended project and saves the current helper/policy definitions. Do not share credentials, signed URLs or original photographs.
3. With explicit migration approval, the owner applies **only M8** in SQL Editor, as the current `gallery_image_readable` owner with policy DDL authority. Do not replay M1–M7, infer live schema from CLI history, change bucket privacy or grant broader roles. M8 aborts for unexpected ownership, public buckets, disallowed WebP MIME settings, missing restrictive guards, disabled RLS or namespace collisions. If it aborts, stop and review; do not work around the guards.
4. Use the reviewed application in an owner-authorized runtime. No deployment is authorized by this document.
5. With separate explicit Storage-write approval, an authenticated Admin selects **建立／重試圖片縮圖** and confirms the operations below. Code does not start conversion on page load.
6. Verify published vs private and anonymous vs non-Admin vs Admin access with approved synthetic records, original/detail delivery, fallback, real-image quality and live bytes/timing before acceptance.

## Exact conversion operations

- Verify `is_admin()`, then read only `id,storage_bucket,storage_path` from `prompt_images`, ordered by ID, in batches of 100.
- Sequentially download each original and its candidate thumbnail through the existing authenticated Storage client.
- Candidate: **same original Gallery bucket**, `__gallery_thumbnails_v1_960_q80/<image UUID>.webp`.
- If an existing WebP decodes at the expected dimensions, skip it. Otherwise, only a confirmed missing candidate permits generation/upload.
- Generate WebP with Canvas quality **0.8**, longest edge **960px**, aspect preserved, no crop/upscale.
- Upload a missing candidate with `upsert:false`, `contentType:image/webp`, `cacheControl:0`.
- Never UPDATE/overwrite/DELETE an original or thumbnail. Never create image metadata rows, change prompt revisions/visibility or alter references.
- A denied availability check prevents upload. A lost upload acknowledgement is reported as failed; the next explicit run downloads/verifies the candidate and skips it if valid.
- Invalid existing candidates are retained and reported for owner review, never automatically replaced.
- Report discovered/created/skipped/failed counts, failed IDs/reasons and paired original/thumbnail byte totals. Failed pairs are excluded from byte comparisons.

## Future uploads and delivery

New originals use the existing save protocol unchanged. Thumbnail generation runs only after a confirmed metadata commit. Thumbnail failure returns a warning; it cannot replay the save or delete any file.

Only Gallery cards request `?variant=thumbnail`. The server first authorizes the original record with caller RLS, then signs the derived thumbnail for 60 seconds. A missing/denied thumbnail uses the same authorized original flow. Browser decode failure also gets one original-route fallback. Detail/lightbox omit the variant and retain originals.

Reserved thumbnail reads require a same-bucket parent record and publication or Admin authorization. Even Admin cannot newly sign an orphan reserved path. Existing UPDATE/DELETE fences and Module policies remain unchanged. Previously issued signed capabilities can remain valid until their existing 60-second expiry.

## Limitations / recovery

- No live SQL, remote writes or existing real-image conversion has been performed by Codex.
- SQL checks are source/model checks, not executed PostgreSQL RLS tests.
- Browser decoding/WebP support is required. Animated inputs produce a static thumbnail; originals/Detail retain the original file. Unsupported inputs fail individually and use originals.
- Byte/quality measurements in local evidence use synthetic JPEGs; loopback timings are not Supabase performance.
- Keep the Admin page open while processing. If interrupted, explicitly rerun; valid thumbnails are skipped. Concurrent runs cannot overwrite files.
- If cutover is interrupted, old application routes still use originals; new cards fall back to originals. To disable thumbnail usage, revert only application opt-in after review; retain private files. Do not automatically undo SQL or purge Storage.