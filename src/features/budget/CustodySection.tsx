import { useMemo, useState } from 'react';
import { useApp } from '../../app/context';
import {
  custodyTotals,
  useAddCustodyMovement,
  useCreateCustodyFund,
  useCustodyFunds,
  useCustodyMovements,
  useDeleteCustodyFund,
  useDeleteCustodyMovement,
  useRenameCustodyFund,
  type CustodyFund,
  type CustodyKind,
  type CustodyMovement,
} from '../../data/custody';
import { newId } from '../../data/cache';
import { fmtMXN } from '../../lib/money';
import { fmtRelative } from '../../lib/dates';
import { Icon } from '../../ui/Icon';
import { Sheet } from '../../ui/Sheet';
import { SwipeRow } from '../../ui/SwipeRow';
import { Avatar, Field, GhostButton, PrimaryButton, SwitchRow, haptic, inputCls, useToast } from '../../ui/kit';
import { AmountSheet } from './AmountSheet';

const KIND: Record<CustodyKind, { label: string; sign: 1 | -1; title: (n: string) => string; verb: string }> = {
  recibido: { label: 'Nos dio', sign: 1, title: (n) => `${n}: nos dio`, verb: 'Registrar' },
  repuesto: { label: 'Repusimos', sign: 1, title: (n) => `${n}: repusimos`, verb: 'Reponer' },
  entregado: { label: 'Le entregamos', sign: -1, title: (n) => `${n}: le entregamos`, verb: 'Entregar' },
  tomado: { label: 'Sacamos', sign: -1, title: (n) => `${n}: sacamos para otra cosa`, verb: 'Sacar' },
};

/** Guardaditos: dinero de otra persona que guardamos. Debe haber · Hay · Falta reponer. */
export function CustodySection() {
  const { hid } = useApp();
  const funds = useCustodyFunds(hid);
  const movements = useCustodyMovements(hid);
  const [creating, setCreating] = useState(false);
  const list = funds.data ?? [];

  return (
    <section className="flex flex-col gap-2.5">
      <div className="flex items-center justify-between">
        <h2 className="m-0 text-[18px] font-extrabold">Guardaditos</h2>
        <button
          type="button"
          onClick={() => setCreating(true)}
          className="-mr-2 h-11 rounded-full px-3 text-[14px] font-bold text-primary-hover"
        >
          + Guardar de alguien
        </button>
      </div>
      {list.length === 0 && funds.isSuccess && (
        <p className="m-0 text-[13px] font-medium text-muted">
          Dinero de otra persona que ustedes guardan: cuánto debe haber, cuánto hay y cuánto falta reponer.
        </p>
      )}
      {list.map((f) => (
        <FundCard key={f.id} fund={f} movs={(movements.data ?? []).filter((m) => m.fund_id === f.id)} />
      ))}
      <FundSheet open={creating} fund={null} onClose={() => setCreating(false)} />
    </section>
  );
}

