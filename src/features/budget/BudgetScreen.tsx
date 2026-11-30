import { useEffect, useMemo, useState } from 'react';
import { useApp } from '../../app/context';
import {
  getLastBudget,
  setLastBudget,
  useAddMovement,
  useBalances,
  useCreateBudget,
  useDeleteMovement,
  useMovements,
  type Balance,
  type Movement,
} from '../../data/budgets';
import { newId } from '../../data/cache';
import { fmtMXN, parsePesos } from '../../lib/money';
import { fmtRelative } from '../../lib/dates';
import { Sheet } from '../../ui/Sheet';
import { SwipeRow } from '../../ui/SwipeRow';
import { BudgetEditSheet, MovementSheet } from './BudgetSheets';
import { Icon } from '../../ui/Icon';
import { Avatar, EmptyCard, Field, PrimaryButton, Spinner, haptic, inputCls, useToast } from '../../ui/kit';
import { useLists, type List } from '../../data/lists';
import { useItems } from '../../data/items';
import { useNavigate } from 'react-router';
import { useSelectedList } from '../items/selectedList';
import { isDone } from '../items/select';
import { AmountSheet, type AmountMode } from './AmountSheet';
import { CustodySection } from './CustodySection';

/** Presupuesto del hogar: bolsas compartidas. Las listas con presupuesto descuentan de una bolsa. */
export function BudgetScreen() {
  return (
    <main className="flex flex-col gap-4">
      <h1 className="m-0 text-[30px] font-bold tracking-tight">Dinero</h1>
      <HouseholdBudget />
      <CustodySection />
    </main>
  );
}

