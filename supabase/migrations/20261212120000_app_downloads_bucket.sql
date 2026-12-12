-- =====================================================================
-- App download bucket (docs/app-download/PROGRESS.md, step 1)
--
-- The website's "Get the Android app" button downloads the signed release
-- APK from here. Safe to run twice.
--
-- Rules:
--  * PUBLIC READ: anyone can download (visitors are not signed in).
--  * NO WRITE for the app or any user. The bucket has NO storage policies
--    on purpose: without a policy, the anon and authenticated roles cannot
--    upload, change or delete anything here. Only the owner's publish
--    script (scripts/publish-apk.mjs) writes, using the service key, which
--    bypasses these rules.
--  * ONLY two kinds of file are accepted: an Android package and a JSON
--    file (latest.json). Anything else is refused by the server itself.
--  * Size limit 100 MB per file (the APK is ~14 MB). NOTE: the Supabase
--    free plan caps every upload at 50 MB no matter what this says.
-- =====================================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'app-downloads',
  'app-downloads',
  true,
  104857600,
  ARRAY['application/vnd.android.package-archive', 'application/json']
)
ON CONFLICT (id) DO UPDATE
  SET public             = EXCLUDED.public,
      file_size_limit    = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Defensive: if a policy for this bucket was ever added by hand, remove
-- the write ones. (None are created here; this only keeps the rule true.)
DO $$
DECLARE p record;
BEGIN
  FOR p IN
    SELECT policyname FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects'
      AND policyname LIKE 'sweet: app-downloads%'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON storage.objects', p.policyname);
  END LOOP;
END $$;
