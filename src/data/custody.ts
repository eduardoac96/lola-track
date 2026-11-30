import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import type { Tables } from '../lib/database.types';
import { keys, removeFromList, restore, snapshot, upsertInList } from './cache';

/** Guardaditos: dinero de otra persona que el hogar guarda (p. ej. el ahorro de Humberto). */
export type CustodyFund = Tables<'custody_funds'>;
export type CustodyMovement = Tables<'custody_movements'>;
export type CustodyKind = 'recibido' | 'repuesto' | 'tomado' | 'entregado';

export interface CustodyTotals {
  /** Lo que debería haber (todo lo que nos dio menos lo que ya le entregamos). */
  owedCents: number;
  /** Lo que de verdad está guardado en la cuenta. */
  heldCents: number;
  /** Lo que le debemos (nunca negativo). */
  missingCents: number;
  /** Lo guardado de más (si repusimos de más). */
  extraCents: number;
}

/** Pura y probada: misma fórmula que la vista `custody_balances`. */
export function custodyTotals(
  movs: ReadonlyArray<Pick<CustodyMovement, 'kind' | 'amount_cents' | 'in_account'>>,
): CustodyTotals {
  let owed = 0;
  let held = 0;
  for (const m of movs) {
    const a = m.amount_cents;
    switch (m.kind) {
      case 'recibido':
        owed += a;
        if (m.in_account) held += a;
        break;
      case 'repuesto':
        held += a;
        break;
      case 'tomado':
        held -= a;
        break;
      case 'entregado':
        owed -= a;
        held -= a;
        break;
    }
  }
  return {
    owedCents: owed,
    heldCents: held,
    missingCents: Math.max(0, owed - held),
    extraCents: Math.max(0, held - owed),
  };
}

export function useCustodyFunds(hid: string) {
  return useQuery({
    queryKey: keys.custodyFunds(hid),
    queryFn: async (): Promise<CustodyFund[]> => {
      const { data, error } = await supabase().from('custody_funds').select('*').eq('household_id', hid).order('sort');
      if (error) throw error;
      return data ?? [];
    },
  });
}

export function useCustodyMovements(hid: string) {
  return useQuery({
    queryKey: keys.custodyMovements(hid),
    queryFn: async (): Promise<CustodyMovement[]> => {
      const { data, error } = await supabase()
        .from('custody_movements')
        .select('*')
        .eq('household_id', hid)
        .order('created_at', { ascending: false })
        .limit(1000);
      if (error) throw error;
      return data ?? [];
    },
  });
}

export function useAddCustodyMovement(hid: string, userId: string) {
  const qc = useQueryClient();
  const key = keys.custodyMovements(hid);
  return useMutation({
    mutationFn: async (m: {
      id: string;
      fund_id: string;
      kind: CustodyKind;
      amount_cents: number;
      in_account?: boolean;
      concept: string | null;
      created_at?: string;
    }) => {
      const { data, error } = await supabase()
        .from('custody_movements')
        .insert({ in_account: true, ...m, household_id: hid })
        .select()
        .single();
      if (error) throw error;
      return data;
    },
    onMutate: async (m) => {
      const snap = await snapshot<CustodyMovement[]>(qc, key);
      upsertInList<CustodyMovement>(qc, key, {
        household_id: hid,
        created_by: userId,
        created_at: new Date().toISOString(),
        in_account: true,
        fin_item_id: null,
        period: null,
        ...m,
      });
      return snap;
    },
    onError: (_e, _v, snap) => restore(qc, snap),
    onSuccess: (row) => upsertInList(qc, key, row),
  });
}

export function useDeleteCustodyMovement(hid: string) {
  const qc = useQueryClient();
  const key = keys.custodyMovements(hid);
  return useMutation({
    mutationFn: async (m: CustodyMovement) => {
      const { error } = await supabase().from('custody_movements').delete().eq('id', m.id);
      if (error) throw error;
    },
    onMutate: async (m) => {
      const snap = await snapshot<CustodyMovement[]>(qc, key);
      removeFromList(qc, key, m.id);
      return snap;
    },
    onError: (_e, _v, snap) => restore(qc, snap),
  });
}

export function useCreateCustodyFund(hid: string) {
  const qc = useQueryClient();
  const key = keys.custodyFunds(hid);
  return useMutation({
    mutationFn: async (f: { id: string; name: string }) => {
      const { data, error } = await supabase()
        .from('custody_funds')
        .insert({ ...f, household_id: hid })
        .select()
        .single();
      if (error) throw error;
      return data;
    },
    onMutate: async (f) => {
      const snap = await snapshot<CustodyFund[]>(qc, key);
      upsertInList<CustodyFund>(
        qc,
        key,
        { ...f, household_id: hid, sort: Date.now(), created_at: new Date().toISOString() },
        false,
      );
      return snap;
    },
    onError: (_e, _v, snap) => restore(qc, snap),
    onSuccess: (row) => upsertInList(qc, key, row, false),
  });
}

export function useRenameCustodyFund(hid: string) {
  const qc = useQueryClient();
  const key = keys.custodyFunds(hid);
  return useMutation({
    mutationFn: async (v: { id: string; name: string }) => {
      const { error } = await supabase().from('custody_funds').update({ name: v.name }).eq('id', v.id);
      if (error) throw error;
    },
    onMutate: async (v) => {
      const snap = await snapshot<CustodyFund[]>(qc, key);
      qc.setQueryData<CustodyFund[]>(key, (prev) => prev?.map((f) => (f.id === v.id ? { ...f, name: v.name } : f)));
      return snap;
    },
    onError: (_e, _v, snap) => restore(qc, snap),
  });
}

export function useDeleteCustodyFund(hid: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase().from('custody_funds').delete().eq('id', id);
      if (error) throw error;
    },
    onMutate: async (id) => {
      const a = await snapshot<CustodyFund[]>(qc, keys.custodyFunds(hid));
      const b = await snapshot<CustodyMovement[]>(qc, keys.custodyMovements(hid));
      removeFromList(qc, keys.custodyFunds(hid), id);
      qc.setQueryData<CustodyMovement[]>(keys.custodyMovements(hid), (prev) => prev?.filter((m) => m.fund_id !== id));
      return [a, b] as const;
    },
    onError: (_e, _v, snaps) => snaps?.forEach((s) => restore(qc, s)),
  });
}
