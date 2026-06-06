
CREATE POLICY "creator_media_read" ON storage.objects FOR SELECT USING (bucket_id = 'creator-media');
CREATE POLICY "creator_media_insert_own" ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = 'creator-media' AND auth.uid()::text = (storage.foldername(name))[1]);
CREATE POLICY "creator_media_update_own" ON storage.objects FOR UPDATE TO authenticated USING (bucket_id = 'creator-media' AND auth.uid()::text = (storage.foldername(name))[1]);
CREATE POLICY "creator_media_delete_own" ON storage.objects FOR DELETE TO authenticated USING (bucket_id = 'creator-media' AND auth.uid()::text = (storage.foldername(name))[1]);
