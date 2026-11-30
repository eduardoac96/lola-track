import { useState } from 'react';
import { Icon } from '../../ui/Icon';
import { WishesScreen } from '../wishes/WishesScreen';
import { ItemsScreen } from '../items/ItemsScreen';

type GiftsView = 'deseos' | 'listas';
const VIEW_KEY = 'lola:giftsView';

function getView(): GiftsView {
  try {
    return localStorage.getItem(VIEW_KEY) === 'deseos' ? 'deseos' : 'listas';
  } catch {
    return 'listas';
  }
}

/**
 * Regalos: lo que cada quien quiere (Deseos) y lo que vamos a regalar (listas de regalo).
 * Recuerda la última vista por dispositivo.
 */
export function GiftsScreen() {
  const [view, setView] = useState<GiftsView>(getView);
  const change = (v: GiftsView) => {
    setView(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* modo privado */
    }
  };
  return (
    <main className="flex flex-col gap-4">
      <header className="flex items-center justify-between gap-2">
        <h1 className="m-0 text-[30px] font-bold tracking-tight">{view === 'deseos' ? 'Deseos' : 'Regalos'}</h1>
        <button
          type="button"
          onClick={() => change(view === 'deseos' ? 'listas' : 'deseos')}
          className="-mr-2 flex h-11 items-center gap-1 rounded-full px-3 text-[14px] font-bold text-primary-hover"
        >
          {view === 'deseos' ? (
            <>
              <Icon name="chevronLeft" size={16} stroke={2.6} /> Para regalar
            </>
          ) : (
            <>
              Deseos de cada quien <Icon name="chevronRight" size={16} stroke={2.6} />
            </>
          )}
        </button>
      </header>
      {view === 'deseos' ? <WishesScreen /> : <ItemsScreen scope="gift" />}
    </main>
  );
}
