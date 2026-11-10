-- NOT APPLIED: apply after the PR is merged and the build that types blank uploads (uploadType) is published.
-- The public creator-media bucket only takes images and videos (security
-- review 20 Oct 2026, finding N14).
--
-- Uploads set contentType from the browser file, and the bucket had no type
-- list, so a creator could store HTML or SVG and serve it as a page from our
-- public storage URL (phishing, script on the storage origin). The list keeps
-- every photo and video format the upload pickers accept (image/*, video/*),
-- including iPhone HEIC/HEIF, and leaves out SVG. Size limits are unchanged.
-- Existing files are untouched. Safe to re-run.
--
-- The list is CREATOR_MEDIA_TYPES in src/lib/media/uploadType.ts (tests/security/creatorMediaTypes.test.ts
-- keeps the two equal). Every upload types its file from the browser, from its sniffed content, or,
-- when the browser gives no type (Chrome on Windows and an iPhone HEIC photo), from its extension,
-- so publish that build first: an older build sends such a file untyped and the bucket refuses it.
-- Apply by hand (never drizzle-kit migrate), as one transaction: psql -v ON_ERROR_STOP=1 -1 -f
-- drizzle/migrations/0030_creator_media_types.sql (or the SQL editor), after 0029. Then record it in
-- drizzle.__drizzle_migrations with created_at = 1794240500000 and hash = the sha256 of this file.
-- Check after: SELECT allowed_mime_types FROM storage.buckets WHERE id = 'creator-media';  -- the 12 types
-- Undo: UPDATE storage.buckets SET allowed_mime_types = NULL WHERE id = 'creator-media';

UPDATE storage.buckets
   SET allowed_mime_types = ARRAY[
     'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif',
     'image/heic', 'image/heif',
     'video/mp4', 'video/webm', 'video/quicktime', 'video/x-m4v', 'video/3gpp'
   ]
 WHERE id = 'creator-media';
