import { describe, expect, it } from 'vitest';
import { custodyTotals } from './custody';

const m = (kind: string, pesos: number, in_account = true) => ({ kind, amount_cents: pesos * 100, in_account });

describe('custodyTotals', () => {
  it('saldo inicial: debe haber 52k, hay 31k, falta 21k', () => {
    const t = custodyTotals([m('recibido', 52000), m('tomado', 21000)]);
    expect(t).toEqual({ owedCents: 5200000, heldCents: 3100000, missingCents: 2100000, extraCents: 0 });
  });

  it('nos dio y ya está en la cuenta: no cambia lo que falta', () => {
    const t = custodyTotals([m('recibido', 52000), m('tomado', 21000), m('recibido', 3000)]);
    expect(t.owedCents).toBe(5500000);
    expect(t.missingCents).toBe(2100000);
  });

  it('nos dio pero no lo guardamos: sube lo que falta', () => {
    const t = custodyTotals([m('recibido', 1000, false)]);
    expect(t.missingCents).toBe(100000);
    expect(t.heldCents).toBe(0);
  });

  it('reponer baja lo que falta y entregar baja ambos', () => {
    const t = custodyTotals([m('recibido', 52000), m('tomado', 21000), m('repuesto', 10000), m('entregado', 5000)]);
    expect(t).toEqual({ owedCents: 4700000, heldCents: 3600000, missingCents: 1100000, extraCents: 0 });
  });

  it('reponer de más se reporta como extra', () => {
    const t = custodyTotals([m('recibido', 100), m('repuesto', 50)]);
    expect(t.missingCents).toBe(0);
    expect(t.extraCents).toBe(5000);
  });
});
