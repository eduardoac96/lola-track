import { useMemo, useState } from 'react';
import { useApp } from '../../app/context';
import { custodyTotals, useCustodyFunds, useCustodyMovements } from '../../data/custody';
import {
  newId,
  useSetBalance,
  useUnsetBalance,
  type FinAccount,
  type FinItem,
  type FinMovement,
  type FinPlanPoint,
  type FinSnapshot,
} from '../../data/finance';
import { dayKey } from '../../lib/dates';
import { fmtMXN, parsePesos } from '../../lib/money';
import { Icon } from '../../ui/Icon';
import { Sheet } from '../../ui/Sheet';
import { Field, PrimaryButton, haptic, inputCls } from '../../ui/kit';
import {
  accountSeries,
  finishMonth,
  monthChange,
  monthsAhead,
  progressPct,
  realPace,
  simulatePayoff,
  type SeriesPoint,
} from './progress';

const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const fmtMonth = (day: string) => `${MONTHS[Number(day.slice(5, 7)) - 1]} ${day.slice(2, 4)}`;
const fmtDayShort = (day: string) => `${Number(day.slice(8, 10))} ${MONTHS[Number(day.slice(5, 7)) - 1]}`;

/** Paleta de deudas para la barra apilada (tonos de la marca, ordenados por tamaño). */
const STACK = ['#b5532f', '#d69a2d', '#5f7f64', '#8a6f5c', '#a3352a', '#c9a27e', '#6d8fa0', '#a89d93'];

export interface AccountProgress {
  account: FinAccount;
  series: SeriesPoint[];
  plan: SeriesPoint[];
  pace: number | null;
  paceSource: 'contrato' | 'real' | 'pagos' | null;
  finish: string | null;
  /** Meses antes (+) o después (−) de la fecha del contrato. */
  ahead: number | null;
  projection: SeriesPoint[];
  pct: number | null;
  month: number;
  lastUpdate: string | null;
  stale: boolean;
}

export function useAccountProgress(
  accounts: readonly FinAccount[],
  movements: readonly FinMovement[],
  snapshots: readonly FinSnapshot[],
  items: readonly FinItem[],
  points: readonly FinPlanPoint[],
): AccountProgress[] {
  return useMemo(() => {
    const today = new Date();
    const monthStart = dayKey(new Date(today.getFullYear(), today.getMonth(), 1));
    return accounts.map((account) => {
      const series = accountSeries(account, movements, snapshots, today);
      const plan = points
        .filter((p) => p.account_id === account.id)
        .map((p) => ({ day: p.month, cents: p.expected_cents }))
        .sort((a, b) => a.day.localeCompare(b.day));
      const real = realPace(account.kind, series, today);
      const planned = items
        .filter((i) => i.section === 'quincena' && i.account_id === account.id)
        .reduce((s, i) => s + i.amount_cents, 0);
      const sim = account.kind === 'deuda' ? simulatePayoff(account.balance_cents, account, today) : null;
      const pace = sim ? account.payment_cents : (real ?? (planned > 0 ? planned : null));
      const finish = sim
        ? sim.finish
        : finishMonth(account.kind, account.balance_cents, account.target_cents, pace, today);
      const own = snapshots.filter((s) => s.account_id === account.id).map((s) => s.taken_on);
      const lastUpdate = own.length ? own.reduce((a, b) => (a > b ? a : b)) : null;
      return {
        account,
        series,
        plan,
        pace,
        paceSource: sim ? 'contrato' : real ? 'real' : planned > 0 ? 'pagos' : null,
        finish,
        ahead: finish && account.due_on ? monthsAhead(finish, account.due_on) : null,
        projection: sim ? [{ day: dayKey(today), cents: account.balance_cents }, ...sim.schedule] : [],
        pct: progressPct(account.kind, account.balance_cents, account.start_cents, account.target_cents),
        month: monthChange(account.kind, series, today),
        lastUpdate,
        stale: account.track === 'saldo' && account.balance_cents > 0 && (!lastUpdate || lastUpdate < monthStart),
      };
    });
  }, [accounts, movements, snapshots, items, points]);
}

// ───────────────────────── Resumen