function FundCard({ fund, movs }: { fund: CustodyFund; movs: CustodyMovement[] }) {
  const { hid, userId, memberById } = useApp();
  const add = useAddCustodyMovement(hid, userId);
  const del = useDeleteCustodyMovement(hid);
  const toast = useToast();
  const [mode, setMode] = useState<CustodyKind | null>(null);
  const [inAccount, setInAccount] = useState(true);
  const [editing, setEditing] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const t = useMemo(() => custodyTotals(movs), [movs]);
  const heldPct = t.owedCents > 0 ? Math.max(0, Math.min(100, (t.heldCents / t.owedCents) * 100)) : 100;
  const shown = showAll ? movs : movs.slice(0, 5);

  const open = (k: CustodyKind) => {
    setInAccount(true);
    setMode(k);
  };

  const remove = (m: CustodyMovement) => {
    haptic();
    del.mutate(m);
    toast({
      text: `Movimiento eliminado (${fmtMXN(m.amount_cents)})`,
      action: {
        label: 'Deshacer',
        run: () =>
          add.mutate({
            id: m.id,
            fund_id: m.fund_id,
            kind: m.kind as CustodyKind,
            amount_cents: m.amount_cents,
            in_account: m.in_account,
            concept: m.concept,
            created_at: m.created_at,
          }),
      },
    });
  };

  return (
    <article className="flex flex-col gap-3 rounded-[20px] border border-line bg-card px-4 py-4">
      <header className="flex items-center justify-between gap-2">
        <span className="truncate text-[15px] font-extrabold">{fund.name}</span>
        <button
          type="button"
          onClick={() => setEditing(true)}
          aria-label={`Editar o eliminar ${fund.name}`}
          className="-my-2 -mr-2 flex size-11 items-center justify-center rounded-full text-muted"
        >
          <Icon name="pencil" size={18} />
        </button>
      </header>

      <div className="flex flex-col gap-1">
        <span className="text-[12px] font-semibold text-muted">Debe haber</span>
        <span className="text-[36px] leading-none font-extrabold tracking-tight">{fmtMXN(t.owedCents)}</span>
      </div>

      <div
        className="flex h-3.5 overflow-hidden rounded-full bg-gasto-tint"
        role="progressbar"
        aria-label="Guardado de lo que debe haber"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(heldPct)}
      >
        <div className="h-3.5 bg-done transition-[width]" style={{ width: `${heldPct}%` }} />
      </div>

      <div className="flex justify-between gap-2 text-[13px] font-bold">
        <span className="text-abono">Guardado {fmtMXN(t.heldCents)}</span>
        {t.missingCents > 0 ? (
          <span className="text-gasto">Falta reponer {fmtMXN(t.missingCents)}</span>
        ) : t.extraCents > 0 ? (
          <span className="text-abono">De más {fmtMXN(t.extraCents)}</span>
        ) : (
          <span className="text-abono">Completo</span>
        )}
      </div>

      <div className="grid grid-cols-3 gap-2">
        <ActionButton tone="abono" icon="plus" label="Nos dio" onClick={() => open('recibido')} />
        <ActionButton tone="abono" icon="check" label="Repusimos" onClick={() => open('repuesto')} />
        <ActionButton tone="gasto" icon="minus" label="Le entregamos" onClick={() => open('entregado')} />
      </div>
      <button
        type="button"
        onClick={() => open('tomado')}
        className="-my-1 h-11 self-center px-3 text-[13px] font-bold text-muted underline underline-offset-2"
      >
        Sacamos de aquí para otra cosa
      </button>

      {movs.length > 0 && (
        <div className="flex flex-col gap-1">
          <span className="text-[12px] font-bold tracking-wide text-muted uppercase">Historial</span>
          <ul className="m-0 flex list-none flex-col overflow-hidden rounded-[14px] border border-line-soft p-0">
            {shown.map((m, i) => (
              <li key={m.id} className={i === shown.length - 1 ? '' : 'border-b border-line-soft'}>
                <SwipeRow
                  onDelete={() => remove(m)}
                  label={`${m.concept ?? KIND[m.kind as CustodyKind]?.label} ${fmtMXN(m.amount_cents)}`}
                >
                  <div className="flex w-full items-center gap-3 bg-card px-3 py-2.5">
                    <Avatar member={memberById(m.created_by ?? '')} size={30} />
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="truncate text-[14px] font-bold">
                        {KIND[m.kind as CustodyKind]?.label ?? m.kind}
                        {m.concept ? ` · ${m.concept}` : ''}
                      </span>
                      <span className="text-[12px] font-medium text-muted">
                        {fmtRelative(new Date(m.created_at))}
                        {m.kind === 'recibido' && !m.in_account ? ' · no se guardó' : ''}
                        {m.fin_item_id ? ' · desde Mis finanzas' : ''}
                      </span>
                    </span>
                    <span
                      className={`text-[15px] font-extrabold ${KIND[m.kind as CustodyKind]?.sign === -1 ? 'text-gasto' : 'text-abono'}`}
                    >
                      {KIND[m.kind as CustodyKind]?.sign === -1 ? '−' : '+'}
                      {fmtMXN(m.amount_cents)}
                    </span>
                  </div>
                </SwipeRow>
              </li>
            ))}
          </ul>
          {movs.length > 5 && (
            <button
              type="button"
              onClick={() => setShowAll((v) => !v)}
              className="h-11 text-[13px] font-bold text-primary-hover"
            >
              {showAll ? 'Ver menos' : `Ver todo (${movs.length})`}
            </button>
          )}
        </div>
      )}

      <AmountSheet
        mode={mode ? (KIND[mode].sign === 1 ? 'sumar' : 'restar') : null}
        budgetName={fund.name}
        title={mode ? KIND[mode].title(fund.name) : undefined}
        verb={mode ? KIND[mode].verb : undefined}
        conceptPlaceholder="Nota (opcional)"
        extra={
          mode === 'recibido' ? (
            <SwitchRow
              on={inAccount}
              onChange={setInAccount}
              title="Ya está en la cuenta"
              hint={
                inAccount ? 'Sube lo que debe haber y lo guardado.' : 'Sube lo que debe haber y lo que falta reponer.'
              }
            />
          ) : null
        }
        onClose={() => setMode(null)}
        onConfirm={({ cents, concept }) => {
          if (!mode) return;
          haptic();
          add.mutate({
            id: newId(),
            fund_id: fund.id,
            kind: mode,
            amount_cents: cents,
            in_account: mode === 'recibido' ? inAccount : true,
            concept,
          });
          setMode(null);
        }}
      />
      <FundSheet open={editing} fund={fund} onClose={() => setEditing(false)} />
    </article>
  );
}

