-- v2.2 · Ingreso por quincena: línea de Mis finanzas con kind 'ingreso' (no se marca ni suma como gasto).
-- Libre = ingreso − líneas de la quincena.
alter table public.fin_items drop constraint if exists fin_items_kind_check;
alter table public.fin_items add constraint fin_items_kind_check check (kind in ('gasto', 'deuda', 'ahorro', 'ingreso'));