export function ProgressOverview({ rows, onUpdate }: { rows: AccountProgress[]; onUpdate: (a: FinAccount) => void }) {
  const debts = rows.filter((r) => r.account.kind === 'deuda' && r.account.balance_cents > 0);
  const goals = rows.filter((r) => r.account.kind === 'meta');
  const totalDebt = debts.reduce((s, r) => s + r.account.balance_cents, 0);
  const debtMonth = debts.reduce((s, r) => s + r.month, 0);
  const sorted = [...debts].sort((a, b) => b.account.balance_cents - a.account.balance_cents);
  const stale = rows.filter((r) => r.stale);
  const timeline = rows
    .filter((r) => r.account.kind === 'deuda' && r.account.balance_cents > 0)
    .sort((a, b) => (a.finish ?? '9999').localeCompare(b.finish ?? '9999'));

  return (
    <div className="flex flex-col gap-3">
      {stale.length > 0 && (
        <section className="flex flex-col gap-2 rounded-[18px] border border-line bg-card px-4 py-3">
          <span className="flex items-center gap-2 text-[15px] font-extrabold">
            <Icon name="bell" size={18} /> Actualiza tus saldos de este mes
          </span>
          <span className="text-[13px] font-medium text-muted">
            Copia el saldo de la app del banco, Infonavit o la agencia para que la gráfica use tus números reales.
          </span>
          <div className="flex flex-wrap gap-2">
            {stale.map((r) => (
              <button
                key={r.account.id}
                type="button"
                onClick={() => onUpdate(r.account)}
                className="h-11 rounded-full bg-soft px-4 text-[14px] font-bold text-primary-hover"
              >
                {r.account.name}
              </button>
            ))}
          </div>
        </section>
      )}

      <section className="flex flex-col gap-3 rounded-[var(--radius-hero)] bg-hero px-5 py-5 text-white">
        <span className="text-[13px] font-semibold text-on-hero">Deuda total</span>
        <span className="text-[40px] leading-none font-extrabold tracking-tight">{fmtMXN(totalDebt)}</span>
        {debtMonth !== 0 && (
          <span className="text-[13px] font-bold text-on-hero">
            {debtMonth > 0 ? `Bajó ${fmtMXN(debtMonth)} este mes` : `Subió ${fmtMXN(-debtMonth)} este mes`}
          </span>
        )}
        {totalDebt > 0 && (
          <>
            <div className="flex h-3.5 overflow-hidden rounded-full bg-white/10" aria-hidden="true">
              {sorted.map((r, i) => (
                <div
                  key={r.account.id}
                  style={{
                    width: `${(r.account.balance_cents / totalDebt) * 100}%`,
                    background: STACK[i % STACK.length],
                  }}
                />
              ))}
            </div>
            <ul className="m-0 grid list-none grid-cols-2 gap-x-3 gap-y-1 p-0">
              {sorted.map((r, i) => (
                <li
                  key={r.account.id}
                  className="flex min-w-0 items-center gap-1.5 text-[12px] font-semibold text-on-hero"
                >
                  <span className="size-2 shrink-0 rounded-full" style={{ background: STACK[i % STACK.length] }} />
                  <span className="truncate">{r.account.name}</span>
                  <span className="ml-auto shrink-0">{fmtCompact(r.account.balance_cents)}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <SavingsSummary goals={goals} />

      {timeline.length > 0 && (
        <section className="flex flex-col gap-2">
          <h3 className="m-0 text-[16px] font-extrabold">¿Cuándo termino?</h3>
          <ol className="m-0 flex list-none flex-col overflow-hidden rounded-[18px] border border-line bg-card p-0">
            {timeline.map((r, i) => (
              <li
                key={r.account.id}
                className={`flex min-h-12 items-center justify-between gap-2 px-4 py-2 ${
                  i === timeline.length - 1 ? '' : 'border-b border-line-soft'
                }`}
              >
                <span className="truncate text-[14px] font-bold">{r.account.name}</span>
                <span className="shrink-0 text-right text-[13px] font-bold">
                  {r.finish ? (
                    <span className="flex flex-col items-end">
                      <span className="text-abono">{fmtMonth(r.finish)}</span>
                      {r.ahead != null && <AheadText ahead={r.ahead} />}
                    </span>
                  ) : (
                    <span className="text-muted">
                      {r.account.track === 'saldo' ? 'Falta otro saldo' : 'Sin pagos ligados'}
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ol>
          <p className="m-0 text-[12px] font-medium text-muted">
            Con la tasa y el pago de tu contrato cuando los tienes; si no, al ritmo real de los últimos meses o con los
            pagos de tu quincena.
          </p>
        </section>
      )}
    </div>
  );
}

function SavingsSummary({ goals }: { goals: AccountProgress[] }) {
  const { hid } = useApp();
  const funds = useCustodyFunds(hid);
  const movs = useCustodyMovements(hid);
  const saved = goals.reduce((s, r) => s + r.account.balance_cents, 0);
  return (
    <section className="flex flex-col gap-3 rounded-[20px] border border-line bg-card px-4 py-4">
      <div className="flex items-baseline justify-between">
        <span className="text-[15px] font-extrabold">Ahorro</span>
        <span className="text-[22px] font-extrabold text-abono">{fmtMXN(saved)}</span>
      </div>
      {goals.map((r) => (
        <Bar
          key={r.account.id}
          label={r.account.name}
          value={r.account.balance_cents}
          of={r.account.target_cents}
          right={r.finish ? `meta ${fmtMonth(r.finish)}` : undefined}
        />
      ))}
      {(funds.data ?? []).map((f) => {
        const t = custodyTotals((movs.data ?? []).filter((m) => m.fund_id === f.id));
        return (
          <Bar
            key={f.id}
            label={f.name}
            value={t.heldCents}
            of={t.owedCents}
            right={t.missingCents > 0 ? `falta ${fmtMXN(t.missingCents)}` : 'completo'}
            tone={t.missingCents > 0 ? 'gasto' : 'abono'}
          />
        );
      })}
    </section>
  );
}

function Bar({
  label,
  value,
  of,
  right,
  tone = 'abono',
}: {
  label: string;
  value: number;
  of: number | null;
  right?: string;
  tone?: 'abono' | 'gasto';
}) {
  const p = of && of > 0 ? Math.max(0, Math.min(100, (value / of) * 100)) : 0;
  return (
    <div className="flex flex-col gap-1">
      <div className="flex justify-between gap-2 text-[13px] font-bold">
        <span className="truncate">{label}</span>
        <span className="shrink-0 text-muted">
          {fmtMXN(value)}
          {of ? ` de ${fmtMXN(of)}` : ''}
        </span>
      </div>
      <div
        className={`h-2.5 overflow-hidden rounded-full ${tone === 'gasto' ? 'bg-gasto-tint' : 'bg-track'}`}
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(p)}
      >
        <div className="h-2.5 rounded-full bg-done" style={{ width: `${p}%` }} />
      </div>
      {right && (
        <span className={`text-[12px] font-semibold ${tone === 'gasto' ? 'text-gasto' : 'text-muted'}`}>{right}</span>
      )}
    </div>
  );
}

// ───────────────────────── Tarjeta por cuenta

export function ProgressCard({
  row,
  onOpen,
  onUpdate,
}: {
  row: AccountProgress;
  onOpen: () => void;
  onUpdate: () => void;
}) {
  const { account: a, series, plan, pct, finish, month, pace, paceSource, lastUpdate } = row;
  const meta = a.kind === 'meta';
  const done = !meta && a.balance_cents === 0;
  return (
    <article className="flex flex-col gap-2 rounded-[20px] border border-line bg-card px-4 py-3.5">
      <button type="button" onClick={onOpen} className="-mx-1 flex flex-col gap-1 rounded-[12px] px-1 text-left">
        <span className="flex items-center justify-between gap-2">
          <span className="truncate text-[15px] font-bold">{a.name}</span>
          <span className={`text-[17px] font-extrabold ${meta || done ? 'text-abono' : 'text-gasto'}`}>
            {done ? 'Liquidada' : fmtMXN(a.balance_cents)}
          </span>
        </span>
        {pct != null && (
          <>
            <div
              className="h-2.5 overflow-hidden rounded-full bg-track"
              role="progressbar"
              aria-label={`Avance de ${a.name}`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(pct)}
            >
              <div className="h-2.5 rounded-full bg-done" style={{ width: `${pct}%` }} />
            </div>
            <span className="text-[12px] font-semibold text-muted">
              {meta
                ? `${Math.round(pct)}% de ${fmtMXN(a.target_cents ?? 0)}`
                : `${Math.round(pct)}% pagado de ${fmtMXN(a.start_cents ?? 0)}`}
            </span>
          </>
        )}
      </button>

      {!done && series.length >= 2 && (
        <MiniChart series={series} plan={plan} projection={row.projection} kind={a.kind} name={a.name} />
      )}

      {!done && (
        <div className="flex flex-col gap-0.5 text-[12px] font-semibold text-muted">
          {month !== 0 && (
            <span className={month > 0 ? 'text-abono' : 'text-gasto'}>
              {meta
                ? month > 0
                  ? `Subió ${fmtMXN(month)} este mes`
                  : `Bajó ${fmtMXN(-month)} este mes`
                : month > 0
                  ? `Bajó ${fmtMXN(month)} este mes`
                  : `Subió ${fmtMXN(-month)} este mes`}
            </span>
          )}
          {finish && pace && (
            <span>
              {meta ? 'Llegas a la meta en ' : 'Liquidas en '}
              <b className="text-ink">{fmtMonth(finish)}</b> · {fmtMXN(pace)}/mes{' '}
              {paceSource === 'contrato'
                ? 'con tu tasa'
                : paceSource === 'real'
                  ? 'según tu historia'
                  : 'según tus pagos'}
              {a.annual_cents ? ` + ${fmtMXN(a.annual_cents)} al año` : ''}
            </span>
          )}
          {row.ahead != null && a.due_on && (
            <span>
              Contrato: {fmtMonth(a.due_on)} · <AheadText ahead={row.ahead} />
            </span>
          )}
          {a.track === 'saldo' && (
            <span>{lastUpdate ? `Saldo real al ${fmtDayShort(lastUpdate)}` : 'Sin saldo real capturado'}</span>
          )}
        </div>
      )}

      {!done && (
        <button
          type="button"
          onClick={onUpdate}
          className="flex h-11 items-center justify-center gap-1.5 rounded-[14px] bg-soft text-[14px] font-bold text-primary-hover"
        >
          <Icon name="pencil" size={16} /> Actualizar saldo
        </button>
      )}
    </article>
  );
}

function fmtCompact(cents: number): string {
  const p = cents / 100;
  if (p >= 1_000_000) return `$${(p / 1_000_000).toFixed(p >= 10_000_000 ? 0 : 2).replace(/\.?0+$/, '')}M`;
  if (p >= 1_000) return `$${Math.round(p / 1_000)}k`;
  return fmtMXN(cents);
}

/** Línea del saldo real (sólida) y plan (punteada). SVG simple, sin dependencias. */
function MiniChart({
  series,
  plan,
  projection,
  kind,
  name,
}: {
  series: SeriesPoint[];
  plan: SeriesPoint[];
  projection: SeriesPoint[];
  kind: string;
  name: string;
}) {
  const W = 300;
  const H = 96;
  const PAD = { l: 4, r: 4, t: 8, b: 16 };
  const first = series[0]!.day;
  const lastReal = series.at(-1)!.day;
  const planIn = plan.filter((p) => p.day >= first);
  const end = [lastReal, planIn.at(-1)?.day ?? '', projection.at(-1)?.day ?? ''].sort().at(-1)!;
  const t0 = Date.parse(first);
  const t1 = Math.max(Date.parse(end), t0 + 86_400_000);
  const all = [...series, ...planIn, ...projection].map((p) => p.cents);
  const max = Math.max(...all);
  const min = projection.length ? 0 : Math.min(...all, kind === 'deuda' ? max * 0.7 : 0);
  const span = Math.max(1, max - min);
  const x = (day: string) => PAD.l + ((Date.parse(day) - t0) / (t1 - t0)) * (W - PAD.l - PAD.r);
  const y = (c: number) => PAD.t + (1 - (c - min) / span) * (H - PAD.t - PAD.b);
  const path = (pts: SeriesPoint[]) =>
    pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.day).toFixed(1)},${y(p.cents).toFixed(1)}`).join(' ');
  const last = series.at(-1)!;
  return (
    <figure className="m-0 flex flex-col gap-1">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="h-24 w-full"
        role="img"
        aria-label={`Saldo de ${name} de ${fmtMonth(first)} a hoy: ${fmtMXN(series[0]!.cents)} a ${fmtMXN(last.cents)}`}
      >
        <line x1={PAD.l} x2={W - PAD.r} y1={H - PAD.b} y2={H - PAD.b} stroke="var(--color-line)" strokeWidth="1" />
        {planIn.length > 1 && (
          <path d={path(planIn)} fill="none" stroke="var(--color-muted)" strokeWidth="1.5" strokeDasharray="4 4" />
        )}
        {projection.length > 1 && (
          <path
            d={path(projection)}
            fill="none"
            stroke="var(--color-primary)"
            strokeOpacity="0.45"
            strokeWidth="2"
            strokeDasharray="2 4"
          />
        )}
        <path
          d={path(series)}
          fill="none"
          stroke="var(--color-primary)"
          strokeWidth="2.5"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        <circle cx={x(last.day)} cy={y(last.cents)} r="4" fill="var(--color-primary)" />
        <text x={PAD.l} y={H - 2} fontSize="10" fill="var(--color-muted)">
          {fmtMonth(first)}
        </text>
        <text x={W - PAD.r} y={H - 2} fontSize="10" fill="var(--color-muted)" textAnchor="end">
          {fmtMonth(end)}
        </text>
      </svg>
      {(planIn.length > 1 || projection.length > 1) && (
        <figcaption className="flex gap-3 text-[11px] font-semibold text-muted">
          <span className="flex items-center gap-1">
            <span className="h-0.5 w-3 rounded bg-primary" /> Real
          </span>
          {projection.length > 1 && (
            <span className="flex items-center gap-1">
              <span className="w-3 border-t-2 border-dotted border-primary" /> Proyección
            </span>
          )}
          {planIn.length > 1 && (
            <span className="flex items-center gap-1">
              <span className="w-3 border-t-2 border-dashed border-muted" /> Plan
            </span>
          )}
        </figcaption>
      )}
    </figure>
  );
}

// ───────────────────────── Actualizar saldo

export function UpdateBalanceSheet({
  account,
  snapshots,
  onClose,
}: {
  account: FinAccount | null;
  snapshots: readonly FinSnapshot[];
  onClose: () => void;
}) {
  return account ? <UpdateForm key={account.id} account={account} snapshots={snapshots} onClose={onClose} /> : null;
}

function UpdateForm({
  account,
  snapshots,
  onClose,
}: {
  account: FinAccount;
  snapshots: readonly FinSnapshot[];
  onClose: () => void;
}) {
  const { hid, userId } = useApp();
  const set = useSetBalance(hid, userId);
  const unset = useUnsetBalance(hid, userId);
  const [amount, setAmount] = useState('');
  const [day, setDay] = useState(dayKey(new Date()));
  const cents = parsePesos(amount);
  const own = snapshots.filter((s) => s.account_id === account.id);
  const meta = account.kind === 'meta';

  return (
    <Sheet
      open
      onClose={onClose}
      title={`Saldo real de ${account.name}`}
      footer={
        <PrimaryButton
          disabled={cents == null}
          onClick={() => {
            if (cents == null) return;
            haptic();
            set.mutate({ id: newId(), account, balance_cents: cents, taken_on: day });
            onClose();
          }}
        >
          {cents != null ? `Guardar ${fmtMXN(cents)}` : 'Escribe el saldo'}
        </PrimaryButton>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="m-0 text-[13px] font-medium text-muted">
          En Lola: <b className="text-ink">{fmtMXN(account.balance_cents)}</b>. Copia el saldo{' '}
          {meta ? 'que llevas' : 'que debes'} según tu banco, Infonavit o la agencia.
        </p>
        <Field label={meta ? 'Llevas' : 'Debes hoy'}>
          <input
            className={inputCls}
            inputMode="decimal"
            autoFocus
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder={fmtMXN(account.balance_cents)}
          />
        </Field>
        <Field
          label="Fecha del saldo"
          hint="Puedes capturar saldos de meses pasados para que la gráfica tenga historia."
        >
          <input
            className={inputCls}
            type="date"
            value={day}
            max={dayKey(new Date())}
            onChange={(e) => setDay(e.target.value)}
          />
        </Field>
        {own.length > 0 && (
          <div className="flex flex-col gap-1">
            <span className="text-[12px] font-bold tracking-wide text-muted uppercase">Capturados</span>
            <ul className="m-0 flex list-none flex-col overflow-hidden rounded-[14px] border border-line-soft p-0">
              {own.map((s, i) => (
                <li
                  key={s.id}
                  className={`flex min-h-11 items-center justify-between gap-2 pl-3 ${
                    i === own.length - 1 ? '' : 'border-b border-line-soft'
                  }`}
                >
                  <span className="text-[14px] font-semibold">
                    {fmtDayShort(s.taken_on)} {s.taken_on.slice(0, 4)}
                  </span>
                  <span className="ml-auto text-[14px] font-extrabold">{fmtMXN(s.balance_cents)}</span>
                  <button
                    type="button"
                    aria-label={`Borrar saldo del ${s.taken_on}`}
                    onClick={() => unset.mutate(s)}
                    className="flex size-11 items-center justify-center text-muted"
                  >
                    <Icon name="trash" size={16} />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Sheet>
  );
}

function AheadText({ ahead }: { ahead: number }) {
  if (ahead === 0) return <span className="text-muted">a tiempo</span>;
  const n = Math.abs(ahead);
  const t = n >= 24 ? `${Math.round(n / 12)} años` : `${n} ${n === 1 ? 'mes' : 'meses'}`;
  return ahead > 0 ? <span className="text-abono">{t} antes</span> : <span className="text-gasto">{t} tarde</span>;
}
