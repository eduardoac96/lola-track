-- v2.3 · Gráficas de avance con números reales.
--   fin_accounts.start_cents   monto original del crédito (para "% pagado")
--   fin_accounts.track         'pagos' (bajan al marcar pagos) · 'saldo' (se actualiza a mano con el saldo real)
--   fin_account_snapshots      saldos reales capturados (del banco, Infonavit, la agencia…)
--   fin_account_set_balance    registra un saldo; si es el más reciente, también ajusta el saldo de la cuenta

alter table public.fin_accounts
  add column start_cents bigint check (start_cents is null or (start_cents > 0 and start_cents <= 100000000000)),
  add column track text not null default 'pagos' check (track in ('pagos', 'saldo'));

create table public.fin_account_snapshots (
  id             uuid primary key default gen_random_uuid(),
  household_id   uuid not null,
  owner_id       uuid not null default auth.uid(),
  account_id     uuid not null,
  balance_cents  bigint not null check (balance_cents >= 0 and balance_cents <= 100000000000),
  prev_cents     bigint,      -- saldo de la cuenta justo antes (null = captura histórica, no movió el saldo)
  taken_on       date not null default current_date,
  created_at     timestamptz not null default now(),
  foreign key (owner_id, account_id) references public.fin_accounts (owner_id, id) on delete cascade,
  foreign key (household_id, owner_id) references public.household_members (household_id, user_id) on delete cascade
);
create index fin_account_snapshots_owner_idx on public.fin_account_snapshots (household_id, owner_id, taken_on);
create index fin_account_snapshots_owner_only_idx on public.fin_account_snapshots (owner_id);
create index fin_account_snapshots_account_idx on public.fin_account_snapshots (owner_id, account_id);

alter table public.fin_account_snapshots enable row level security;
create policy fin_account_snapshots_select_own on public.fin_account_snapshots for select to authenticated
  using (public.is_member(household_id) and owner_id = (select auth.uid()));
create policy fin_account_snapshots_insert_own on public.fin_account_snapshots for insert to authenticated
  with check (public.is_member(household_id) and owner_id = (select auth.uid()));
create policy fin_account_snapshots_update_own on public.fin_account_snapshots for update to authenticated
  using (public.is_member(household_id) and owner_id = (select auth.uid()))
  with check (public.is_member(household_id) and owner_id = (select auth.uid()));
create policy fin_account_snapshots_delete_own on public.fin_account_snapshots for delete to authenticated
  using (public.is_member(household_id) and owner_id = (select auth.uid()));
revoke all on public.fin_account_snapshots from anon;
grant select, insert, update, delete on public.fin_account_snapshots to authenticated;
grant select, insert, update, delete on public.fin_account_snapshots to service_role;

create or replace function public.fin_account_set_balance(
  p_id uuid, p_account uuid, p_balance_cents bigint, p_taken_on date
) returns public.fin_accounts
language plpgsql security definer set search_path = public as $$
declare
  a public.fin_accounts;
  d date := coalesce(p_taken_on, current_date);
  newest boolean;
begin
  if p_balance_cents is null or p_balance_cents < 0 then raise exception 'Monto inválido'; end if;
  select * into a from public.fin_accounts where id = p_account for update;
  if a.id is null or a.owner_id <> auth.uid() or not public.is_member(a.household_id) then
    raise exception 'No autorizado';
  end if;
  newest := d >= current_date - 45
    and not exists (select 1 from public.fin_account_snapshots s where s.account_id = a.id and s.taken_on > d)
    and not exists (select 1 from public.fin_movements m where m.account_id = a.id and m.occurred_on > d);
  insert into public.fin_account_snapshots (id, household_id, owner_id, account_id, balance_cents, prev_cents, taken_on)
  values (coalesce(p_id, gen_random_uuid()), a.household_id, a.owner_id, a.id, p_balance_cents,
          case when newest then a.balance_cents end, d);
  if newest then
    update public.fin_accounts set balance_cents = p_balance_cents where id = a.id returning * into a;
  end if;
  return a;
end $$;

-- Borra una captura; si fue la que movió el saldo y sigue siendo la última, regresa el saldo anterior.
create or replace function public.fin_account_unset_balance(p_snapshot uuid)
returns public.fin_accounts
language plpgsql security definer set search_path = public as $$
declare
  s public.fin_account_snapshots;
  a public.fin_accounts;
begin
  select * into s from public.fin_account_snapshots where id = p_snapshot;
  if s.id is null or s.owner_id <> auth.uid() or not public.is_member(s.household_id) then
    raise exception 'No autorizado';
  end if;
  select * into a from public.fin_accounts where id = s.account_id for update;
  delete from public.fin_account_snapshots where id = s.id;
  if s.prev_cents is not null and a.balance_cents = s.balance_cents then
    update public.fin_accounts set balance_cents = s.prev_cents where id = a.id returning * into a;
  end if;
  return a;
end $$;

revoke all on function public.fin_account_set_balance(uuid, uuid, bigint, date) from public, anon;
revoke all on function public.fin_account_unset_balance(uuid) from public, anon;
grant execute on function public.fin_account_set_balance(uuid, uuid, bigint, date) to authenticated;
grant execute on function public.fin_account_unset_balance(uuid) to authenticated;

