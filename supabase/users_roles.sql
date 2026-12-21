-- ============================================================================
-- KPV Stock v2 -- roles, permission guards and lockdown.
--
-- Purpose: adds the 'manager' (branch manager) role, enforces who may do what
-- INSIDE the database (so a Worker bug or a forgotten check cannot widen
-- anyone's permissions), and shuts the public API (anon / authenticated) out of
-- every table and function. The Worker is the only client and uses the
-- service_role key. These guards do NOT protect against a leaked service-role
-- key: whoever holds it can claim any actor (an actor is just a UUID header). Keep that key secret.
--
-- Run order (fresh project):
--   schema.sql -> migrations/* (name order) -> users_roles.sql -> base.sql
--   -> optional seed_mock_data.sql
-- On the live project re-run THIS FILE after every new migration: it is
-- idempotent, and later tasks append their guards to it.
--
-- First admin (nobody can log in until one exists):
--   npm run db:admin -- "Owner" owner 'a-long-password'
--   and paste the SQL it prints into the Supabase SQL editor. The SQL editor
--   has no actor header, so the guards below let it through.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Staff and managers require a branch. Top Management is branchless.
-- ---------------------------------------------------------------------------
alter table staff_accounts drop constraint if exists staff_accounts_role_check;
alter table staff_accounts add constraint staff_accounts_role_check
  check (role in ('staff', 'manager', 'admin', 'top_management'));

alter table staff_accounts drop constraint if exists staff_branch_required;
alter table staff_accounts add constraint staff_branch_required
  check (role = 'admin' or (role = 'top_management' and branch_id is null)
         or (role in ('staff', 'manager') and branch_id is not null));

-- ---------------------------------------------------------------------------
-- 2. Actor helpers. kpv_actor_id() / kpv_jwt_role() come from migration 02.
-- ---------------------------------------------------------------------------
create or replace function kpv_actor() returns table (id uuid, role text, branch_id text)
language sql stable as $$
  select s.id, s.role, s.branch_id from staff_accounts s where s.id = kpv_actor_id()
$$;

-- Deny before any rows change, even inside RPCs and on tables without a
-- role-specific row guard. Login bookkeeping has no signed-in actor.
create or replace function kpv_guard_view_only() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if exists (select 1 from kpv_actor() where role = 'top_management') then
    raise exception 'ROLE_DENIED: view only';
  end if;
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array[
    'branches','desks','staff_accounts','staff_main_case','desk_assignment',
    'desk_days','daily_stock_ledger','transfers','branch_closed_day',
    'documents','document_rows','doc_counters','audit_log','system_config',
    'sku_type','sku_weight','sku_unit','master_sku','branch_sku',
    'replenishment_rule','gold_prices','gold_price_history'
  ] loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('drop trigger if exists trg_guard_view_only on public.%I', t);
    execute format('create trigger trg_guard_view_only before insert or update or delete or truncate on public.%I
                    for each statement execute function kpv_guard_view_only()', t);
  end loop;
end $$;

-- Raises ROLE_DENIED unless the acting user holds one of p_roles and (for a
-- non-admin, when p_branch is given) belongs to p_branch.
--  * No actor and not service_role (SQL editor, scripts): allowed.
--  * service_role with no actor: refused, whatever tags it carries. (The one
--    system exception, login lockouts, lives in guard_staff_accounts only.)
create or replace function kpv_require(p_roles text[], p_branch text default null) returns void
language plpgsql stable as $$
declare
  a record;
begin
  if kpv_actor_id() is null then
    if kpv_jwt_role() = 'service_role' then
      raise exception 'ROLE_DENIED: a write needs an acting user' using errcode = 'P0001';
    end if;
    return;
  end if;
  select * into a from kpv_actor();
  if not found or not (a.role = any (p_roles)) then
    raise exception 'ROLE_DENIED: role % may not do this', coalesce(a.role, 'unknown') using errcode = 'P0001';
  end if;
  if a.role <> 'admin' and p_branch is not null and a.branch_id is distinct from p_branch then
    raise exception 'ROLE_DENIED: another branch' using errcode = 'P0001';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 3. Guard triggers (BEFORE, so a refusal changes nothing).
-- ---------------------------------------------------------------------------

-- Master data and system config: admin only. One exception (decided
-- 2026-11-17): any staff, manager or admin may ADD a SKU; changing or
-- deleting one stays admin only.
create or replace function guard_master_data() returns trigger
language plpgsql as $$
begin
  -- Any role may add a SKU, and the size it needs (sizes are made from the
  -- admin's units, migration 20).
  if tg_op = 'INSERT' and tg_table_name in ('master_sku', 'sku_weight') then
    perform kpv_require('{admin,manager,staff}');
    return new;
  end if;
  perform kpv_require('{admin}');
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;

-- Staff accounts: admin only, except that a manager may unlock (failed_attempts
-- / locked_until, nothing else) a staff account of their own branch.
create or replace function guard_staff_accounts() returns trigger
language plpgsql as $$
declare
  a record;
begin
  -- Login: a system-tagged, actor-less write may touch only the lockout
  -- counters, and fill password_plain while it is still empty (the backfill
  -- of the admin-readable password, migration 13). It can never replace one.
  if tg_op = 'UPDATE' and kpv_actor_id() is null and kpv_header('x-kpv-actor-system') is not null
     and (to_jsonb(new) - 'failed_attempts' - 'locked_until' - 'password_plain')
         = (to_jsonb(old) - 'failed_attempts' - 'locked_until' - 'password_plain')
     and (to_jsonb(new) -> 'password_plain' is not distinct from to_jsonb(old) -> 'password_plain'
          or to_jsonb(old) ->> 'password_plain' is null) then
    return new;
  end if;
  if tg_op = 'UPDATE' and kpv_actor_id() is not null then
    select * into a from kpv_actor();
    if found and a.role = 'manager'
       and old.role = 'staff' and new.role = 'staff'
       and old.branch_id is not distinct from a.branch_id
       and (to_jsonb(new) - 'failed_attempts' - 'locked_until')
           = (to_jsonb(old) - 'failed_attempts' - 'locked_until') then
      return new;
    end if;
  end if;
  -- A Sales Sup (role 'manager') may add a staff account to their own branch
  -- (decided 2026-11-27). Nothing else: no other role, no other branch.
  if tg_op = 'INSERT' and kpv_actor_id() is not null then
    select * into a from kpv_actor();
    if found and a.role = 'manager' and new.role = 'staff' and new.branch_id is not distinct from a.branch_id then
      return new;
    end if;
  end if;
  perform kpv_require('{admin}');
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;

-- Reopening a Done day: admin, or the manager of that branch for a day no
-- older than 3 days.
create or replace function guard_desk_day_reopen() returns trigger
language plpgsql as $$
declare
  a record;
begin
  if old.status = 'done' and new.status <> 'done' then
    perform kpv_require('{admin,manager}', old.branch_id);
    if kpv_actor_id() is not null then
      select * into a from kpv_actor();
      if a.role = 'manager' and old.ledger_date < kpv_today() - 3 then
        raise exception 'REOPEN_TOO_OLD: a manager can reopen a day up to 3 days back' using errcode = 'P0001';
      end if;
    end if;
  end if;
  return new;
end $$;

do $$
declare
  t text;
begin
  foreach t in array array['master_sku', 'sku_type', 'sku_weight', 'sku_unit', 'system_config'] loop
    continue when to_regclass(t) is null;
    execute format('drop trigger if exists trg_guard_master_data on %I', t);
    execute format(
      'create trigger trg_guard_master_data before insert or update or delete on %I
         for each row execute function guard_master_data()', t);
  end loop;
end $$;

drop trigger if exists trg_guard_staff_accounts on staff_accounts;
create trigger trg_guard_staff_accounts before insert or update or delete on staff_accounts
  for each row execute function guard_staff_accounts();

drop trigger if exists trg_guard_desk_day_reopen on desk_days;
create trigger trg_guard_desk_day_reopen before update on desk_days
  for each row when (old.status = 'done' and new.status <> 'done')
  execute function guard_desk_day_reopen();

-- Closed days: a manager of that branch, or an admin.
create or replace function guard_branch_closed_day() returns trigger
language plpgsql as $$
begin
  perform kpv_require('{admin,manager}', coalesce(new.branch_id, old.branch_id));
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;

-- Case assignment. Staff may take a case for themselves, or hand over / release
-- a case they hold (the RPC ends the holder's row before inserting the
-- successor, so "holds" also means "ended it by me in this transaction").
-- Taking over someone else's case needs a manager of the branch or an admin.
-- Rows are never rewritten: only ended_* and note may change.
create or replace function guard_desk_assignment() returns trigger
language plpgsql as $$
declare
  v_row desk_assignment := case when tg_op = 'DELETE' then old else new end;
  v_branch text;
  a record;
  st record;
  v_held boolean;
begin
  select branch_id into v_branch from desks where desk_id = v_row.desk_id;

  if tg_op = 'DELETE' then
    perform kpv_require('{admin}');
    return old;
  end if;

  -- History is never rewritten: an active row may only be ended (ended_at and
  -- ended_by set); an ended row never changes again.
  if tg_op = 'UPDATE' and (
        new.id <> old.id or new.desk_id <> old.desk_id or new.staff_id <> old.staff_id
     or new.started_at <> old.started_at or new.started_by is distinct from old.started_by
     or new.note is distinct from old.note or new.is_seed <> old.is_seed
     or (old.ended_at is not null and (new.ended_at is distinct from old.ended_at or new.ended_by is distinct from old.ended_by))
     or (new.ended_at is null and new.ended_by is not null)) then
    raise exception 'ASSIGNMENT_IMMUTABLE: an assignment can only be ended, never rewritten' using errcode = 'P0001';
  end if;

  -- Same branch and active, whoever inserts (the RPC checks too; this is the backstop).
  if tg_op = 'INSERT' then
    select * into st from staff_accounts where id = new.staff_id;
    if not found or not st.active then
      raise exception 'ASSIGN_INACTIVE: that staff account is not active' using errcode = 'P0001';
    end if;
    if st.branch_id is distinct from v_branch then
      raise exception 'ASSIGN_OTHER_BRANCH: staff and case belong to different branches' using errcode = 'P0001';
    end if;
  end if;

  if kpv_actor_id() is null then
    perform kpv_require('{admin,manager}', v_branch);
    return new;
  end if;
  select * into a from kpv_actor();
  if not found then
    perform kpv_require('{admin,manager}', v_branch);
    return new;
  end if;
  if a.role in ('admin', 'manager') then
    perform kpv_require('{admin,manager}', v_branch);
    return new;
  end if;

  -- staff
  perform kpv_require('{staff}', v_branch);
  if tg_op = 'UPDATE' then
    if old.staff_id = a.id then return new; end if;
    -- A holder from an earlier Laos day is stale (spec 4.14): staff may end it. Only assign_desk
    -- does this (end + insert for oneself in one transaction); the routes refuse a bare release.
    if (old.started_at at time zone 'Asia/Vientiane')::date < kpv_today() then return new; end if;
    raise exception 'ROLE_DENIED: only the holder or a manager can end an assignment' using errcode = 'P0001';
  end if;
  if new.staff_id = a.id then return new; end if;
  select exists (
    select 1 from desk_assignment d
     where d.desk_id = new.desk_id and d.staff_id = a.id
       and (d.ended_at is null or (d.ended_by = a.id and d.ended_at = now()))
  ) into v_held;
  if v_held then return new; end if;
  raise exception 'ROLE_DENIED: staff may only take a case for themselves or hand over their own' using errcode = 'P0001';
end $$;

drop trigger if exists trg_guard_branch_closed_day on branch_closed_day;
create trigger trg_guard_branch_closed_day before insert or update or delete on branch_closed_day
  for each row execute function guard_branch_closed_day();

-- Replenishment rules: a company-wide rule (no branch) is admin only; a branch
-- rule needs an admin or a staff / manager of that branch (decided 2026-11-17).
create or replace function guard_replenishment_rule() returns trigger
language plpgsql as $$
begin
  -- UPDATE and DELETE check the existing row too, so a rule cannot be moved
  -- out of a scope the actor does not control.
  if tg_op in ('UPDATE', 'DELETE') then
    perform kpv_require(case when old.branch_id is null then '{admin}'::text[] else '{admin,manager,staff}'::text[] end, old.branch_id);
    if tg_op = 'DELETE' then return old; end if;
  end if;
  perform kpv_require(case when new.branch_id is null then '{admin}'::text[] else '{admin,manager,staff}'::text[] end, new.branch_id);
  return new;
end $$;

drop trigger if exists trg_guard_replenishment_rule on replenishment_rule;
create trigger trg_guard_replenishment_rule before insert or update or delete on replenishment_rule
  for each row execute function guard_replenishment_rule();

-- Which SKUs a branch carries (migration 15): an admin, or a staff / manager
-- of that branch.
create or replace function guard_branch_sku() returns trigger
language plpgsql as $$
begin
  if tg_op in ('UPDATE', 'DELETE') then
    perform kpv_require('{admin,manager,staff}', old.branch_id);
    if tg_op = 'DELETE' then return old; end if;
  end if;
  perform kpv_require('{admin,manager,staff}', new.branch_id);
  return new;
end $$;

drop trigger if exists trg_guard_branch_sku on branch_sku;
create trigger trg_guard_branch_sku before insert or update or delete on branch_sku
  for each row execute function guard_branch_sku();

-- Main cases (migration 18): an admin, or the manager of the branch. The
-- staff member and the case must belong to the same branch.
create or replace function guard_staff_main_case() returns trigger
language plpgsql as $$
declare
  v_desk_branch text;
  v_staff_branch text;
begin
  if tg_op = 'DELETE' then
    select branch_id into v_desk_branch from desks where desk_id = old.desk_id;
  else
    select branch_id into v_desk_branch from desks where desk_id = new.desk_id;
    select branch_id into v_staff_branch from staff_accounts where id = new.staff_id;
  end if;
  if tg_op <> 'DELETE' and v_staff_branch is distinct from v_desk_branch then
    raise exception 'ASSIGN_OTHER_BRANCH: staff and case belong to different branches' using errcode = 'P0001';
  end if;
  perform kpv_require('{admin,manager}', v_desk_branch);
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;

do $$
begin
  if to_regclass('public.staff_main_case') is not null then
    execute 'drop trigger if exists trg_guard_staff_main_case on staff_main_case';
    execute 'create trigger trg_guard_staff_main_case before insert or update or delete on staff_main_case
               for each row execute function guard_staff_main_case()';
  end if;
end $$;

drop trigger if exists trg_guard_desk_assignment on desk_assignment;
create trigger trg_guard_desk_assignment before insert or update or delete on desk_assignment
  for each row execute function guard_desk_assignment();

-- ---------------------------------------------------------------------------
-- 4. Lockdown: RLS on every table (no policies = no access for anon and
--    authenticated; service_role bypasses RLS) and no grants to the public API.
-- ---------------------------------------------------------------------------
do $$
declare
  t record;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t.tablename);
  end loop;
end $$;

revoke all on all tables    in schema public from anon, authenticated, public;
revoke all on all sequences in schema public from anon, authenticated, public;
revoke all on all functions in schema public from anon, authenticated, public;

alter default privileges in schema public revoke all on tables    from anon, authenticated, public;
alter default privileges in schema public revoke all on sequences from anon, authenticated, public;
alter default privileges in schema public revoke all on functions from anon, authenticated, public;

-- The Worker (service_role) runs the triggers and RPCs; revoking from PUBLIC
-- above also removed its implicit execute right, so grant it back explicitly.
grant usage on schema public to service_role;
grant execute on all functions in schema public to service_role;
alter default privileges in schema public grant execute on functions to service_role;
