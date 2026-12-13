"use client";

import { useState } from "react";
import { ChevronDown, ChevronUp, Gamepad2, History, Star, Trash2, Users } from "lucide-react";
import { usePollStore } from "@/store/usePollStore";
import { useTranslation } from "@/lib/i18n/useTranslation";
import { GiveawayParticipant, GiveawayRecord } from "@/lib/roulette/saved";
import { PlatformIcons } from "./PlatformIcons";

function formatDate(ts: number, locale: "pt" | "en") {
  return new Date(ts).toLocaleString(locale === "pt" ? "pt-BR" : "en-US", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function ParticipantName({ p, className }: { p: GiveawayParticipant; className: string }) {
  return (
    <span className="flex items-center gap-1.5 min-w-0">
      <PlatformIcons platforms={p.platforms} />
      <span className={`truncate min-w-0 ${className}`}>{p.label}</span>
      {p.subscriber && <Star size={11} className="text-amber-400 fill-amber-400 shrink-0" />}
    </span>
  );
}

function RecordCard({ record, onDelete }: { record: GiveawayRecord; onDelete: () => void }) {
  const { t, locale } = useTranslation();
  const [open, setOpen] = useState(false);
  const Icon = record.mode === "chat" ? Users : Gamepad2;
  const count = record.participants.length;

  return (
    <div className="rounded-lg bg-zinc-800/50 border border-zinc-800 px-3 py-2.5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-zinc-200 text-sm font-medium min-w-0">
            <Icon size={13} className="text-indigo-400 shrink-0" />
            <span className="truncate">{record.title}</span>
          </p>
          <p className="text-zinc-600 text-xs mt-0.5">{formatDate(record.timestamp, locale)}</p>
        </div>
        <button
          onClick={onDelete}
          title={t("roulette.historico.excluir")}
          className="p-1 rounded-md text-zinc-500 hover:text-red-400 hover:bg-zinc-700 transition-colors shrink-0"
        >
          <Trash2 size={14} />
        </button>
      </div>

      <div className="flex items-center gap-1.5 text-xs mt-1.5 min-w-0">
        <span className="text-zinc-500 shrink-0">🏆 {t("roulette.vencedor")}:</span>
        <ParticipantName p={record.winner} className="text-indigo-300 font-medium" />
      </div>

      <button
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-1 text-xs text-indigo-400 hover:text-indigo-300 transition-colors mt-1.5"
      >
        {open ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
        {open
          ? t("roulette.historico.esconderParticipantes")
          : t("roulette.historico.verParticipantes", {
              n: count,
              label: t(record.mode === "chat"
                ? count !== 1 ? "roulette.participantePlural" : "roulette.participanteSingular"
                : count !== 1 ? "roulette.historico.itemPlural" : "roulette.historico.itemSingular"),
            })}
      </button>

      {open && (
        <div className="mt-2 max-h-48 overflow-y-auto space-y-1 rounded-md bg-zinc-950/60 border border-zinc-800 p-2">
          {record.participants.map((p, i) => (
            <div key={`${p.label}-${i}`} className="flex items-center justify-between gap-2 text-xs">
              <ParticipantName
                p={p}
                className={
                  // older records have no id — fall back to the name
                  (record.winner.id ? p.id === record.winner.id : p.label === record.winner.label)
                    ? "text-indigo-300 font-medium"
                    : "text-zinc-300"
                }
              />
              {record.mode === "chat" && (
                <span className="text-zinc-500 shrink-0">{t("roulette.pesoAbrev", { n: p.weight })}</span>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// Every revealed draw from both modes, newest first (capped at MAX_GIVEAWAY_HISTORY).
export function GiveawayHistory() {
  const { t } = useTranslation();
  const history = usePollStore((s) => s.giveawayHistory);
  const deleteRecord = usePollStore((s) => s.deleteGiveawayRecord);
  const clearHistory = usePollStore((s) => s.clearGiveawayHistory);
  const [open, setOpen] = useState(false);

  return (
    <div className="bg-zinc-900 rounded-lg border border-zinc-700 overflow-hidden">
      <button
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center justify-between px-3 py-2.5 hover:bg-zinc-800/50 transition-colors"
      >
        <span className="flex items-center gap-2">
          <History size={15} className="text-indigo-400" />
          <span className="text-white font-medium text-sm">{t("roulette.historico.titulo")}</span>
          <span className="text-zinc-600 text-xs tabular-nums">{history.length}</span>
        </span>
        {open ? <ChevronUp size={15} className="text-zinc-500" /> : <ChevronDown size={15} className="text-zinc-500" />}
      </button>

      {open && (
        <div className="px-3 pb-3 pt-1 border-t border-zinc-800 space-y-2">
          {history.length === 0 ? (
            <p className="text-zinc-500 text-xs pt-2">{t("roulette.historico.vazio")}</p>
          ) : (
            <>
              <div className="flex justify-end pt-1">
                <button
                  onClick={clearHistory}
                  className="text-xs px-2.5 py-1 rounded-md bg-zinc-800 hover:bg-zinc-700 text-zinc-400 transition-colors"
                >
                  {t("roulette.historico.limparTudo")}
                </button>
              </div>
              <div className="max-h-[28rem] overflow-y-auto space-y-2">
                {history.map((r) => (
                  <RecordCard key={r.id} record={r} onDelete={() => deleteRecord(r.id)} />
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
