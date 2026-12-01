-- v2.4 · Condiciones del crédito para proyectar fechas reales de liquidación.
--   rate_bp        tasa mensual efectiva en puntos base ×100 (p. ej. 1.1925 % → 11925); null = sin intereses
--   payment_cents  pago mensual que va a interés + capital (sin seguros)
--   annual_cents / annual_month   pago extra anual (p. ej. anualidad del terreno en diciembre)
--   due_on         fecha de fin según el contrato (para "vas adelantado / atrasado")
alter table public.fin_accounts
  add column rate_bp integer check (rate_bp is null or (rate_bp >= 0 and rate_bp <= 100000)),
  add column payment_cents bigint check (payment_cents is null or (payment_cents > 0 and payment_cents <= 100000000000)),
  add column annual_cents bigint check (annual_cents is null or (annual_cents > 0 and annual_cents <= 100000000000)),
  add column annual_month smallint check (annual_month is null or annual_month between 1 and 12),
  add column due_on date;
