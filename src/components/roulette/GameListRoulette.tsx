"use client";

import { useEffect, useMemo, useState } from "react";
import { Gamepad2, Play, RotateCcw, EyeOff, Shuffle } from "lucide-react";
import { useTranslation } from "@/lib/i18n/useTranslation";
import { Toggle } from "@/components/ui/Toggle";
import { announceInChat } from "@/lib/chat/announcer";
import { RouletteList } from "./RouletteList";
import { OverlayTitleField } from "./OverlayTitleField";
import { SavedPresets } from "./SavedPresets";
import { usePollStore } from "@/store/usePollStore";
import { GiveawayPreset } from "@/lib/roulette/saved";
import {
  newSpinId,
  buildEntriesFromList,
  pickWeightedWinner,
  shuffleEntries,
  RouletteEntry,
  ListLayoutKey,
} from "@/lib/roulette/engine";
import {
  broadcastRouletteSpin,
  broadcastRoulettePreview,
  broadcastRouletteClear,
  RouletteSpinOptions,
} from "@/lib/roulette/overlay";

interface GameListRouletteProps {
  active: boolean; // this mode's tab is the one on screen (both stay mounted)
  sendToOverlay: boolean;
  layout: ListLayoutKey;
  scale: number;
  showWinnerCard: boolean;
  soundEnabled: boolean;
  soundVolume: number;
  spinDurationMs: number; // reel animation length ("Duração da animação")
  customTitle: string;
  onCustomTitleChange: (title: string) => void;
}