function ActionButton({
  tone,
  icon,
  label,
  onClick,
}: {
  tone: 'abono' | 'gasto';
  icon: 'plus' | 'minus' | 'check';
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex min-h-[60px] flex-col items-center justify-center gap-1 rounded-[16px] px-1 text-[13px] leading-tight font-extrabold ${
        tone === 'abono' ? 'bg-abono-tint text-abono' : 'bg-gasto-tint text-gasto'
      }`}
    >
      <Icon name={icon} size={20} stroke={2.8} />
      {label}
    </button>
  );
}

interface FundSheetProps {
  open: boolean;
  fund: CustodyFund | null;
  onClose: () => void;
}

function FundSheet(props: FundSheetProps) {
  return props.open ? <FundForm {...props} /> : null;
}

function FundForm({ fund, onClose }: FundSheetProps) {
  const { hid } = useApp();
  const create = useCreateCustodyFund(hid);
  const rename = useRenameCustodyFund(hid);
  const remove = useDeleteCustodyFund(hid);
  const [name, setName] = useState(fund?.name ?? '');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const valid = name.trim().length > 0;

  return (
    <Sheet
      open
      onClose={onClose}
      title={fund ? 'Editar guardadito' : 'Guardar dinero de alguien'}
      footer={
        <PrimaryButton
          disabled={!valid}
          onClick={() => {
            if (fund) rename.mutate({ id: fund.id, name: name.trim() });
            else create.mutate({ id: newId(), name: name.trim() });
            onClose();
          }}
        >
          {fund ? 'Guardar' : 'Crear'}
        </PrimaryButton>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Nombre" hint={fund ? undefined : 'Luego registra con “Nos dio” cuánto les ha dado.'}>
          <input
            className={inputCls}
            maxLength={40}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Ahorro de Humberto"
          />
        </Field>
        {fund &&
          (confirmDelete ? (
            <GhostButton
              danger
              onClick={() => {
                remove.mutate(fund.id);
                onClose();
              }}
            >
              Sí, eliminar con todo su historial
            </GhostButton>
          ) : (
            <GhostButton danger onClick={() => setConfirmDelete(true)}>
              <Icon name="trash" size={18} /> Eliminar guardadito
            </GhostButton>
          ))}
      </div>
    </Sheet>
  );
}
