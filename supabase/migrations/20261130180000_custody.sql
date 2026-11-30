-- v2.0 · Guardaditos: dinero de otra persona que el hogar guarda (p. ej. el ahorro de un familiar).
--   custody_funds       un guardadito por persona (compartido en el hogar)
--   custody_movements   recibido (nos dio; in_account = ya está en la cuenta) · repuesto (pusimos lo que faltaba)
--                       · tomado (lo usamos) · entregado (se lo devolvimos)
--   custody_balances    debe haber / hay / falta
--   fin_items.custody_fund_id   al marcar la línea de Mis finanzas se registra solo un "repuesto"

create table public.custody_funds (
  id            uuid primary key default gen_random_uuid(),
  household_id  uuid not null references public.households (id) on delete cascade,
  name          text not null check (char_length(btrim(name)) between 1 and 40),
  sort          double precision not null default (extract(epoch from now()) * 1000),
  created_at    timestamptz not null default now(),
  unique (household_id, id)
);
create index custody_funds_household_idx on public.custody_funds (household_id, sort);

create table public.custody_movements (
  id            uuid primary key default gen_random_uuid(),
  household_id  uuid not null,
  fund_id       uuid not null,
  kind          text not null check (kind in ('recibido', 'repuesto', 'tomado', 'entregado')),
  amount_cents  bigint not null check (amount_cents > 0 and amount_cents <= 100000000000),
  in_account    boolean not null default true,
  concept       text check (concept is null or char_length(btrim(concept)) between 1 and 80),
  fin_item_id   uuid references public.fin_items (id) on delete set null,
  period        date,
  created_by    uuid default auth.uid(),
  created_at    timestamptz not null default now(),
  foreign key (household_id, fund_id) references public.custody_funds (household_id, id) on delete cascade
);
create index custody_movements_fund_idx on public.custody_movements (household_id, fund_id, created_at desc);
create index custody_movements_fund_only_idx on public.custody_movements (fund_id);
create index custody_movements_fin_item_idx on public.custody_movements (fin_item_id) where fin_item_id is not null;
create unique index custody_movements_item_period_key
  on public.custody_movements (fin_item_id, coalesce(period, '0001-01-01'::date)) where fin_item_id is not null;

create view public.custody_balances
with (security_invoker = true) as
select
  f.id as fund_id,
  f.household_id,
  f.name,
  f.sort,
  (coalesce(sum(m.amount_cents) filter (where m.kind = 'recibido'), 0)
   - coalesce(sum(m.amount_cents) filter (where m.kind = 'entregado'), 0))::bigint as owed_cents,
  (coalesce(sum(m.amount_cents) filter (where m.kind = 'recibido' and m.in_account), 0)
   + coalesce(sum(m.amount_cents) filter (where m.kind = 'repuesto'), 0)
   - coalesce(sum(m.amount_cents) filter (where m.kind in ('tomado', 'entregado')), 0))::bigint as held_cents
from public.custody_funds f
left join public.custody_movements m on m.fund_id = f.id
group by f.id;

alter table public.custody_funds enable row level security;
alter table public.custody_movements enable row level security;

create policy custody_funds_all on public.custody_funds for all to authenticated
  using (public.is_member(household_id)) with check (public.is_member(household_id));
create policy custody_movements_all on public.custody_movements for all to authenticated
  using (public.is_member(household_id)) with check (public.is_member(household_id));

revoke all on public.custody_funds, public.custody_movements, public.custody_balances from anon;
grant select, insert, update, delete on public.custody_funds, public.custody_movements to authenticated;
grant select on public.custody_balances to authenticated;
grant select, insert, update, delete on public.custody_funds, public.custody_movements to service_role;
grant select on public.custody_balances to service_role;

alter publication supabase_realtime add table public.custody_funds, public.custody_movements;

-- ───────────────────────── Línea de Mis finanzas → guardadito
alter table public.fin_items add column custody_fund_id uuid references public.custody_funds (id) on delete set null;
create index fin_items_custody_idx on public.fin_items (custody_fund_id) where custody_fund_id is not null;

-- Igual que v1.7, más: si la línea repone un guardadito, registra/revierte el "repuesto".
create or replace function public.fin_item_toggle(p_item uuid, p_period date, p_check_id uuid)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  i public.fin_items;
  a public.fin_accounts;
  m public.fin_movements;
  was boolean;
  mkey date;
  amt bigint;
  delta bigint;
begin
  select * into i from public.fin_items where id = p_item for update;
  if i.id is null or i.owner_id <> auth.uid() or not public.is_member(i.household_id) then
    raise exception 'No autorizado';
  end if;

  if i.section = 'quincena' then
    if p_period is null then raise exception 'Falta la quincena'; end if;
    was := exists (select 1 from public.fin_checks where item_id = i.id and period = p_period);
    if was then
      delete from public.fin_checks where item_id = i.id and period = p_period;
    else
      insert into public.fin_checks (id, household_id, owner_id, item_id, period)
      values (coalesce(p_check_id, gen_random_uuid()), i.household_id, i.owner_id, i.id, p_period);
    end if;
    mkey := p_period;
  else
    was := i.done_at is not null;
    update public.fin_items set done_at = case when was then null else now() end where id = i.id;
    mkey := null;
  end if;

  if was then
    select * into m from public.fin_movements where item_id = i.id and period is not distinct from mkey;
    if m.id is not null then
      select * into a from public.fin_accounts where id = m.account_id for update;
      delta := case when (a.kind = 'deuda') = (m.direction = 'abono') then m.amount_cents else -m.amount_cents end;
      delete from public.fin_movements where id = m.id;
      update public.fin_accounts set balance_cents = greatest(0, balance_cents + delta) where id = a.id;
    end if;
    delete from public.custody_movements where fin_item_id = i.id and period is not distinct from mkey;
  else
    if i.account_id is not null and i.amount_cents > 0 then
      select * into a from public.fin_accounts where id = i.account_id for update;
      amt := case when a.kind = 'deuda' then least(i.amount_cents, a.balance_cents) else i.amount_cents end;
      if amt > 0 then
        insert into public.fin_movements
          (household_id, owner_id, account_id, direction, amount_cents, concept, occurred_on, item_id, period)
        values (a.household_id, a.owner_id, a.id, 'abono', amt, left(btrim(i.name), 80),
                coalesce(p_period, current_date), i.id, mkey);
        update public.fin_accounts
          set balance_cents = balance_cents + case when a.kind = 'deuda' then -amt else amt end
          where id = a.id;
      end if;
    end if;
    if i.custody_fund_id is not null and i.amount_cents > 0 then
      insert into public.custody_movements
        (household_id, fund_id, kind, amount_cents, concept, fin_item_id, period, created_by)
      select f.household_id, f.id, 'repuesto', i.amount_cents, left(btrim(i.name), 80), i.id, mkey, auth.uid()
      from public.custody_funds f
      where f.id = i.custody_fund_id and f.household_id = i.household_id;
    end if;
  end if;

  return jsonb_build_object('checked', not was);
end $$;

revoke all on function public.fin_item_toggle(uuid, date, uuid) from public, anon;
grant execute on function public.fin_item_toggle(uuid, date, uuid) to authenticated;
