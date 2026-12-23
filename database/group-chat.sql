-- Linkup group chat: tables, security rules, helper functions and Realtime.
-- Run once in the Supabase Dashboard SQL Editor, after schema.sql (safe to re-run).
--
-- Rules:
--   * Only members can see a group, its member list and its messages.
--   * Groups are created with create_group(); you can only add your accepted friends,
--     and you need at least 2 of them (3 people in total, you included).
--   * Any member can add their own friends with add_group_members().
--   * Members can leave (delete their own membership). Messages can't be edited or deleted.

-- ============================================================================
-- 1. TABLES
-- ============================================================================

create table if not exists public.groups (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 1 and 60),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.group_members (
  group_id uuid not null references public.groups (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);

create index if not exists group_members_user_idx
  on public.group_members (user_id);

create table if not exists public.group_messages (
  id bigint generated always as identity primary key,
  group_id uuid not null references public.groups (id) on delete cascade,
  sender_id uuid not null references public.profiles (id) on delete cascade,
  content text not null check (char_length(trim(content)) between 1 and 2000),
  created_at timestamptz not null default now()
);

create index if not exists group_messages_group_created_at_idx
  on public.group_messages (group_id, created_at desc);

-- Logged-in users read through RLS; creating groups and adding people goes through the functions below.
grant select on public.groups to authenticated;
grant select, delete on public.group_members to authenticated;
grant select, insert on public.group_messages to authenticated;
grant usage, select on all sequences in schema public to authenticated;

-- ============================================================================
-- 2. HELPER FUNCTIONS
-- ============================================================================

-- True when the logged-in user is a member of the group.
-- security definer so the group_members policy can use it without checking itself in a loop.
create or replace function public.is_group_member(gid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.group_members
    where group_id = gid and user_id = (select auth.uid())
  );
$$;

-- True when two users have an accepted friend request between them.
create or replace function public.are_friends(a uuid, b uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.friend_requests fr
    where fr.status = 'accepted'
      and ((fr.sender_id = a and fr.receiver_id = b) or (fr.sender_id = b and fr.receiver_id = a))
  );
$$;

-- Creates a group with the caller and the friends they picked. Returns the new group's id.
create or replace function public.create_group(group_name text, member_ids uuid[])
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  clean_name text := trim(coalesce(group_name, ''));
  picked uuid[];
  friend uuid;
  new_id uuid;
begin
  if me is null then
    raise exception 'You need to be logged in.' using errcode = '42501';
  end if;

  if char_length(clean_name) not between 1 and 60 then
    raise exception 'Group name must be 1 to 60 characters.' using errcode = '22023';
  end if;

  select coalesce(array_agg(distinct m), '{}') into picked
  from unnest(coalesce(member_ids, '{}')) as m
  where m <> me;

  if cardinality(picked) < 2 then
    raise exception 'Pick at least 2 friends.' using errcode = '22023';
  end if;

  if cardinality(picked) > 49 then
    raise exception 'A group can have at most 50 people.' using errcode = '22023';
  end if;

  foreach friend in array picked loop
    if not public.are_friends(me, friend) then
      raise exception 'You can only add your friends.' using errcode = '42501';
    end if;
  end loop;

  insert into public.groups (name, created_by) values (clean_name, me) returning id into new_id;

  insert into public.group_members (group_id, user_id)
  select new_id, u from unnest(array_append(picked, me)) as u;

  return new_id;
end;
$$;

-- Adds the caller's friends to a group the caller is in.
create or replace function public.add_group_members(gid uuid, member_ids uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  friend uuid;
begin
  if me is null or not public.is_group_member(gid) then
    raise exception 'Only group members can add people.' using errcode = '42501';
  end if;

  if (select count(*) from public.group_members where group_id = gid)
     + cardinality(coalesce(member_ids, '{}')) > 50 then
    raise exception 'A group can have at most 50 people.' using errcode = '22023';
  end if;

  foreach friend in array coalesce(member_ids, '{}') loop
    if friend = me or not public.are_friends(me, friend) then
      raise exception 'You can only add your friends.' using errcode = '42501';
    end if;
  end loop;

  insert into public.group_members (group_id, user_id)
  select gid, u from unnest(member_ids) as u
  on conflict do nothing;
end;
$$;

revoke execute on function public.is_group_member(uuid) from public, anon;
revoke execute on function public.are_friends(uuid, uuid) from public, anon;
revoke execute on function public.create_group(text, uuid[]) from public, anon;
revoke execute on function public.add_group_members(uuid, uuid[]) from public, anon;
grant execute on function public.is_group_member(uuid) to authenticated;
grant execute on function public.are_friends(uuid, uuid) to authenticated;
grant execute on function public.create_group(text, uuid[]) to authenticated;
grant execute on function public.add_group_members(uuid, uuid[]) to authenticated;

-- ============================================================================
-- 3. ROW LEVEL SECURITY
-- ============================================================================

alter table public.groups enable row level security;
alter table public.group_members enable row level security;
alter table public.group_messages enable row level security;

drop policy if exists "groups_select_members" on public.groups;
create policy "groups_select_members"
  on public.groups
  for select
  to authenticated
  using (public.is_group_member(id));

drop policy if exists "group_members_select_members" on public.group_members;
create policy "group_members_select_members"
  on public.group_members
  for select
  to authenticated
  using (public.is_group_member(group_id));

-- Leaving a group = deleting your own membership row.
drop policy if exists "group_members_delete_self" on public.group_members;
create policy "group_members_delete_self"
  on public.group_members
  for delete
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "group_messages_select_members" on public.group_messages;
create policy "group_messages_select_members"
  on public.group_messages
  for select
  to authenticated
  using (public.is_group_member(group_id));

drop policy if exists "group_messages_insert_members" on public.group_messages;
create policy "group_messages_insert_members"
  on public.group_messages
  for insert
  to authenticated
  with check (
    (select auth.uid()) = sender_id
    and public.is_group_member(group_id)
  );

-- ============================================================================
-- 4. REALTIME (new group messages and "you were added to a group")
-- ============================================================================

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'group_messages'
  ) then
    alter publication supabase_realtime add table public.group_messages;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'group_members'
  ) then
    alter publication supabase_realtime add table public.group_members;
  end if;
end $$;
