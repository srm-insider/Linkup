-- Linkup database schema, RLS policies, Realtime, Storage bucket, and sample users.
-- Run this script in the Supabase Dashboard SQL Editor (safe to re-run).

create extension if not exists pgcrypto with schema extensions;

-- ============================================================================
-- 1. TABLES
-- ============================================================================

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text unique,
  full_name text,
  avatar_url text,
  bio text,
  hobbies text[] not null default '{}',
  fav_movie text,
  fav_song text,
  onboarded boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.friend_requests (
  id bigint generated always as identity primary key,
  sender_id uuid not null references public.profiles (id) on delete cascade,
  receiver_id uuid not null references public.profiles (id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined')),
  created_at timestamptz not null default now(),
  constraint friend_requests_no_self check (sender_id <> receiver_id)
);

-- Enforce at most one friend request row per pair of users (regardless of direction).
create unique index if not exists friend_requests_pair_unique_idx
  on public.friend_requests (least(sender_id, receiver_id), greatest(sender_id, receiver_id));

create index if not exists friend_requests_sender_idx
  on public.friend_requests (sender_id);

create index if not exists friend_requests_receiver_status_idx
  on public.friend_requests (receiver_id, status);

create table if not exists public.messages (
  id bigint generated always as identity primary key,
  sender_id uuid not null references public.profiles (id) on delete cascade,
  receiver_id uuid not null references public.profiles (id) on delete cascade,
  content text not null check (char_length(trim(content)) > 0),
  created_at timestamptz not null default now(),
  constraint messages_no_self check (sender_id <> receiver_id)
);

create index if not exists messages_sender_idx
  on public.messages (sender_id);

create index if not exists messages_receiver_idx
  on public.messages (receiver_id);

create index if not exists messages_pair_created_at_idx
  on public.messages (least(sender_id, receiver_id), greatest(sender_id, receiver_id), created_at);

-- Ensure Data API roles can access public tables (RLS enforces row-level access).
grant usage on schema public to anon, authenticated;
grant select, insert, update on public.profiles to authenticated;
grant select, insert, update, delete on public.friend_requests to authenticated;
grant select, insert on public.messages to authenticated;
grant usage, select on all sequences in schema public to authenticated;

-- ============================================================================
-- 2. SIGNUP TRIGGER (auto-creates a profiles row for every new auth user)
-- ============================================================================

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, full_name, avatar_url, onboarded)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name'),
    coalesce(new.raw_user_meta_data ->> 'avatar_url', new.raw_user_meta_data ->> 'picture'),
    false
  )
  on conflict (id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row
  execute function public.handle_new_user();

-- ============================================================================
-- 3. ROW LEVEL SECURITY (RLS)
-- ============================================================================

alter table public.profiles enable row level security;
alter table public.friend_requests enable row level security;
alter table public.messages enable row level security;

-- profiles: any logged-in user can read; users can only insert/update their own row.
drop policy if exists "profiles_select_authenticated" on public.profiles;
create policy "profiles_select_authenticated"
  on public.profiles
  for select
  to authenticated
  using (true);

drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own"
  on public.profiles
  for insert
  to authenticated
  with check ((select auth.uid()) = id);

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own"
  on public.profiles
  for update
  to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

-- friend_requests: visible only to sender/receiver; sender creates/cancels; only receiver accepts/declines.
drop policy if exists "friend_requests_select_own" on public.friend_requests;
create policy "friend_requests_select_own"
  on public.friend_requests
  for select
  to authenticated
  using (
    (select auth.uid()) = sender_id
    or (select auth.uid()) = receiver_id
  );

drop policy if exists "friend_requests_insert_sender" on public.friend_requests;
create policy "friend_requests_insert_sender"
  on public.friend_requests
  for insert
  to authenticated
  with check (
    (select auth.uid()) = sender_id
    and sender_id <> receiver_id
  );

drop policy if exists "friend_requests_update_receiver" on public.friend_requests;
create policy "friend_requests_update_receiver"
  on public.friend_requests
  for update
  to authenticated
  using ((select auth.uid()) = receiver_id)
  with check (
    (select auth.uid()) = receiver_id
    and status in ('accepted', 'declined')
  );

drop policy if exists "friend_requests_delete_sender_pending" on public.friend_requests;
create policy "friend_requests_delete_sender_pending"
  on public.friend_requests
  for delete
  to authenticated
  using (
    (select auth.uid()) = sender_id
    and status = 'pending'
  );

-- messages: visible only to sender/receiver; sendable only between accepted friends.
drop policy if exists "messages_select_own" on public.messages;
create policy "messages_select_own"
  on public.messages
  for select
  to authenticated
  using (
    (select auth.uid()) = sender_id
    or (select auth.uid()) = receiver_id
  );

drop policy if exists "messages_insert_accepted_friends" on public.messages;
create policy "messages_insert_accepted_friends"
  on public.messages
  for insert
  to authenticated
  with check (
    (select auth.uid()) = sender_id
    and sender_id <> receiver_id
    and exists (
      select 1
      from public.friend_requests fr
      where fr.status = 'accepted'
        and (
          (fr.sender_id = messages.sender_id and fr.receiver_id = messages.receiver_id)
          or (fr.sender_id = messages.receiver_id and fr.receiver_id = messages.sender_id)
        )
    )
  );

-- ============================================================================
-- 4. REALTIME
-- ============================================================================

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'friend_requests'
  ) then
    alter publication supabase_realtime add table public.friend_requests;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'messages'
  ) then
    alter publication supabase_realtime add table public.messages;
  end if;