function HouseholdBudget() {
  const { hid, userId, memberById } = useApp();
  const balances = useBalances(hid);
  const movements = useMovements(hid);
  const add = useAddMovement(hid, userId);
  const del = useDeleteMovement(hid);
  const toast = useToast();
  const [selected, setSelected] = useState<string | null>(getLastBudget());
  const [mode, setMode] = useState<AmountMode | null>(null);
  const [creating, setCreating] = useState(false);
  const [editingBudget, setEditingBudget] = useState<Balance | null>(null);
  const [editingMov, setEditingMov] = useState<Movement | null>(null);
  const [allMovs, setAllMovs] = useState(false);
  const lists = useLists(hid);
  const items = useItems(hid);
  const navigate = useNavigate();
  const [, openTaskList] = useSelectedList(hid, 'list');
  const [, openGiftList] = useSelectedList(hid, 'gift');

  const list = balances.data ?? [];
  const current = list.find((b) => b.budget_id === selected) ?? list[0];
  const movs = useMemo(
    () => (movements.data ?? []).filter((m) => m.budget_id === current?.budget_id),
    [movements.data, current?.budget_id],
  );

  useEffect(() => {
    if (current) setLastBudget(current.budget_id);
  }, [current?.budget_id]); // eslint-disable-line react-hooks/exhaustive-deps

  const remove = (m: Movement) => {
    haptic();
    del.mutate(m);
    toast({
      text: `Movimiento eliminado (${fmtMXN(m.amount_cents, 'always')})`,
      action: {
        label: 'Deshacer',
        run: () =>
          add.mutate({
            id: m.id,
            budget_id: m.budget_id,
            amount_cents: m.amount_cents,
            concept: m.concept,
            created_at: m.created_at,
          }),
      },
    });
  };

  // Listas que descuentan de esta bolsa y lo que aún planean gastar (compras sin hacer).
  const linked = (lists.data ?? []).filter((l) => !l.archived_at && l.budget_id === current?.budget_id);
  const linkedIds = new Set(linked.map((l) => l.id));
  const planned = (items.data ?? []).reduce(
    (sum, i) =>
      i.list_id && linkedIds.has(i.list_id) && i.type === 'compra' && !isDone(i)
        ? sum + (i.price_estimated_cents ?? 0)
        : sum,
    0,
  );
  const free = (current?.available_cents ?? 0) - planned;
  const goToList = (l: List) => {
    if (l.is_gift) {
      openGiftList(l.id);
      try {
        localStorage.setItem('lola:giftsView', 'listas');
      } catch {
        /* modo privado */
      }
      navigate('/regalos');
    } else {
      openTaskList(l.id);
      navigate('/pendientes');
    }
  };
  const plannedPct = current && current.added_cents > 0 ? Math.min(100, (planned / current.added_cents) * 100) : 0;

  const spentPct =
    current && current.added_cents > 0 ? Math.min(100, (current.spent_cents / current.added_cents) * 100) : 0;
  const negative = (current?.available_cents ?? 0) < 0;

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-col gap-3">
        <div role="radiogroup" aria-label="Bolsas" className="-mx-5 flex gap-2 overflow-x-auto px-5 pb-1">
          {list.map((b) => {
            const on = b.budget_id === current?.budget_id;
            return (
              <button
                key={b.budget_id}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => setSelected(b.budget_id)}
                className={`h-10 shrink-0 rounded-full border-2 px-4 text-[14px] font-bold ${
                  on ? 'border-primary bg-primary text-white' : 'border-line bg-card text-ink'
                }`}
              >
                {b.name}
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setCreating(true)}
            className="h-10 shrink-0 rounded-full border-2 border-dashed border-dashed px-3.5 text-[14px] font-bold text-primary-hover"
          >
            + Nueva bolsa
          </button>
        </div>
      </header>

      {balances.isLoading && <Spinner />}
      {balances.isSuccess && list.length === 0 && (
        <EmptyCard>Sin bolsas. Crea una con “+ Nueva bolsa” para llevar el presupuesto.</EmptyCard>
      )}
      {current && (
        <div className="contents md:grid md:grid-cols-2 md:items-start md:gap-x-10">
          <div className="contents md:flex md:flex-col md:gap-4">
            <section className="flex flex-col gap-3 rounded-[var(--radius-hero)] bg-hero px-5 py-5 text-white">
              <span className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-semibold text-on-hero">Disponible en {current.name}</span>
                <button
                  type="button"
                  onClick={() => setEditingBudget(current)}
                  aria-label={`Editar o eliminar la bolsa ${current.name}`}
                  className="-my-2 -mr-2 flex size-11 items-center justify-center rounded-full text-on-hero"
                >
                  <Icon name="pencil" size={18} />
                </button>
              </span>
              <span
                className={`text-[44px] leading-none font-extrabold tracking-tight ${negative ? 'text-[#FF9A87]' : ''}`}
              >
                {fmtMXN(current.available_cents)}
              </span>
              <div
                className="h-3 overflow-hidden rounded-full bg-white/15"
                role="progressbar"
                aria-label="Gastado del total aportado"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(spentPct)}
              >
                <div className="flex h-3">
                  <div className="h-3 bg-prio-pronto transition-[width]" style={{ width: `${spentPct}%` }} />
                  <div
                    className="h-3 bg-prio-pronto opacity-40 transition-[width]"
                    style={{ width: `${Math.min(plannedPct, 100 - spentPct)}%` }}
                  />
                </div>
              </div>
              <div className="flex justify-between text-[12px] font-semibold text-on-hero">
                <span>Gastado {fmtMXN(current.spent_cents)}</span>
                <span>Aportado {fmtMXN(current.added_cents)}</span>
              </div>
              {linked.length > 0 && (
                <div className="flex flex-col gap-2 border-t border-white/15 pt-3">
                  <div className="flex justify-between text-[12px] font-semibold text-on-hero">
                    <span>Planeado en listas {fmtMXN(planned)}</span>
                    <span className={free < 0 ? 'font-extrabold text-[#FF9A87]' : 'font-extrabold text-white'}>
                      {free < 0 ? `Te pasas ${fmtMXN(-free)}` : `Libre ${fmtMXN(free)}`}
                    </span>
                  </div>
                  <div className="-mx-1 flex flex-wrap gap-1.5">
                    {linked.map((l) => (
                      <button
                        key={l.id}
                        type="button"
                        onClick={() => goToList(l)}
                        className="flex h-11 items-center gap-1 rounded-full bg-white/10 px-3 text-[13px] font-bold text-white"
                      >
                        {l.is_gift && <Icon name="gift" size={14} />}
                        <span className="max-w-[160px] truncate">{l.name}</span>
                        <Icon name="chevronRight" size={14} stroke={2.6} />
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </section>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setMode('restar')}
                className="flex h-[68px] items-center justify-center gap-2.5 rounded-[20px] bg-gasto-tint text-[18px] font-extrabold text-gasto"
              >
                <Icon name="minus" size={26} stroke={2.8} /> Gasté
              </button>
              <button
                type="button"
                onClick={() => setMode('sumar')}
                className="flex h-[68px] items-center justify-center gap-2.5 rounded-[20px] bg-abono-tint text-[18px] font-extrabold text-abono"
              >
                <Icon name="plus" size={26} stroke={2.8} /> Agregué
              </button>
            </div>
          </div>

          <section className="flex flex-col gap-2">
            <h2 className="m-0 mt-1 text-[18px] font-extrabold md:mt-0">Movimientos</h2>
            {movs.length === 0 ? (
              <EmptyCard>Sin movimientos todavía.</EmptyCard>
            ) : (
              <ul className="m-0 flex list-none flex-col overflow-hidden rounded-[20px] border border-line bg-card p-0">
                {(allMovs ? movs : movs.slice(0, 4)).map((m, i, shown) => (
                  <MovementRow
                    key={m.id}
                    m={m}
                    last={i === shown.length - 1}
                    who={memberById(m.created_by)}
                    onDelete={() => remove(m)}
                    onOpen={() => setEditingMov(m)}
                  />
                ))}
              </ul>
            )}
            {movs.length > 4 && (
              <button
                type="button"
                onClick={() => setAllMovs((v) => !v)}
                className="h-11 text-[14px] font-bold text-primary-hover"
              >
                {allMovs ? 'Ver menos' : `Ver todos (${movs.length})`}
              </button>
            )}
            {allMovs && movs.length > 0 && (
              <p className="m-0 text-center text-[12px] font-medium text-muted">
                Toca un movimiento para editarlo · desliza a la izquierda para eliminar.
              </p>
            )}
          </section>
        </div>
      )}

      <AmountSheet
        mode={mode}
        budgetName={current?.name ?? ''}
        onClose={() => setMode(null)}
        onConfirm={({ cents, concept }) => {
          if (!current) return;
          haptic();
          add.mutate({
            id: newId(),
            budget_id: current.budget_id,
            amount_cents: mode === 'restar' ? -cents : cents,
            concept: concept ?? (mode === 'restar' ? 'Gasto' : 'Abono'),
          });
          setMode(null);
        }}
      />
      <BudgetEditSheet budget={editingBudget} onClose={() => setEditingBudget(null)} />
      <MovementSheet movement={editingMov} onClose={() => setEditingMov(null)} onDelete={remove} />
      <NewBudgetSheet
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={(id) => {
          setSelected(id);
          setCreating(false);
        }}
      />
    </div>
  );
}

function MovementRow({
  m,
  last,
  who,
  onDelete,
  onOpen,
}: {
  m: Movement;
  last: boolean;
  who: ReturnType<ReturnType<typeof useApp>['memberById']>;
  onDelete: () => void;
  onOpen: () => void;
}) {
  const neg = m.amount_cents < 0;
  return (
    <li className={last ? '' : 'border-b border-line-soft'}>
      <SwipeRow onDelete={onDelete} label={`${m.concept ?? 'Movimiento'} ${fmtMXN(m.amount_cents, 'always')}`}>
        <button type="button" onClick={onOpen} className="flex w-full items-center gap-3 bg-card px-3.5 py-3 text-left">
          <Avatar member={who} />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="truncate text-[15px] font-bold">{m.concept ?? (neg ? 'Gasto' : 'Abono')}</span>
            <span className="text-[12px] font-medium text-muted">{fmtRelative(new Date(m.created_at))}</span>
          </span>
          <span className={`text-[16px] font-extrabold ${neg ? 'text-gasto' : 'text-abono'}`}>
            {fmtMXN(m.amount_cents, 'always')}
          </span>
        </button>
      </SwipeRow>
    </li>
  );
}

interface NewBudgetProps {
  open: boolean;
  onClose: () => void;
  onCreated: (id: string) => void;
}

function NewBudgetSheet(props: NewBudgetProps) {
  return props.open ? <NewBudgetForm {...props} /> : null;
}

function NewBudgetForm({ open, onClose, onCreated }: NewBudgetProps) {
  const { hid } = useApp();
  const create = useCreateBudget(hid);
  const [name, setName] = useState('');
  const [initial, setInitial] = useState('');
  const cents = parsePesos(initial);
  const valid = name.trim().length > 0 && (initial === '' || cents != null);

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Nueva bolsa"
      footer={
        <PrimaryButton
          disabled={!valid || create.isPending}
          onClick={async () => {
            const id = await create.mutateAsync({ name: name.trim(), initialCents: cents ?? 0 });
            onCreated(id);
          }}
        >
          {create.isPending ? 'Creando…' : 'Crear bolsa'}
        </PrimaryButton>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Nombre">
          <input
            className={inputCls}
            maxLength={40}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Bebé, Arreglos casa…"
          />
        </Field>
        <Field label="Monto inicial (opcional)">
          <input
            className={inputCls}
            inputMode="decimal"
            value={initial}
            onChange={(e) => setInitial(e.target.value)}
            placeholder="$0"
          />
        </Field>
        {create.error && <p className="m-0 text-[13px] font-semibold text-gasto">No se pudo crear la bolsa.</p>}
      </div>
    </Sheet>
  );
}
