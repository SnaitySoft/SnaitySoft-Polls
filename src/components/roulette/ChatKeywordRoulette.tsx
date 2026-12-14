"use client";

import { useEffect, useRef, useState } from "react";
import { Users, Play, RotateCcw, EyeOff, Timer, X, Square, Star, Shuffle } from "lucide-react";
import { usePollStore } from "@/store/usePollStore";
import { useTranslation } from "@/lib/i18n/useTranslation";
import { Toggle } from "@/components/ui/Toggle";
import { RouletteList } from "./RouletteList";
import { PlatformIcons } from "./PlatformIcons";
import { OverlayTitleField } from "./OverlayTitleField";
import { SavedPresets } from "./SavedPresets";
import { GiveawayPreset, GiveawayParticipant } from "@/lib/roulette/saved";
import {
  newSpinId,
  addChatEntry,
  applyChatWeights,
  SUBSCRIBER_MULTIPLIER_OPTIONS,
  pickWeightedWinner,
  shuffleEntries,
  RouletteEntry,
  ListLayoutKey,
  ENTRY_MINUTE_OPTIONS,
  MIN_ENTRY_MINUTES,
  MAX_ENTRY_MINUTES,
  clampEntryMinutes,
  formatCountdown,
} from "@/lib/roulette/engine";
import {
  broadcastRouletteSpin,
  broadcastRoulettePreview,
  broadcastRouletteClear,
  RouletteSpinOptions,
} from "@/lib/roulette/overlay";
import { ChatMessage } from "@/lib/poll/types";
import { announceInChat } from "@/lib/chat/announcer";

// Wall clock for the entry countdown — only ever read from event handlers and timers.
const wallClock = () => Date.now();

// idle: setting up (keyword + entry period) · open: chat is joining, countdown running ·
// closed: entries closed — the draw ran (or nobody joined); can draw again or start over.
type Phase = "idle" | "open" | "closed";

interface ChatKeywordRouletteProps {
  active: boolean; // this mode's tab is the one on screen (both stay mounted)
  sendToOverlay: boolean;
  layout: ListLayoutKey;
  scale: number;
  showWinnerCard: boolean;
  soundEnabled: boolean;
  soundVolume: number;
  spinDurationMs: number; // reel animation length ("Duração da animação")
  entryMinutes: number;
  onEntryMinutesChange: (minutes: number) => void;
  onePerPerson: boolean;
  onOnePerPersonChange: (on: boolean) => void;
  subscriberMultiplier: number;
  onSubscriberMultiplierChange: (multiplier: number) => void;
  customTitle: string;
  onCustomTitleChange: (title: string) => void;
}

