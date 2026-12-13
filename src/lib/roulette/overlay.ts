import { usePollStore } from "@/store/usePollStore";
import { nextOverlaySeq } from "@/lib/overlaySeq";
import { RouletteEntry, ListLayoutKey } from "./engine";

export interface RouletteSpinOptions {
  durationMs: number;
  layout: ListLayoutKey;
  scale: number;
  // Shown under the list in the "completa" layout (e.g. "30 participantes" / "12 itens") —
  // localized on the dashboard side, since the overlay page itself has no i18n.
  footerText: string;
  // Tag over the winner's name in the big "destaque do vencedor" card, also pre-localized.
  winnerTag: string;
  // Shown in the highlight while the list has no entries yet — e.g. "Digite !sorteio no chat
  // pra participar!" during an open chat giveaway with nobody in it. Empty string hides it.
  emptyText: string;
  showWinnerCard: boolean;
  soundEnabled: boolean;
  // 0-100, matches the "Personalizar sorteio" slider — converted to the 0-1 gain the synthesized sounds
  // use on the overlay side (see overlay.rs's playTick/playWinSound).
  soundVolume: number;
}

function sendRouletteSpin(
  title: string,
  entries: RouletteEntry[],
  winnerId: string | null,
  spinId: number,
  options: RouletteSpinOptions
) {
  const send = usePollStore.getState().onOverlayUpdate;
  send?.(
    JSON.stringify({
      type: "roulette_spin",
      data: {
        title,
        // platforms: the overlay draws each participant's brand mark(s) before the name
        entries: entries.map((e) => ({ id: e.id, label: e.label, weight: e.weight, platforms: e.platforms })),
        winnerId,
        spinId,
        ...options,
      },
      seq: nextOverlaySeq(),
    })
  );
}

// Mirrors the dashboard's poll_update/poll_cleared broadcast pattern (see usePollStore's
// startPoll/clearCurrentPoll) but bypasses the store since roulette state is UI-local — this
// just reuses the same onOverlayUpdate → Tauri `update_overlay` → WS channel the poll already
// broadcasts on, so the OBS overlay (src-tauri/src/overlay.rs) can render the draw live. The
// layout/duration/size are sent every time (not just configured once) so the overlay always
// renders with the exact same "Personalizar sorteio" choices as the dashboard.
export function broadcastRouletteSpin(
  title: string,
  entries: RouletteEntry[],
  winnerId: string,
  spinId: number,
  options: RouletteSpinOptions
) {
  sendRouletteSpin(title, entries, winnerId, spinId, options);
}

// Static "here's who/what's in the running" view of the list — spinId 0 and no winnerId means
// neither renderer (RouletteList.tsx nor overlay.rs) ever treats it as a spin to animate, so
// this just keeps the overlay's entries/layout in sync with what's being set up, live, while
// the streamer is still typing a keyword or pasting a list — before the first real draw.
export function broadcastRoulettePreview(title: string, entries: RouletteEntry[], options: RouletteSpinOptions) {
  sendRouletteSpin(title, entries, null, 0, options);
}

export function broadcastRouletteClear() {
  const send = usePollStore.getState().onOverlayUpdate;
  send?.(JSON.stringify({ type: "roulette_cleared", data: null, seq: nextOverlaySeq() }));
}
