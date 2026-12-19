-- Training log: one private table. Each row is one document (profile, a session, an activity...).
create table if not exists public.docs (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id text not null,
  data jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

alter table public.docs enable row level security;

-- Every signed-in person can only see and change their own rows.
drop policy if exists "own docs" on public.docs;
create policy "own docs" on public.docs
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

grant select, insert, update, delete on public.docs to authenticated;
revoke all on public.docs from anon;

-- Apple Health: a Shortcut posts recent workouts with a private key; the app picks them up and asks you to check them.
create table if not exists public.hk_tokens (
  user_id uuid primary key references auth.users (id) on delete cascade,
  token text not null unique
);
alter table public.hk_tokens enable row level security;
drop policy if exists "own token" on public.hk_tokens;
create policy "own token" on public.hk_tokens for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
grant select, insert, update, delete on public.hk_tokens to authenticated;
revoke all on public.hk_tokens from anon;

create table if not exists public.hk_inbox (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  text text not null,
  created_at timestamptz not null default now()
);
alter table public.hk_inbox enable row level security;
drop policy if exists "own inbox" on public.hk_inbox;
create policy "own inbox" on public.hk_inbox for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
grant select, delete on public.hk_inbox to authenticated;
revoke all on public.hk_inbox from anon;

create or replace function public.hk_push(token text, payload text) returns text
language plpgsql security definer set search_path = '' as $$
declare uid uuid;
begin
  select t.user_id into uid from public.hk_tokens t where t.token = hk_push.token;
  if uid is null then raise exception 'Unknown key. Copy the key from the app again.'; end if;
  if length(payload) > 20000 then raise exception 'Too much text.'; end if;
  insert into public.hk_inbox (user_id, text) values (uid, payload);
  return 'ok';
end $$;
revoke all on function public.hk_push(text, text) from public;
grant execute on function public.hk_push(text, text) to anon, authenticated;

-- Strava: tokens are only readable by the "strava" Edge Function (no policies = no access from the app).
create table if not exists public.strava_tokens (
  user_id uuid primary key references auth.users (id) on delete cascade,
  athlete_id bigint,
  access_token text not null,
  refresh_token text not null,
  expires_at bigint not null
);
alter table public.strava_tokens enable row level security;
revoke all on public.strava_tokens from anon, authenticated;
grant select, insert, update, delete on public.strava_tokens to service_role;
