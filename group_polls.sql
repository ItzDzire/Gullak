-- Run once in Gullak's Supabase SQL Editor. No changes to the expense ledger.
begin;
create schema if not exists gullak_polls;
revoke all on schema gullak_polls from public, anon, authenticated;
create table if not exists gullak_polls.questions (
 id uuid primary key default gen_random_uuid(),
 team text not null, author uuid not null, question text not null check(length(question) between 1 and 140),
 created timestamptz not null default now(), closed boolean not null default false
);
create index if not exists questions_team on gullak_polls.questions(team,created desc);
create table if not exists gullak_polls.votes (
 poll uuid references gullak_polls.questions on delete cascade,
 voter uuid not null, choice boolean not null, primary key(poll,voter)
);
alter table gullak_polls.questions enable row level security;
alter table gullak_polls.votes enable row level security;
revoke all on all tables in schema gullak_polls from public,anon,authenticated;
create or replace function public.gullak_poll(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
 actor uuid := auth.uid();
 code text := payload->>'code';
 op text := payload->>'op';
 gid uuid := (payload->>'id')::uuid;
 snapshot jsonb;
begin
 if actor is null or nullif(code,'') is null then raise exception 'Sign in required'; end if;
 -- Use the same authenticated group read as the app. Never forward arbitrary actions.
 snapshot := public.gullak_sync(jsonb_build_object('space','groups','account',actor,'code',code))::jsonb;
 if snapshot->>'team' is distinct from code or not exists (
    select 1 from jsonb_array_elements(snapshot->'members') m where m->>'me'='true'
 ) then raise exception 'Group membership required'; end if;
 if op='create' then
   insert into gullak_polls.questions(team,author,question) values(code,actor,btrim(payload->>'question'));
 elsif op='vote' then
   perform 1 from gullak_polls.questions q where q.id=gid and q.team=code and not q.closed for update;
   if not found then raise exception 'Poll unavailable'; end if;
   insert into gullak_polls.votes(poll,voter,choice) values(gid,actor,(payload->>'choice')::boolean)
   on conflict(poll,voter) do update set choice=excluded.choice;
 elsif op='close' then
   update gullak_polls.questions q set closed=true where q.id=gid and q.team=code and q.author=actor;
   if not found then raise exception 'Only the author can close a poll'; end if;
 elsif op is distinct from 'list' then raise exception 'Invalid operation';
 end if;
 return (select coalesce(jsonb_agg(to_jsonb(r) order by r.created desc),'[]'::jsonb) from (
    select q.id,q.question,q.created,q.closed,q.author=actor as owner,
      count(*) filter(where v.choice) as yes,count(*) filter(where not v.choice) as no,
      bool_or(v.choice) filter(where v.voter=actor) as mine
    from gullak_polls.questions q left join gullak_polls.votes v on v.poll=q.id
    where q.team=code group by q.id
 ) r);
end $$;
revoke all on function public.gullak_poll(jsonb) from public,anon;
grant execute on function public.gullak_poll(jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
