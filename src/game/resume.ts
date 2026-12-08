import type { ClassicSession } from './classic/types';
import type { TorpedoSession } from './torpedo/types';
import type { SavedGame } from './store';

/**
 * A félbehagyott játék a **mostani** megjelenítési beállításokkal folytatódik.
 *
 * A mentés a tegnapi állapot: ha a tanár azóta bekapcsolta a körönkénti
 * eredményt (vagy kikapcsolta), a mentett játék erről nem tud, és a bejelölt
 * kapcsoló némán hatástalan maradna. A játék menetét nem érintő beállításokat
 * ezért a folytatáskor a mostani felületről vesszük.
 */
export function resumedClassicSession(
  saved: SavedGame,
  display: { roundResults?: boolean; showCounts?: boolean },
): ClassicSession {
  const session = saved.session as ClassicSession;
  return {
    ...session,
    settings: {
      ...session.settings,
      roundResults: !!display.roundResults,
      showCounts: !!display.showCounts,
    },
  };
}

export function resumedTorpedoSession(saved: SavedGame): TorpedoSession {
  return saved.session as TorpedoSession;
}
