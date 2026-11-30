import { useEffect, useState } from 'react';
import { useApp } from '../../app/context';
import { friendlyError } from '../../data/household';
import { enablePush, getPushState, type PushState } from '../../lib/push';
import { Icon } from '../../ui/Icon';

const HIDE_KEY = 'lola:pushBannerHidden';

function hidden(): boolean {
  try {
    return localStorage.getItem(HIDE_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * Invita a activar los avisos (urgentes 8/13/19, citas, regalos) mientras este dispositivo no esté suscrito.
 * En iPhone primero hay que abrir Lola desde la pantalla de inicio.
 */
export function PushBanner() {
  const { hid } = useApp();
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [closed, setClosed] = useState(hidden);

  useEffect(() => {
    getPushState()
      .then(setState)
      .catch(() => setState('unsupported'));
  }, []);

  if (closed || (state !== 'off' && state !== 'needs-install')) return null;

  const close = () => {
    setClosed(true);
    try {
      localStorage.setItem(HIDE_KEY, '1');
    } catch {
      /* modo privado */
    }
  };

  const enable = async () => {
    setBusy(true);
    setError(null);
    try {
      setState(await enablePush(hid));
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="flex flex-col gap-2 rounded-[18px] border border-line bg-card px-4 py-3">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full bg-soft text-primary-hover">
          <Icon name="bell" size={18} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-[15px] font-extrabold">Activa los avisos</span>
          <span className="text-[13px] font-medium text-muted">
            {state === 'needs-install'
              ? 'En iPhone: Compartir → "Agregar a pantalla de inicio", abre Lola desde ahí y vuelve a esta tarjeta.'
              : 'Te avisamos de lo urgente (8, 13 y 19 h) y de tus citas.'}
          </span>
        </span>
        <button
          type="button"
          onClick={close}
          aria-label="Ocultar aviso"
          className="-mt-1 -mr-2 flex size-11 shrink-0 items-center justify-center rounded-full text-muted"
        >
          <Icon name="close" size={18} />
        </button>
      </div>
      {state === 'off' && (
        <button
          type="button"
          disabled={busy}
          onClick={enable}
          className="h-11 rounded-[14px] bg-primary text-[15px] font-extrabold text-white disabled:bg-disabled"
        >
          {busy ? 'Un momento…' : 'Activar en este dispositivo'}
        </button>
      )}
      {error && <p className="m-0 text-[13px] font-semibold text-gasto">{error}</p>}
    </section>
  );
}