export function GameListRoulette({
  active,
  sendToOverlay,
  layout,
  scale,
  showWinnerCard,
  soundEnabled,
  soundVolume,
  spinDurationMs,
  customTitle,
  onCustomTitleChange,
}: GameListRouletteProps) {
  const { t } = useTranslation();

  const [text, setText] = useState("");
  const [removedIds, setRemovedIds] = useState<string[]>([]);
  const [excludeWinner, setExcludeWinner] = useState(true);
  const [spinId, setSpinId] = useState(0);
  const [spinning, setSpinning] = useState(false);
  const [winnerId, setWinnerId] = useState<string | null>(null);
  const [winner, setWinner] = useState<RouletteEntry | null>(null);
  // Snapshot of the list the last draw ran on — shown while it animates and while its result is
  // on screen, so removing the winner afterwards doesn't shift the list under the highlight.
  const [spinEntries, setSpinEntries] = useState<RouletteEntry[]>([]);

  const allEntries = useMemo(() => buildEntriesFromList(text.split("\n")), [text]);
  const entries = useMemo(() => allEntries.filter((e) => !removedIds.includes(e.id)), [allEntries, removedIds]);
  const showingDraw = spinning || winner !== null;
  const displayEntries = showingDraw ? spinEntries : entries;
  const defaultTitle = t("roulette.modoLista");
  const overlayTitle = customTitle.trim() || defaultTitle;
  const footerFor = (count: number) => (count > 0 ? t("roulette.lista.itensContagem", { n: count }) : "");
  const overlayOptionsFor = (count: number): RouletteSpinOptions => ({
    durationMs: spinDurationMs,
    layout,
    scale,
    footerText: footerFor(count),
    winnerTag: t("roulette.vencedor"),
    emptyText: "",
    showWinnerCard,
    soundEnabled,
    soundVolume,
  });

  // Hides the overlay's roulette box on navigating away — it's meant to appear only while this
  // screen is actively driving a spin, not linger in OBS after the streamer moves on.
  useEffect(() => broadcastRouletteClear, []);

  // Keeps the overlay's list live while the streamer is still pasting/editing it — not just
  // frozen/blank until the first draw. spinId 0 (see broadcastRoulettePreview) means neither
  // renderer treats this as a draw to animate. Skipped while a winner is showing: "remover item
  // sorteado" changes `entries` right after a draw ends (by excluding the winner), which would
  // otherwise re-fire this and stomp the just-revealed result back to a plain preview.
  useEffect(() => {
    if (!active || !sendToOverlay || spinning || winner) return;
    if (entries.length === 0) {
      broadcastRouletteClear();
      return;
    }
    broadcastRoulettePreview(overlayTitle, entries, overlayOptionsFor(entries.length));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- overlayOptionsFor only reads the values listed
  }, [active, entries, sendToOverlay, spinning, winner, overlayTitle, layout, scale, showWinnerCard, soundEnabled, soundVolume, t]);

  function handleSpin() {
    if (entries.length < 2 || spinning) return;
    const picked = pickWeightedWinner(entries);
    const nextSpinId = newSpinId();
    setSpinEntries(entries);
    setWinner(null);
    setWinnerId(picked.id);
    setSpinning(true);
    setSpinId(nextSpinId);
    if (sendToOverlay) {
      broadcastRouletteSpin(overlayTitle, entries, picked.id, nextSpinId, overlayOptionsFor(entries.length));
    }
  }

  function handleSpinEnd() {
    setSpinning(false);
    const picked = spinEntries.find((e) => e.id === winnerId) ?? null;
    setWinner(picked);
    if (picked && excludeWinner) setRemovedIds((prev) => [...prev, picked.id]);
    // Announced at the reveal, not when the item is picked, so chat doesn't spoil the draw.
    if (picked) {
      announceInChat(t("announce.listaSorteado", { winner: picked.label }));
      usePollStore.getState().addGiveawayRecord({
        mode: "lista",
        title: overlayTitle,
        timestamp: Date.now(),
        winner: { id: picked.id, label: picked.label, weight: picked.weight, platforms: [] },
        participants: spinEntries.map((e) => ({ id: e.id, label: e.label, weight: e.weight, platforms: [] })),
      });
    }
  }

  // Reorders the lines in the textarea itself, so the new order is what both the preview and the
  // overlay show (the preview effect re-broadcasts it). Entry ids come from the label, so items
  // already removed by "remover item sorteado" stay removed.
  function handleShuffle() {
    if (spinning) return;
    const lines = text.split("\n").filter((line) => line.trim());
    setText(shuffleEntries(lines).join("\n"));
    setWinner(null);
  }

  function savePreset(name: string) {
    usePollStore.getState().saveGiveawayPreset({
      mode: "lista",
      name,
      title: customTitle.trim(),
      items: allEntries.map((e) => e.label),
    });
  }

  function loadPreset(preset: GiveawayPreset) {
    if (preset.mode !== "lista") return;
    setText(preset.items.join("\n"));
    onCustomTitleChange(preset.title);
    setRemovedIds([]);
    setWinner(null);
    setWinnerId(null);
  }

  function handleReset() {
    setRemovedIds([]);
    setWinner(null);
    setWinnerId(null);
    broadcastRouletteClear();
  }

  return (
    <div className="bg-zinc-900 rounded-xl p-5 border border-zinc-700 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg border border-indigo-500/50 text-indigo-400 flex items-center justify-center shrink-0">
            <Gamepad2 size={16} />
          </div>
          <h2 className="text-white font-semibold text-lg">{t("roulette.modoLista")}</h2>
        </div>
        <button
          onClick={broadcastRouletteClear}
          title={t("roulette.limparOverlayTitle")}
          className="flex items-center gap-1.5 text-zinc-500 hover:text-red-400 text-xs transition-colors shrink-0"
        >
          <EyeOff size={13} />
          {t("roulette.limparOverlay")}
        </button>
      </div>

      <SavedPresets
        mode="lista"
        canSave={allEntries.length > 0}
        suggestedName={customTitle}
        onSave={savePreset}
        onLoad={loadPreset}
        disabled={spinning}
      />

      <OverlayTitleField value={customTitle} onChange={onCustomTitleChange} defaultTitle={defaultTitle} />

      <div>
        <div className="flex items-center justify-between mb-1">
          <label className="text-zinc-400 text-xs uppercase tracking-wide">{t("roulette.lista.itensLabel")}</label>
          <div className="flex items-center gap-3">
            <button
              onClick={handleShuffle}
              disabled={spinning || allEntries.length < 2}
              title={t("roulette.embaralharTitle")}
              className="flex items-center gap-1 text-indigo-400 hover:text-indigo-300 disabled:opacity-40 disabled:cursor-not-allowed text-xs transition-colors"
            >
              <Shuffle size={12} />
              {t("roulette.embaralhar")}
            </button>
            <span className="text-zinc-600 text-xs tabular-nums">{allEntries.length}</span>
          </div>
        </div>
        <textarea
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setWinner(null);
          }}
          placeholder={t("roulette.lista.itensPlaceholder")}
          rows={6}
          className="w-full bg-zinc-800 border border-zinc-600 rounded-lg px-3 py-2 text-white placeholder-zinc-500 focus:outline-none focus:border-indigo-500 resize-y"
        />
      </div>

      <div className="flex justify-center overflow-x-auto py-2">
        <RouletteList
          entries={displayEntries}
          spinId={spinId}
          winnerId={showingDraw ? winnerId : null}
          onSpinEnd={handleSpinEnd}
          emptyLabel={t("roulette.lista.minimoDoisItens")}
          title={overlayTitle}
          footerText={footerFor(displayEntries.length)}
          layout={layout}
          durationMs={spinDurationMs}
          scale={scale}
        />
      </div>

      {winner && !spinning && (
        <div className="rounded-lg bg-gradient-to-r from-indigo-600/20 to-purple-600/20 border border-indigo-500/40 px-4 py-3 text-center">
          <p className="text-zinc-400 text-xs uppercase tracking-wide">{t("roulette.vencedor")}</p>
          <p className="text-white font-bold text-lg break-words">{winner.label}</p>
        </div>
      )}

      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-zinc-300 text-sm font-medium">{t("roulette.lista.removerSorteadoTitulo")}</p>
          <p className="text-zinc-500 text-xs">{t("roulette.lista.removerSorteadoDescricao")}</p>
        </div>
        <Toggle enabled={excludeWinner} onChange={setExcludeWinner} title={t("roulette.lista.removerSorteadoTitulo")} />
      </div>

      <button onClick={handleReset} className="flex items-center gap-1 text-indigo-400 hover:text-indigo-300 text-xs transition-colors">
        <RotateCcw size={12} />
        {t("roulette.resetarSorteio")}
      </button>

      <button
        onClick={handleSpin}
        disabled={entries.length < 2 || spinning}
        className="w-full flex items-center justify-center gap-2 py-2.5 rounded-lg bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-500 hover:to-purple-500 disabled:opacity-40 disabled:cursor-not-allowed text-white font-semibold transition-colors"
      >
        <Play size={16} />
        {spinning ? t("roulette.sorteando") : t("roulette.sortear")}
      </button>
    </div>
  );
}