end $$;

-- ============================================================================
-- 5. STORAGE BUCKET (avatars)
-- ============================================================================

insert into storage.buckets (id, name, public)
values ('avatars', 'avatars', true)
on conflict (id) do update set public = true;

drop policy if exists "avatars_public_read" on storage.objects;
create policy "avatars_public_read"
  on storage.objects
  for select
  to public
  using (bucket_id = 'avatars');

drop policy if exists "avatars_authenticated_insert" on storage.objects;
create policy "avatars_authenticated_insert"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'avatars'
    and owner_id = (select auth.uid()::text)
  );

drop policy if exists "avatars_authenticated_update_own" on storage.objects;
create policy "avatars_authenticated_update_own"
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'avatars'
    and owner_id = (select auth.uid()::text)
  )
  with check (
    bucket_id = 'avatars'
    and owner_id = (select auth.uid()::text)
  );

drop policy if exists "avatars_authenticated_delete_own" on storage.objects;
create policy "avatars_authenticated_delete_own"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'avatars'
    and owner_id = (select auth.uid()::text)
  );

-- ============================================================================
-- 6. SAMPLE USERS (5 demo accounts for testing Discover, Requests, and Chat)
-- Demo login password for all 5 accounts: LinkupDemo@123
-- ============================================================================

do $$
declare
  sample record;
  v_user_id uuid;
  v_password_hash text := extensions.crypt('LinkupDemo@123', extensions.gen_salt('bf'));
begin
  for sample in
    select * from (
      values
        (
          'aarav@linkup.demo',
          'aarav',
          'Aarav Sharma',
          'CS undergrad who loves late-night gaming and sci-fi films.',
          array['Coding', 'Gaming', 'Music', 'Movies', 'Anime'],
          'Interstellar',
          'Blinding Lights'
        ),
        (
          'diya@linkup.demo',
          'diya',
          'Diya Nair',
          'Street photographer, reader, and weekend chai explorer.',
          array['Photography', 'Reading', 'Travel', 'Music', 'Cooking'],
          'Before Sunrise',
          'Vienna'
        ),
        (
          'kabir@linkup.demo',
          'kabir',
          'Kabir Mehta',
          'Building side projects, lifting weights, and watching classics.',
          array['Coding', 'Fitness', 'Movies', 'Photography', 'Travel'],
          'The Dark Knight',
          'Starboy'
        ),
        (
          'meera@linkup.demo',
          'meera',
          'Meera Iyer',
          'Indie playlists, sketching, and bingeing anime.',
          array['Music', 'Art', 'Anime', 'Reading', 'Gaming'],
          'Spirited Away',
          'Sweater Weather'
        ),
        (
          'rohan@linkup.demo',
          'rohan',
          'Rohan Verma',
          'Always down for badminton, road trips, and trying new recipes.',
          array['Fitness', 'Cooking', 'Travel', 'Gaming', 'Coding'],
          'Inception',
          'Believer'
        )
    ) as t(email, username, full_name, bio, hobbies, fav_movie, fav_song)
  loop
    select id into v_user_id
    from auth.users
    where email = sample.email
    limit 1;

    if v_user_id is null then
      v_user_id := gen_random_uuid();

      insert into auth.users (
        id,
        instance_id,
        aud,
        role,
        email,
        encrypted_password,
        email_confirmed_at,
        confirmation_token,
        recovery_token,
        email_change_token_new,
        email_change,
        raw_app_meta_data,
        raw_user_meta_data,
        created_at,
        updated_at
      )
      values (
        v_user_id,
        '00000000-0000-0000-0000-000000000000',
        'authenticated',
        'authenticated',
        sample.email,
        v_password_hash,
        now(),
        '',
        '',
        '',
        '',
        '{"provider":"email","providers":["email"]}'::jsonb,
        jsonb_build_object('full_name', sample.full_name),
        now(),
        now()
      );

      insert into auth.identities (
        id,
        user_id,
        identity_data,
        provider,
        provider_id,
        last_sign_in_at,
        created_at,
        updated_at
      )
      values (
        v_user_id,
        v_user_id,
        jsonb_build_object('sub', v_user_id::text, 'email', sample.email),
        'email',
        sample.email,
        now(),
        now(),
        now()
      )
      on conflict (provider, provider_id) do nothing;
    end if;

    -- Populate sample profile details (triggered row may already exist).
    insert into public.profiles (
      id, username, full_name, bio, hobbies, fav_movie, fav_song, onboarded
    )
    values (
      v_user_id,
      sample.username,
      sample.full_name,
      sample.bio,
      sample.hobbies,
      sample.fav_movie,
      sample.fav_song,
      true
    )
    on conflict (id) do update
    set
      username = excluded.username,
      full_name = excluded.full_name,
      bio = excluded.bio,
      hobbies = excluded.hobbies,
      fav_movie = excluded.fav_movie,
      fav_song = excluded.fav_song,
      onboarded = true;
  end loop;
end $$;
