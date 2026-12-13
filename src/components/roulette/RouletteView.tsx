"use client";

import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Users, Gamepad2, Palette } from "lucide-react";
import { useTranslation } from "@/lib/i18n/useTranslation";
import { CopyButton } from "@/components/ui/CopyButton";
import { Toggle } from "@/components/ui/Toggle";
import { useRouletteCustomization } from "@/hooks/useRouletteCustomization";
import {
  LIST_SIZE_OPTIONS,
  LIST_LAYOUT_KEYS,
  listScaleFor,
  SPIN_SECONDS_OPTIONS,
  MIN_SPIN_SECONDS,
  MAX_SPIN_SECONDS,
  clampSpinSeconds,
} from "@/lib/roulette/engine";
import { ChatKeywordRoulette } from "./ChatKeywordRoulette";
import { GameListRoulette } from "./GameListRoulette";
import { GiveawayHistory } from "./GiveawayHistory";

type Mode = "chat" | "lista";

export function RouletteView() {
  const { t } = useTranslation();
  const [mode, setMode] = useState<Mode>("chat");
  const [port, setPort] = useState(9898);
  const [sendToOverlay, setSendToOverlay] = useState(true);
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const {
    layout,
    setLayout,
    size,
    setSize,
    entryMinutes,
    setEntryMinutes,
    spinSeconds,
    setSpinSeconds,
    showWinnerCard,
    setShowWinnerCard,
    soundEnabled,
    setSoundEnabled,
    soundVolume,
    setSoundVolume,
    onePerPerson,
    setOnePerPerson,
    subscriberMultiplier,
    setSubscriberMultiplier,
    listTitle,
    setListTitle,
    chatTitle,
    setChatTitle,
  } = useRouletteCustomization();

  useEffect(() => {
    invoke<number>("get_overlay_port")
      .then(setPort)
      .catch(() => {});
  }, []);

  const overlayUrl = `http://localhost:${port}/?view=roulette`;
  const scale = listScaleFor(size);
  const spinDurationMs = spinSeconds * 1000;
  const isPresetSeconds = (SPIN_SECONDS_OPTIONS as readonly number[]).includes(spinSeconds);
  // Custom seconds field: the draft while typing, otherwise the saved value.
  const [secondsDraft, setSecondsDraft] = useState<string | null>(null);
  const secondsText = secondsDraft ?? String(spinSeconds);
  const commitSeconds = () => {
    setSpinSeconds(clampSpinSeconds(Number(secondsText) || spinSeconds));
    setSecondsDraft(null);
  };
  const chipClass = (active: boolean) =>
    `px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
      active ? "bg-indigo-600 text-white" : "bg-zinc-800 text-zinc-400 hover:bg-zinc-700"
    }`;

  return (
    <div className="max-w-2xl mx-auto space-y-4">
      <div>
        <h1 className="text-white font-semibold text-xl">{t("roulette.titulo")}</h1>
        <p className="text-zinc-500 text-sm">{t("roulette.descricao")}</p>
      </div>

      <div className="bg-zinc-900 rounded-lg border border-zinc-700 p-3 space-y-3">
        <div className="space-y-1.5">
          <p className="text-zinc-500 text-xs">{t("roulette.overlayUrlLabel")}</p>
          <div className="flex items-center gap-2">
            <code className="flex-1 min-w-0 text-indigo-300 font-mono text-xs truncate">{overlayUrl}</code>
            <CopyButton text={overlayUrl} />
          </div>
          <p className="text-zinc-600 text-xs">{t("roulette.overlayTamanhoRecomendado")}</p>
        </div>
        <div className="flex items-center justify-between gap-3 pt-1 border-t border-zinc-800">
          <div className="min-w-0">
            <p className="text-zinc-300 text-sm font-medium">{t("roulette.mostrarNoOverlayTitulo")}</p>
            <p className="text-zinc-500 text-xs">{t("roulette.mostrarNoOverlayDescricao")}</p>
          </div>
          <Toggle
            enabled={sendToOverlay}
            onChange={setSendToOverlay}
            title={sendToOverlay ? t("roulette.mostrarNoOverlayAtivado") : t("roulette.mostrarNoOverlayDesativado")}
          />
        </div>
      </div>

      <div className="bg-zinc-900 rounded-lg border border-zinc-700 overflow-hidden">
        <button
          onClick={() => setCustomizeOpen((v) => !v)}
          className="w-full flex items-center justify-between px-3 py-2.5 hover:bg-zinc-800/50 transition-colors"
        >
          <div className="flex items-center gap-2">
            <Palette size={15} className="text-indigo-400" />
            <span className="text-white font-medium text-sm">{t("roulette.personalizar.titulo")}</span>
          </div>
          <span className="text-zinc-500 text-xs">
            {customizeOpen ? t("overlayGuide.fechar") : t("overlayGuide.verInstrucoes")}
          </span>
        </button>

        {customizeOpen && (
          <div className="px-3 pb-3 space-y-4 border-t border-zinc-800 pt-3">
            <div>
              <label className="text-zinc-400 text-xs uppercase tracking-wide block mb-1.5">
                {t("roulette.personalizar.layout")}
              </label>
              <div className="flex flex-wrap gap-2">
                {LIST_LAYOUT_KEYS.map((key) => (
                  <button key={key} onClick={() => setLayout(key)} className={chipClass(layout === key)}>
                    {t(`roulette.personalizar.layout.${key}`)}
                  </button>
                ))}
              </div>
              <p className="text-zinc-500 text-xs mt-1.5">{t(`roulette.personalizar.layout.${layout}.descricao`)}</p>
            </div>

            <div>
              <label className="text-zinc-400 text-xs uppercase tracking-wide block mb-1.5">
                {t("roulette.personalizar.tamanho")}
              </label>
              <div className="flex flex-wrap gap-2">
                {LIST_SIZE_OPTIONS.map((opt) => (
                  <button key={opt.key} onClick={() => setSize(opt.key)} className={chipClass(size === opt.key)}>
                    {t(`roulette.personalizar.tamanho.${opt.key}`)}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="text-zinc-400 text-xs uppercase tracking-wide block mb-1.5">
                {t("roulette.personalizar.duracao")}
              </label>
              <div className="flex flex-wrap items-center gap-2">
                {SPIN_SECONDS_OPTIONS.map((sec) => (
                  <button
                    key={sec}
                    onClick={() => {
                      setSpinSeconds(sec);
                      setSecondsDraft(null);
                    }}
                    className={chipClass(spinSeconds === sec)}
                  >
                    {sec}s
                  </button>
                ))}
                <label
                  className={`flex items-center gap-1.5 pl-2.5 pr-2 py-1 rounded-lg text-xs font-medium ${
                    isPresetSeconds ? "bg-zinc-800 text-zinc-400" : "bg-indigo-600 text-white"
                  }`}
                >
                  {t("roulette.chat.personalizado")}
                  <input
                    type="number"
                    inputMode="numeric"
                    min={MIN_SPIN_SECONDS}
                    max={MAX_SPIN_SECONDS}
                    value={secondsText}
                    onChange={(e) => {
                      setSecondsDraft(e.target.value);
                      const sec = Number(e.target.value);
                      if (Number.isInteger(sec) && sec >= MIN_SPIN_SECONDS && sec <= MAX_SPIN_SECONDS) setSpinSeconds(sec);
                    }}
                    onBlur={commitSeconds}
                    className="w-14 bg-zinc-900/70 border border-zinc-600 rounded px-1.5 py-0.5 text-white text-xs tabular-nums focus:outline-none focus:border-indigo-400"
                  />
                  <span>s</span>
                </label>
              </div>
              <p className="text-zinc-500 text-xs mt-1.5">
                {t("roulette.personalizar.duracaoDica", { min: MIN_SPIN_SECONDS, max: MAX_SPIN_SECONDS })}
              </p>
            </div>

            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-zinc-300 text-sm font-medium">{t("roulette.personalizar.destaqueTitulo")}</p>
                <p className="text-zinc-500 text-xs">{t("roulette.personalizar.destaqueDescricao")}</p>
              </div>
              <Toggle
                enabled={showWinnerCard}
                onChange={setShowWinnerCard}
                title={t("roulette.personalizar.destaqueTitulo")}
              />
            </div>

            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-zinc-300 text-sm font-medium">{t("roulette.personalizar.somTitulo")}</p>
                <p className="text-zinc-500 text-xs">{t("roulette.personalizar.somDescricao")}</p>
              </div>
              <Toggle enabled={soundEnabled} onChange={setSoundEnabled} title={t("roulette.personalizar.somTitulo")} />
            </div>

            {soundEnabled && (
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-zinc-400 text-xs uppercase tracking-wide">
                    {t("roulette.personalizar.volume")}
                  </label>
                  <span className="text-zinc-500 text-xs tabular-nums">{soundVolume}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={soundVolume}
                  onChange={(e) => setSoundVolume(Number(e.target.value))}
                  className="w-full accent-indigo-500"
                />
              </div>
            )}
          </div>
        )}
      </div>

      <div className="flex gap-2">
        <button
          onClick={() => setMode("chat")}
          className={`flex-1 flex items-center justify-center gap-2 py-2.5 rounded-lg text-sm font-medium transition-colors ${
            mode === "chat"
              ? "bg-gradient-to-r from-indigo-600 to-purple-600 text-white"
              : "bg-zinc-900 border border-zinc-700 text-zinc-400 hover:text-zinc-200"
          }`}
        >
          <Users size={16} />
          {t("roulette.modoChat")}
        </button>
        <button
          onClick={() => setMode("lista")}
          className={`flex-1 flex items-center justify-center gap-2 py-2.5 rounded-lg text-sm font-medium transition-colors ${
            mode === "lista"
              ? "bg-gradient-to-r from-indigo-600 to-purple-600 text-white"
              : "bg-zinc-900 border border-zinc-700 text-zinc-400 hover:text-zinc-200"
          }`}
        >
          <Gamepad2 size={16} />
          {t("roulette.modoLista")}
        </button>
      </div>

      {/* Both modes stay mounted (only the inactive one is hidden), so an open chat giveaway
          keeps its countdown and participants while the streamer looks at the list tab. */}
      <div className={mode === "chat" ? "" : "hidden"}>
        <ChatKeywordRoulette
          active={mode === "chat"}
          sendToOverlay={sendToOverlay}
          layout={layout}
          scale={scale}
          showWinnerCard={showWinnerCard}
          soundEnabled={soundEnabled}
          soundVolume={soundVolume}
          spinDurationMs={spinDurationMs}
          entryMinutes={entryMinutes}
          onEntryMinutesChange={setEntryMinutes}
          onePerPerson={onePerPerson}
          onOnePerPersonChange={setOnePerPerson}
          subscriberMultiplier={subscriberMultiplier}
          onSubscriberMultiplierChange={setSubscriberMultiplier}
          customTitle={chatTitle}
          onCustomTitleChange={setChatTitle}
        />
      </div>
      <div className={mode === "lista" ? "" : "hidden"}>
        <GameListRoulette
          active={mode === "lista"}
          sendToOverlay={sendToOverlay}
          layout={layout}
          scale={scale}
          showWinnerCard={showWinnerCard}
          soundEnabled={soundEnabled}
          soundVolume={soundVolume}
          spinDurationMs={spinDurationMs}
          customTitle={listTitle}
          onCustomTitleChange={setListTitle}
        />
      </div>

      <GiveawayHistory />
    </div>
  );
}
