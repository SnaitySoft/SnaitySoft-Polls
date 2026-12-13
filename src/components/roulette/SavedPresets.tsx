"use client";

import { useState } from "react";
import { Bookmark, ChevronDown, ChevronUp, Play, Save, Trash2 } from "lucide-react";
import { usePollStore } from "@/store/usePollStore";
import { useTranslation } from "@/lib/i18n/useTranslation";
import { GiveawayMode, GiveawayPreset, MAX_PRESET_NAME_LENGTH } from "@/lib/roulette/saved";

// Collapsible "saved giveaways" block for one mode: save the current setup under a name
// (same name overwrites it) and load or delete saved ones.
export function SavedPresets({
  mode,
  canSave,
  suggestedName,
  onSave,
  onLoad,
  disabled = false,
}: {
  mode: GiveawayMode;
  canSave: boolean; // e.g. list mode needs at least one item
  suggestedName: string; // placeholder for the name field
  onSave: (name: string) => void;
  onLoad: (preset: GiveawayPreset) => void;
  disabled?: boolean; // e.g. while a draw is running
}) {
  const { t } = useTranslation();
  const presets = usePollStore((s) => s.giveawayPresets).filter((p) => p.mode === mode);
  const deletePreset = usePollStore((s) => s.deleteGiveawayPreset);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [justSaved, setJustSaved] = useState(false);

  const finalName = (name.trim() || suggestedName.trim()).slice(0, MAX_PRESET_NAME_LENGTH);

  function save() {
    if (!canSave || !finalName) return;
    onSave(finalName);
    setName("");
    setJustSaved(true);
    setTimeout(() => setJustSaved(false), 2000);
  }

  const summary = (p: GiveawayPreset) =>
    p.mode === "lista"
      ? t("roulette.lista.itensContagem", { n: p.items.length })
      : `${p.keyword} · ${t("roulette.chat.minutos", { n: p.entryMinutes })}`;

  return (
    <div className="rounded-lg border border-zinc-700/70 bg-zinc-950/40">
      <button
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center justify-between px-3 py-2 hover:bg-zinc-800/40 transition-colors rounded-lg"
      >
        <span className="flex items-center gap-2 text-zinc-300 text-sm font-medium">
          <Bookmark size={14} className="text-indigo-400" />
          {t("roulette.salvos.titulo")}
          <span className="text-zinc-600 text-xs tabular-nums">{presets.length}</span>
        </span>
        {open ? <ChevronUp size={15} className="text-zinc-500" /> : <ChevronDown size={15} className="text-zinc-500" />}
      </button>

      {open && (
        <div className="px-3 pb-3 pt-1 space-y-2.5">
          <div className="flex gap-2">
            <input
              type="text"
              value={name}
              maxLength={MAX_PRESET_NAME_LENGTH}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && save()}
              placeholder={suggestedName || t("roulette.salvos.nomePlaceholder")}
              className="flex-1 min-w-0 bg-zinc-800 border border-zinc-600 rounded-lg px-3 py-1.5 text-white text-sm placeholder-zinc-500 focus:outline-none focus:border-indigo-500"
            />
            <button
              onClick={save}
              disabled={!canSave || !finalName}
              className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 disabled:cursor-not-allowed text-white font-medium transition-colors shrink-0"
            >
              <Save size={13} />
              {justSaved ? t("roulette.salvos.salvo") : t("roulette.salvos.salvar")}
            </button>
          </div>
          <p className="text-zinc-600 text-xs">{t(`roulette.salvos.dica.${mode}`)}</p>

          {presets.length === 0 ? (
            <p className="text-zinc-500 text-xs">{t("roulette.salvos.nenhum")}</p>
          ) : (
            <div className="max-h-48 overflow-y-auto space-y-1.5">
              {presets.map((p) => (
                <div key={p.id} className="flex items-center justify-between gap-2 rounded-lg bg-zinc-800/60 px-2.5 py-1.5">
                  <div className="min-w-0">
                    <p className="text-zinc-200 text-sm truncate">{p.name}</p>
                    <p className="text-zinc-500 text-xs truncate">{summary(p)}</p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      onClick={() => onLoad(p)}
                      disabled={disabled}
                      className="flex items-center gap-1 text-xs px-2.5 py-1 rounded-md bg-zinc-700 hover:bg-indigo-600 disabled:opacity-40 disabled:cursor-not-allowed text-white transition-colors"
                    >
                      <Play size={12} />
                      {t("common.usar")}
                    </button>
                    <button
                      onClick={() => deletePreset(p.id)}
                      title={t("roulette.salvos.excluir")}
                      className="p-1 rounded-md text-zinc-500 hover:text-red-400 hover:bg-zinc-700 transition-colors"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
