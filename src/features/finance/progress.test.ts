import { describe, expect, it } from 'vitest';
import {
  accountSeries,
  finishMonth,
  monthChange,
  monthsAhead,
  progressPct,
  realPace,
  simulatePayoff,
} from './progress';

const today = new Date('2026-11-30T18:00:00Z');
const acc = { id: 'a', kind: 'deuda', balance_cents: 300_000_00, created_at: '2026-08-01T00:00:00Z' };

describe('accountSeries', () => {
  it('reconstruye hacia atrás con abonos y capturas que movieron el saldo', () => {
    const s = accountSeries(
      acc,
      [
        {
          account_id: 'a',
          direction: 'abono',
          amount_cents: 5_000_00,
          occurred_on: '2026-10-15',
          created_at: '2026-10-15T10:00:00Z',
        },
      ],
      [
        // captura del 1 nov: el saldo pasó de 310k a 305k
        {
          account_id: 'a',
          balance_cents: 305_000_00,
          prev_cents: 310_000_00,
          taken_on: '2026-11-01',
          created_at: '2026-11-01T10:00:00Z',
        },
        // captura del 20 nov: 305k → 300k
        {
          account_id: 'a',
          balance_cents: 300_000_00,
          prev_cents: 305_000_00,
          taken_on: '2026-11-20',
          created_at: '2026-11-20T10:00:00Z',
        },
      ],
      today,
    );
    expect(s).toEqual([
      { day: '2026-08-01', cents: 315_000_00 },
      { day: '2026-10-15', cents: 310_000_00 },
      { day: '2026-11-01', cents: 305_000_00 },
      { day: '2026-11-20', cents: 300_000_00 },
      { day: '2026-11-30', cents: 300_000_00 },
    ]);
  });

  it('las capturas históricas cuentan como puntos absolutos', () => {
    const s = accountSeries(
      { ...acc, created_at: '2026-11-30T00:00:00Z' },
      [],
      [
        {
          account_id: 'a',
          balance_cents: 340_000_00,
          prev_cents: null,
          taken_on: '2026-06-30',
          created_at: '2026-11-30T10:00:00Z',
        },
      ],
      today,
    );
    expect(s[0]).toEqual({ day: '2026-06-30', cents: 340_000_00 });
    expect(s.at(-1)).toEqual({ day: '2026-11-30', cents: 300_000_00 });
  });
});

describe('ritmo y fechas', () => {
  const series = [
    { day: '2026-06-30', cents: 340_000_00 },
    { day: '2026-11-30', cents: 300_000_00 },
  ];
  it('realPace mensualiza el cambio real', () => {
    const p = realPace('deuda', series, today)!;
    expect(p).toBeGreaterThan(7_900_00);
    expect(p).toBeLessThan(8_100_00);
  });
  it('sin historia suficiente no inventa ritmo', () => {
    expect(realPace('deuda', [{ day: '2026-11-30', cents: 1 }], today)).toBeNull();
  });
  it('finishMonth calcula el mes de liquidación', () => {
    expect(finishMonth('deuda', 300_000_00, null, 10_000_00, today)).toBe('2029-05-01');
    expect(finishMonth('meta', 10_000_00, 30_000_00, 5_000_00, today)).toBe('2027-03-01');
    expect(finishMonth('deuda', 100, null, null, today)).toBeNull();
  });
  it('progressPct y monthChange', () => {
    expect(progressPct('deuda', 300_000_00, 400_000_00, null)).toBe(25);
    expect(progressPct('meta', 15_000_00, null, 30_000_00)).toBe(50);
    expect(progressPct('deuda', 1, null, null)).toBeNull();
    expect(
      monthChange(
        'deuda',
        [
          { day: '2026-10-31', cents: 310_000_00 },
          { day: '2026-11-30', cents: 300_000_00 },
        ],
        today,
      ),
    ).toBe(10_000_00);
  });
});

describe('simulatePayoff', () => {
  const nov = new Date('2026-11-30T18:00:00Z');
  it('camioneta Inbursa: 1.1925 % mensual, $8,684.80 → nov 2030 (48 pagos)', () => {
    const s = simulatePayoff(
      313_914_21,
      { rate_bp: 11925, payment_cents: 868_480, annual_cents: null, annual_month: null },
      nov,
    )!;
    expect(s.months).toBe(48);
    expect(s.finish).toBe('2030-11-01');
    expect(monthsAhead(s.finish, '2031-12-31')).toBe(13);
  });
  it('terreno sin intereses con anualidad de diciembre → abr 2030', () => {
    const s = simulatePayoff(
      171_000_00,
      { rate_bp: 0, payment_cents: 3_000_00, annual_cents: 12_000_00, annual_month: 12 },
      nov,
    )!;
    expect(s.finish).toBe('2030-04-01');
  });
  it('si el pago no cubre intereses no proyecta', () => {
    expect(
      simulatePayoff(
        1_000_000_00,
        { rate_bp: 10000, payment_cents: 5_000_00, annual_cents: null, annual_month: null },
        nov,
      ),
    ).toBeNull();
  });
});
