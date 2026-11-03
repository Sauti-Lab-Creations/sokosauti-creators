# verify-0027

Proves `drizzle/migrations/0027_security_week1.sql` on a local PostgreSQL before it is applied to production by hand. The migration closes five problems from the security audit of 3 Nov 2026:
- C-1 (high): a signed-in user who had a chat's id could add their own `conversation_participants` row and read, post in and rename the chat;
- C-2 (medium): any signed-in user could create a chat or group with anyone straight through PostgREST;
- C-8 (low): `request_verification` let a user verify themselves, and staff checks (`has_role`) answered anyone;
- CR-S3 (medium): the community normaliser left the played file in the helper's own folder (and, review R1, a refused re-encode was offered again straight away: `video_normalization_holds`);
- CR-S1 (medium): the @handle and email sign-in had no attempt limit (the table `sign_in_attempts`).

```sh
PGHOST=/tmp PGPORT=55427 PGUSER=postgres scripts/verify-0027/run.sh               # the file in this checkout, database cr27
RESET=1 DB=cr27 PGHOST=/tmp PGPORT=55427 PGUSER=postgres scripts/verify-0027/run.sh  # drop cr27 first and rebuild it
```

It needs a running PostgreSQL 16 or 17 that `PGUSER` reaches as a superuser, and `psql`. It creates the database `DB` (default `cr27`) and the Supabase roles when they are missing. It drops nothing but `DB` itself, and only with `RESET=1`. It prints the sha256 of the file it verified: **run it on the exact file you are about to apply, and record that hash in `drizzle.__drizzle_migrations`.**

## What it builds

1. verify-0021's Supabase platform stand-in (roles, `auth.uid()` from `request.jwt.claims`, storage tables and `foldername`, the realtime publication, Supabase's default grants).
2. Every file in `supabase/migrations`, drizzle `0000` to `0019`, then `0021`, `0023`, `0026` and `0025`: production's order (`0020`, `0022` and `0024` are not applied there).
3. **P0** (`sql/05_production.sql`): what 0027 changes, as production has it (read live on 3 Nov 2026 with read-only SELECTs): the nine chat policies word for word, Supabase's default ALL grants for `anon` and `authenticated` on the chat tables and the claims, the twelve SECURITY DEFINER functions a signed-in user can run (none for `anon`), `request_verification`'s live body, the 13 `storage.objects` policies, the realtime publication. The build must match before 0027 is applied.
4. `sql/06_fixture.sql`: creators A and B (A follows B), a stranger S, a SokoSauti brand BR, a Premium helper H, a suspended account SU; a direct chat C1 (A-B, three messages), a brand chat C2 (A-BR, one relayed `ss:` message), a group G1; A's un-normalised video P1 with H's live claim, B's reel P2 with H's expired claim.

## What it asserts

**Before 0027** (`sql/10_pre.sql`, every scenario rolled back): the audit's holes are open here too. The stranger adds their own row to C1 and reads, posts and renames (C-1); makes a group with A and B and posts (C-2); a member inserts a backdated message holding a SokoSauti id; `request_verification` verifies the stranger and `has_role` answers about anyone (C-8). The attack review's: the stranger names C1's members and the suspended account through the helpers (H7), a second direct chat for A and B goes in (H8), a session with no profile inserts itself verified and Premium (H9), a helper holds two live claims (H10).

**After 0027** (`sql/20_asserts.sql`, as `anon`, as signed-in users and as the service role; every scenario rolled back):
- **T1 objects and grants**: no INSERT, DELETE, TRUNCATE, REFERENCES or TRIGGER on the chat tables for anyone but the service role; visitors read nothing; signed-in users update only `conversation_participants.last_read_at` (no chat rename: attack review ATK-C2); the four remaining chat policies; realtime still publishes `messages` and no longer `conversations` or `conversation_participants`; `is_conversation_member` and `is_suspended` keep their signatures; the three guards (`profiles_protect_sensitive_insert`, `conversation_participants_one_direct_per_pair`, `video_normalization_claims_one_per_helper`) and that no client role may call their functions; `request_verification` is gone; `has_role`, `approved_verified_count`, `beta50_slots_remaining`, `is_handle_available` and both `increment_post_views` run for the service role only; the functions a policy or /billing calls as the user keep EXECUTE and no other SECURITY DEFINER function is open; the private MP4-only staging bucket and its two policies; claims, `video_normalization_holds` (RLS on, no policy, rows go with their post) and `sign_in_attempts` closed to clients.
- **T2 a stranger with a chat's id**: cannot add themselves to C1 or the brand chat, reads no message (not even by id: what realtime checks for each change), no chat, no member, and can't name the members by asking `is_conversation_member` about every profile, nor the suspended accounts with `is_suspended` (attack review ATK-C1); cannot post, rename or move a read mark. Both helpers answer only about the caller. A visitor reads and writes no chat table.
- **T3 nobody creates a chat from the browser**: not a stranger, not a creator who follows the peer, not a chat's own creator adding someone.
- **T4 members**: read their chats and messages, move their own read mark only, cannot move or hand over their row or delete it, rename no chat or change its picture (a suspended member neither), touch no other column, and cannot insert, edit or delete a message directly. The brand reads only its own chat.
- **T5 the server's path** (service role): opens a chat, adds both members, posts, bumps `last_message_at`, and the SokoSauti relay posts into the brand chat; a suspended sender is still refused by 0018's trigger; a second direct chat for a pair is refused (23505) while a new pair, or a second group of the same two, goes in (attack review ATK-C3).
- **T6 C-8**: `request_verification` raises 42883; the staff check and unused helpers raise 42501 for signed-in users and visitors; `is_suspended` still runs for the storage policies; the service role still runs `has_role` and `approved_verified_count`; a session with no profile row may insert one, but it starts unverified, not Premium and Starter, while sign-up and the service role write what they mean to (attack review ATK-C4).
- **T7 staging**: the helper uploads only to `<helper>/<post>/<token>.mp4` of a live claim they hold (not another token, an expired claim, another name, nor the owner's creator-media folder); reads back only their own staged file and can't change or delete it; the owner, a stranger and a visitor can't read it; a suspended helper can't stage; claims are closed to clients; `source_duration_ms` is 1 ms to 6 hours; a helper or visitor can neither read, add nor clear a hold, the server can, its CHECKs refuse an unknown reason or a negative count, and a hold goes with its post.
- **T8 throttle**: visitors and signed-in users can neither read nor write `sign_in_attempts`; the service role writes keyed hashes; a raw address, handle or email is refused by the CHECKs.
- T7 also: a helper with a live claim gets no second one (23505), another helper does, and once the claim expired the helper gets the next (attack review ATK-L1).

**RACE** (two `psql` sessions at once, as two Worker requests): two openings of one pair leave one direct chat, and two claims by one helper leave one live claim; the second session waits for the first to commit, then gets 23505. What the first committed is deleted again before T9.

**T9 second apply**: the catalog digest (policies, table and column grants, function bodies and ACLs, the claims' columns and CHECKs, the bucket, the throttle table, the holds table) and the rows of the chats, claims and profiles are unchanged; `20_asserts.sql` passes again.

**D rollback** (`down.sql`, one transaction): the catalog digest equals the one taken before 0027 and no row changed; `10_pre.sql` passes again (the holes are back). **R**: 0027 applied again gives the first apply's catalog, and `20_asserts.sql` passes.

What this cannot prove locally: Supabase Realtime itself (it evaluates the subscriber's SELECT policy for each change, which T2 checks by id) and the Storage API's upload (T7 inserts the `storage.objects` row the API writes, with the same role and claims).