export function ChatKeywordRoulette({
  active,
  sendToOverlay,
  layout,
  scale,
  showWinnerCard,
  soundEnabled,
  soundVolume,
  spinDurationMs,
  entryMinutes,
  onEntryMinutesChange,
  onePerPerson,
  onOnePerPersonChange,
  subscriberMultiplier,
  onSubscriberMultiplierChange,
  customTitle,
  onCustomTitleChange,
}: ChatKeywordRouletteProps) {
  const { t } = useTranslation();

  const [keyword, setKeyword] = useState("");
  // What the custom-minutes field shows: the draft while typing, otherwise the saved value (which
  // can change after mount, once the stored preferences load).
  const [minutesDraft, setMinutesDraft] = useState<string | null>(null);
  const minutesText = minutesDraft ?? String(entryMinutes);
  const [phase, setPhase] = useState<Phase>("idle");
  const [endsAt, setEndsAt] = useState(0);
  const [now, setNow] = useState(0);
  const [participants, setParticipants] = useState<RouletteEntry[]>([]);
  const [removedIds, setRemovedIds] = useState<string[]>([]);
  const [excludeWinner, setExcludeWinner] = useState(true);
  const [spinId, setSpinId] = useState(0);
  const [spinning, setSpinning] = useState(false);
  const [winnerId, setWinnerId] = useState<string | null>(null);
  const [winner, setWinner] = useState<RouletteEntry | null>(null);
  // Snapshot of the participants the last draw ran on — shown while it animates and while its
  // result is on screen, so removing the winner doesn't shift the list under the highlight.
  const [spinEntries, setSpinEntries] = useState<RouletteEntry[]>([]);

  // Participants with the weights the current rules give them (one chance per person or per
  // message, times the subscriber bonus) — recomputed live, so changing a rule mid-entry applies.
  const weighted = applyChatWeights(participants, { onePerPerson, subscriberMultiplier });
  const eligible = weighted.filter((e) => !removedIds.includes(e.id));
  const showingDraw = spinning || winner !== null;
  const displayEntries = showingDraw ? spinEntries : eligible;
  const remainingMs = Math.max(0, endsAt - now);
  const trimmedKeyword = keyword.trim();
  const defaultTitle = t("roulette.chat.overlayTitulo", { keyword: trimmedKeyword || "!sorteio" });
  const overlayTitle = customTitle.trim() || t("roulette.chat.overlayTitulo", { keyword: trimmedKeyword });

  const countText = (count: number) =>
    `${count} ${t(count !== 1 ? "roulette.participantePlural" : "roulette.participanteSingular")}`;
  const footerText =
    phase === "open" ? `${countText(eligible.length)} · ${formatCountdown(remainingMs)}` : countText(displayEntries.length);
  const emptyText = phase === "open" ? t("roulette.chat.digiteNoChat", { keyword: trimmedKeyword }) : "";
  const overlayOptions = (): RouletteSpinOptions => ({
    durationMs: spinDurationMs,
    layout,
    scale,
    footerText,
    winnerTag: t("roulette.vencedor"),
    emptyText,
    showWinnerCard,
    soundEnabled,
    soundVolume,
  });

  // ---- Collecting entries while open ----
  // Read straight from the store's message feed rather than its chatLog array, which only keeps
  // the latest 100 messages — a busy chat would push early participants out over a few minutes.
  // `seen` marks every message object already looked at, so each one counts exactly once, and
  // messages from before the entries opened never count.
  const byUserRef = useRef(new Map<string, RouletteEntry>());
  const seenRef = useRef(new WeakSet<ChatMessage>());

  useEffect(() => {
    if (phase !== "open") return;
    const needle = keyword;
    return usePollStore.subscribe((state) => {
      let changed = false;
      for (const msg of state.chatLog) {
        if (seenRef.current.has(msg)) break; // chatLog is newest-first: the rest are already seen
        seenRef.current.add(msg);
        if (addChatEntry(byUserRef.current, msg, needle)) changed = true;
      }
      if (changed) setParticipants(Array.from(byUserRef.current.values()));
    });
  }, [phase, keyword]);

  // ---- Countdown + automatic draw when the entry period ends ----
  // Points at the latest draw() (assigned right after it's declared below), so the interval
  // always draws from the current participants rather than the ones from when it started.
  const drawRef = useRef<() => void>(() => {});
  // Whether the "last minute" reminder already went out for the current entry period.
  const remindedRef = useRef(false);

  useEffect(() => {
    if (phase !== "open") return;
    const id = setInterval(() => {
      const n = wallClock();
      setNow(n);
      // One "last minute" nudge in chat — only when the period was long enough for it to help.
      if (!remindedRef.current && endsAt - n <= 60_000 && n < endsAt) {
        remindedRef.current = true;
        announceInChat(t("announce.sorteioUltimoMinuto", { keyword: keyword.trim() }));
      }
      if (n >= endsAt) {
        clearInterval(id); // fire the draw exactly once, even if a tick lands before the re-render
        drawRef.current();
      }
    }, 250);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyword/t are fixed while entries are open
  }, [phase, endsAt]);

  // Keeps the overlay in step with the giveaway: the live participant list + countdown while
  // entries are open (re-sent every second for the timer), nothing while idle. Skipped during
  // and after a draw — the spin broadcast owns the overlay then, and "remover vencedor" changing
  // the list afterwards must not stomp the revealed result back to a plain preview.
  const remainingSec = Math.ceil(remainingMs / 1000);
  useEffect(() => {
    if (!active || !sendToOverlay || spinning || winner) return;
    if (phase === "open") {
      broadcastRoulettePreview(overlayTitle, eligible, overlayOptions());
    } else if (phase === "idle") {
      broadcastRouletteClear();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- overlayOptions/eligible only read the values listed
  }, [active, sendToOverlay, spinning, winner, phase, participants, removedIds, remainingSec, overlayTitle, layout, scale, showWinnerCard, soundEnabled, soundVolume, onePerPerson, subscriberMultiplier, t]);

  function openEntries() {
    if (!trimmedKeyword) return;
    const minutes = clampEntryMinutes(Number(minutesText) || entryMinutes);
    onEntryMinutesChange(minutes);
    setMinutesDraft(null);
    // Everything already in the chat log predates the giveaway — mark it seen so it never counts.
    for (const msg of usePollStore.getState().chatLog) seenRef.current.add(msg);
    byUserRef.current = new Map();
    const start = wallClock();
    setParticipants([]);
    setRemovedIds([]);
    setWinner(null);
    setWinnerId(null);
    setNow(start);
    setEndsAt(start + minutes * 60_000);
    setPhase("open");
    remindedRef.current = minutes < 2; // a 1-minute period needs no "last minute" reminder
    announceInChat(t("announce.sorteioAberto", { keyword: trimmedKeyword, min: minutes }));
  }

  function draw() {
    if (spinning) return;
    setPhase("closed");
    const pool = eligible;
    if (pool.length === 0) {
      setWinner(null);
      if (sendToOverlay) broadcastRouletteClear();
      if (phase === "open") announceInChat(t("announce.sorteioSemParticipantes"));
      return;
    }
    const picked = pickWeightedWinner(pool);
    const nextSpinId = newSpinId();
    setSpinEntries(pool);
    setWinner(null);
    setWinnerId(picked.id);
    setSpinning(true);
    setSpinId(nextSpinId);
    if (sendToOverlay) {
      broadcastRouletteSpin(overlayTitle, pool, picked.id, nextSpinId, {
        ...overlayOptions(),
        footerText: countText(pool.length),
        emptyText: "",
      });
    }
  }

  useEffect(() => {
    drawRef.current = draw;
  });

  function handleSpinEnd() {
    setSpinning(false);
    const picked = spinEntries.find((e) => e.id === winnerId) ?? null;
    setWinner(picked);
    if (picked && excludeWinner) setRemovedIds((prev) => [...prev, picked.id]);
    // Announced at the reveal, not when the winner is picked, so chat doesn't spoil the draw.
    if (picked) {
      announceInChat(t("announce.sorteioVencedor", { winner: picked.label, n: spinEntries.length }));
      const toParticipant = (e: RouletteEntry): GiveawayParticipant => ({
        id: e.id,
        label: e.label,
        weight: e.weight,
        platforms: e.platforms,
        subscriber: e.subscriber,
      });
      usePollStore.getState().addGiveawayRecord({
        mode: "chat",
        title: overlayTitle,
        keyword: trimmedKeyword,
        timestamp: wallClock(),
        winner: toParticipant(picked),
        participants: spinEntries.map(toParticipant),
      });
    }
  }

  // Mixes up the participant order (the list here and the overlay's reel). The map is rebuilt in
  // the new order too, since it's what later chat messages update: the existing participants keep
  // their shuffled spots and newcomers are appended after them.
  function shuffleParticipants() {
    if (spinning || participants.length < 2) return;
    const shuffled = shuffleEntries(participants);
    byUserRef.current = new Map(shuffled.map((e) => [e.id, e]));
    setParticipants(shuffled);
    if (phase !== "closed") return; // while open, the preview effect re-broadcasts the new order
    // After a draw, put the shuffled list back on screen in place of the last result. The
    // overlay is updated here, since the preview effect only runs while entries are open.
    setWinner(null);
    const nextEligible = applyChatWeights(shuffled, { onePerPerson, subscriberMultiplier }).filter(
      (e) => !removedIds.includes(e.id)
    );
    if (active && sendToOverlay && nextEligible.length > 0) {
      broadcastRoulettePreview(overlayTitle, nextEligible, {
        ...overlayOptions(),
        footerText: countText(nextEligible.length),
        emptyText: "",
      });
    }
  }

  function savePreset(name: string) {
    usePollStore.getState().saveGiveawayPreset({
      mode: "chat",
      name,
      title: customTitle.trim(),
      keyword: trimmedKeyword,
      entryMinutes: clampEntryMinutes(Number(minutesText) || entryMinutes),
      onePerPerson,
      subscriberMultiplier,
    });
  }

  function loadPreset(preset: GiveawayPreset) {
    if (preset.mode !== "chat") return;
    setKeyword(preset.keyword);
    onCustomTitleChange(preset.title);
    const minutes = clampEntryMinutes(preset.entryMinutes);
    onEntryMinutesChange(minutes);
    setMinutesDraft(null);
    onOnePerPersonChange(preset.onePerPerson);
    onSubscriberMultiplierChange(preset.subscriberMultiplier);
  }

  function cancelEntries() {
    announceInChat(t("announce.sorteioCancelado"));
    setPhase("idle");
    setParticipants([]);
    byUserRef.current = new Map();
    broadcastRouletteClear();
  }

  function startOver() {
    setPhase("idle");
    setParticipants([]);
    setRemovedIds([]);
    setWinner(null);
    setWinnerId(null);
    byUserRef.current = new Map();
    broadcastRouletteClear();
  }

  function commitMinutesText() {
    const minutes = clampEntryMinutes(Number(minutesText) || entryMinutes);
    onEntryMinutesChange(minutes);
    setMinutesDraft(null);
  }

  const chip = (on: boolean) =>
    `px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
      on ? "bg-indigo-600 text-white" : "bg-zinc-800 text-zinc-400 hover:bg-zinc-700"
    }`;
  const isPresetMinutes = (ENTRY_MINUTE_OPTIONS as readonly number[]).includes(entryMinutes);
  const primaryBtn =
    "w-full flex items-center justify-center gap-2 py-2.5 rounded-lg bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-500 hover:to-purple-500 disabled:opacity-40 disabled:cursor-not-allowed text-white font-semibold transition-colors";

  return (
    <div className="bg-zinc-900 rounded-xl p-5 border border-zinc-700 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg border border-indigo-500/50 text-indigo-400 flex items-center justify-center shrink-0">
            <Users size={16} />
          </div>
          <h2 className="text-white font-semibold text-lg">{t("roulette.modoChat")}</h2>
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

      {phase === "idle" && (
        <>
          <p className="text-zinc-500 text-xs">{t("roulette.chat.comoFunciona")}</p>
          <SavedPresets
            mode="chat"
            canSave={trimmedKeyword.length > 0}
            suggestedName={customTitle.trim() || trimmedKeyword}
            onSave={savePreset}
            onLoad={loadPreset}
          />
          <div>
            <label className="text-zinc-400 text-xs uppercase tracking-wide block mb-1">
              {t("roulette.chat.palavraChave")}
            </label>
            <input
              type="text"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder={t("roulette.chat.palavraChavePlaceholder")}
              className="w-full bg-zinc-800 border border-zinc-600 rounded-lg px-3 py-2 text-white placeholder-zinc-500 focus:outline-none focus:border-indigo-500"
            />
          </div>

          <OverlayTitleField value={customTitle} onChange={onCustomTitleChange} defaultTitle={defaultTitle} />

          <div>
            <label className="text-zinc-400 text-xs uppercase tracking-wide block mb-1.5">
              {t("roulette.chat.tempoInscricao")}
            </label>
            <div className="flex flex-wrap items-center gap-2">
              {ENTRY_MINUTE_OPTIONS.map((m) => (
                <button
                  key={m}
                  onClick={() => {
                    onEntryMinutesChange(m);
                    setMinutesDraft(null);
                  }}
                  className={chip(entryMinutes === m)}
                >
                  {t("roulette.chat.minutos", { n: m })}
                </button>
              ))}
              <label
                className={`flex items-center gap-1.5 pl-2.5 pr-2 py-1 rounded-lg text-xs font-medium ${
                  isPresetMinutes ? "bg-zinc-800 text-zinc-400" : "bg-indigo-600 text-white"
                }`}
              >
                {t("roulette.chat.personalizado")}
                <input
                  type="number"
                  inputMode="numeric"
                  min={MIN_ENTRY_MINUTES}
                  max={MAX_ENTRY_MINUTES}
                  value={minutesText}
                  onChange={(e) => {
                    setMinutesDraft(e.target.value);
                    const m = Number(e.target.value);
                    if (Number.isInteger(m) && m >= MIN_ENTRY_MINUTES && m <= MAX_ENTRY_MINUTES) onEntryMinutesChange(m);
                  }}
                  onBlur={commitMinutesText}
                  className="w-14 bg-zinc-900/70 border border-zinc-600 rounded px-1.5 py-0.5 text-white text-xs tabular-nums focus:outline-none focus:border-indigo-400"
                />
                <span>min</span>
              </label>
            </div>
            <p className="text-zinc-500 text-xs mt-1.5">
              {t("roulette.chat.tempoDica", { min: MIN_ENTRY_MINUTES, max: MAX_ENTRY_MINUTES })}
            </p>
          </div>
        </>
      )}

      {phase === "open" && (
        <div className="rounded-lg border border-indigo-500/40 bg-indigo-600/10 px-4 py-3 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-indigo-300 text-xs uppercase tracking-wide font-semibold">
              {t("roulette.chat.inscricoesAbertas")}
            </p>
            <p className="text-zinc-400 text-xs truncate">
              {t("roulette.chat.digiteNoChat", { keyword: trimmedKeyword })}
            </p>
          </div>
          <div className="flex items-center gap-1.5 text-white font-bold text-2xl tabular-nums shrink-0">
            <Timer size={18} className="text-indigo-400" />
            {formatCountdown(remainingMs)}
          </div>
        </div>
      )}

      {phase !== "idle" && (
        <div className="flex justify-center overflow-x-auto py-2">
          <RouletteList
            entries={displayEntries}
            spinId={spinId}
            winnerId={showingDraw ? winnerId : null}
            onSpinEnd={handleSpinEnd}
            emptyLabel={
              phase === "open"
                ? t("roulette.chat.digiteNoChat", { keyword: trimmedKeyword })
                : t("roulette.chat.ninguemParticipou")
            }
            title={overlayTitle}
            footerText={footerText}
            layout={layout}
            durationMs={spinDurationMs}
            scale={scale}
          />
        </div>
      )}

      {winner && !spinning && (
        <div className="rounded-lg bg-gradient-to-r from-indigo-600/20 to-purple-600/20 border border-indigo-500/40 px-4 py-3 text-center">
          <p className="text-zinc-400 text-xs uppercase tracking-wide">{t("roulette.vencedor")}</p>
          <p className="text-white font-bold text-lg break-words">{winner.label}</p>
        </div>
      )}

      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-zinc-300 text-sm font-medium">{t("roulette.chat.removerVencedorTitulo")}</p>
          <p className="text-zinc-500 text-xs">{t("roulette.chat.removerVencedorDescricao")}</p>
        </div>
        <Toggle enabled={excludeWinner} onChange={setExcludeWinner} title={t("roulette.chat.removerVencedorTitulo")} />
      </div>

      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-zinc-300 text-sm font-medium">{t("roulette.chat.chanceUnicaTitulo")}</p>
          <p className="text-zinc-500 text-xs">
            {t(onePerPerson ? "roulette.chat.chanceUnicaLigado" : "roulette.chat.chanceUnicaDesligado")}
          </p>
        </div>
        <Toggle enabled={onePerPerson} onChange={onOnePerPersonChange} title={t("roulette.chat.chanceUnicaTitulo")} />
      </div>

      <div>
        <p className="text-zinc-300 text-sm font-medium">{t("roulette.chat.pesoInscritoTitulo")}</p>
        <p className="text-zinc-500 text-xs mb-1.5">{t("roulette.chat.pesoInscritoDescricao")}</p>
        <div className="flex flex-wrap gap-2">
          {SUBSCRIBER_MULTIPLIER_OPTIONS.map((m) => (
            <button key={m} onClick={() => onSubscriberMultiplierChange(m)} className={chip(subscriberMultiplier === m)}>
              {m === 1 ? t("roulette.chat.semBonus") : `${m}×`}
            </button>
          ))}
        </div>
      </div>

      {phase !== "idle" && weighted.length > 1 && (
        <div className="flex justify-end border-t border-zinc-800 pt-3 -mb-2">
          <button
            onClick={shuffleParticipants}
            disabled={spinning}
            title={t("roulette.embaralharTitle")}
            className="flex items-center gap-1 text-indigo-400 hover:text-indigo-300 disabled:opacity-40 disabled:cursor-not-allowed text-xs transition-colors"
          >
            <Shuffle size={12} />
            {t("roulette.embaralhar")}
          </button>
        </div>
      )}

      {phase !== "idle" && weighted.length > 0 && (
        <div
          className={`max-h-40 overflow-y-auto space-y-1.5 ${weighted.length > 1 ? "" : "border-t border-zinc-800 pt-3"}`}
        >
          {weighted.map((e) => (
            <div key={e.id} className="flex items-center justify-between gap-2 text-sm">
              <span className="flex items-center gap-1.5 min-w-0">
                <PlatformIcons platforms={e.platforms} />
                <span
                  className={`truncate min-w-0 ${removedIds.includes(e.id) ? "text-zinc-600 line-through" : "text-zinc-300"}`}
                >
                  {e.label}
                </span>
                {e.subscriber && (
                  <span title={t("roulette.chat.inscrito")} className="inline-flex shrink-0">
                    <Star size={12} className="text-amber-400 fill-amber-400" />
                  </span>
                )}
              </span>
              <span className="text-zinc-500 text-xs shrink-0">{t("roulette.pesoAbrev", { n: e.weight })}</span>
            </div>
          ))}
        </div>
      )}

      {phase === "idle" && (
        <button onClick={openEntries} disabled={!trimmedKeyword} className={primaryBtn}>
          <Play size={16} />
          {t("roulette.chat.abrirInscricoes", { n: entryMinutes })}
        </button>
      )}

      {phase === "open" && (
        <div className="flex gap-2">
          <button onClick={cancelEntries} className="flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-sm font-medium transition-colors">
            <X size={15} />
            {t("roulette.chat.cancelar")}
          </button>
          <button onClick={draw} className={primaryBtn}>
            <Square size={14} />
            {t("roulette.chat.encerrarESortear")}
          </button>
        </div>
      )}

      {phase === "closed" && (
        <div className="flex gap-2">
          <button
            onClick={startOver}
            disabled={spinning}
            className="flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 text-zinc-300 text-sm font-medium transition-colors"
          >
            <RotateCcw size={14} />
            {t("roulette.chat.novaInscricao")}
          </button>
          <button onClick={draw} disabled={spinning || eligible.length === 0} className={primaryBtn}>
            <Play size={16} />
            {spinning ? t("roulette.sorteando") : t("roulette.chat.sortearNovamente")}
          </button>
        </div>
      )}
    </div>
  );
}
