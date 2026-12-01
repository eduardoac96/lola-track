/**
 * Avance de deudas y metas con números reales.
 * Historia = saldo actual reconstruido hacia atrás con movimientos y capturas de saldo,
 * más capturas históricas (las que no movieron el saldo) como puntos absolutos.
 */

export interface SeriesPoint {
  /** YYYY-MM-DD */
  day: string;
  cents: number;
}

interface Movement {
  account_id: string | null;
  direction: string;
  amount_cents: number;
  occurred_on: string;
  created_at: string;
}
interface Snapshot {
  account_id: string;
  balance_cents: number;
  prev_cents: number | null;
  taken_on: string;
  created_at: string;
}
interface Account {
  id: string;
  kind: string;
  balance_cents: number;
  created_at: string;
}

const DAY = 86_400_000;
const toDay = (d: Date) => d.toISOString().slice(0, 10);
const dayMs = (day: string) => Date.parse(`${day}T12:00:00Z`);

/** Efecto en el saldo: deuda baja con abono; meta sube con abono. */
function movementDelta(kind: string, direction: string, amount: number): number {
  return (kind === 'deuda') === (direction === 'abono') ? -amount : amount;
}

export function accountSeries(
  account: Account,
  movements: readonly Movement[],
  snapshots: readonly Snapshot[],
  today: Date = new Date(),
): SeriesPoint[] {
  type Ev = { day: string; at: string; delta: number };
  const events: Ev[] = [];
  for (const m of movements) {
    if (m.account_id !== account.id || (m.direction !== 'abono' && m.direction !== 'cargo')) continue;
    events.push({
      day: m.occurred_on,
      at: m.created_at,
      delta: movementDelta(account.kind, m.direction, m.amount_cents),
    });
  }
  const absolute = new Map<string, number>();
  for (const s of snapshots) {
    if (s.account_id !== account.id) continue;
    if (s.prev_cents == null) absolute.set(s.taken_on, s.balance_cents);
    else events.push({ day: s.taken_on, at: s.created_at, delta: s.balance_cents - s.prev_cents });
  }
  events.sort((a, b) => (a.day === b.day ? b.at.localeCompare(a.at) : b.day.localeCompare(a.day)));

  const byDay = new Map<string, number>();
  let b = account.balance_cents;
  byDay.set(toDay(today), b);
  for (const e of events) {
    if (!byDay.has(e.day)) byDay.set(e.day, b); // saldo al cierre de ese día
    b -= e.delta;
  }
  // Saldo antes de cualquier evento registrado: al crear la cuenta
  const created = account.created_at.slice(0, 10);
  const firstEvent = events.at(-1)?.day;
  if (!firstEvent || created < firstEvent) byDay.set(created, b);
  else byDay.set(toDay(new Date(dayMs(firstEvent) - DAY)), b);

  for (const [day, cents] of absolute) byDay.set(day, cents);
  return [...byDay.entries()]
    .map(([day, cents]) => ({ day, cents: Math.max(0, cents) }))
    .sort((a, b2) => a.day.localeCompare(b2.day));
}

/**
 * Ritmo mensual real (centavos/mes) a partir de la historia: positivo = la deuda baja o la meta sube.
 * Necesita ≥ 25 días de historia con cambio; si no, `null`.
 */
export function realPace(kind: string, series: readonly SeriesPoint[], today: Date = new Date()): number | null {
  const now = dayMs(toDay(today));
  const recent = series.filter((p) => now - dayMs(p.day) <= 365 * DAY);
  if (recent.length < 2) return null;
  const first = recent[0]!;
  const last = recent.at(-1)!;
  const days = (dayMs(last.day) - dayMs(first.day)) / DAY;
  if (days < 25) return null;
  const change = kind === 'deuda' ? first.cents - last.cents : last.cents - first.cents;
  if (change <= 0) return null;
  return Math.round(((change / days) * 30.4) / 100) * 100;
}

/** Mes (YYYY-MM-01) en que se liquida la deuda / se llega a la meta al ritmo dado. */
export function finishMonth(
  kind: string,
  balance: number,
  target: number | null,
  pace: number | null,
  today: Date = new Date(),
): string | null {
  if (!pace || pace <= 0) return null;
  const remaining = kind === 'deuda' ? balance : (target ?? 0) - balance;
  if (remaining <= 0) return toDay(new Date(Date.UTC(today.getFullYear(), today.getMonth(), 1)));
  const months = Math.ceil(remaining / pace);
  if (months > 600) return null;
  return toDay(new Date(Date.UTC(today.getFullYear(), today.getMonth() + months, 1)));
}

/** Avance 0–100: deuda = pagado del monto original; meta = llevas de la meta. */
export function progressPct(kind: string, balance: number, start: number | null, target: number | null): number | null {
  if (kind === 'deuda') {
    if (!start || start <= 0) return null;
    return Math.max(0, Math.min(100, ((start - balance) / start) * 100));
  }
  if (!target || target <= 0) return null;
  return Math.max(0, Math.min(100, (balance / target) * 100));
}

/** Cambio de este mes (positivo = avance) a partir de la serie. */
export function monthChange(kind: string, series: readonly SeriesPoint[], today: Date = new Date()): number {
  const monthStart = toDay(new Date(Date.UTC(today.getFullYear(), today.getMonth(), 1)));
  const before = [...series].reverse().find((p) => p.day < monthStart);
  const last = series.at(-1);
  if (!before || !last) return 0;
  return kind === 'deuda' ? before.cents - last.cents : last.cents - before.cents;
}
