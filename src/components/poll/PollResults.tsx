"use client";

import { BarChart3, Trash2 } from "lucide-react";
import { usePollStore } from "@/store/usePollStore";
import { PollOption } from "@/lib/poll/types";
import { getWinners } from "@/lib/poll/engine";
import { VOTE_PLATFORMS, PLATFORM_BAR_COLOR, PLATFORM_LABEL } from "@/lib/poll/platformColors";
import { useTranslation } from "@/lib/i18n/useTranslation";

function CardHeader({ t }: { t: ReturnType<typeof useTranslation>["t"] }) {
  return (
    <div className="flex items-center gap-2">
      <BarChart3 size={17} className="text-indigo-400" />
      <h2 className="text-white font-semibold text-sm">{t("pollResults.previaDaPoll")}</h2>
    </div>
  );
}

export function PollResults() {
  const { t } = useTranslation();
  const { poll, lastResult, clearCurrentPoll } = usePollStore();

  if (!poll && !lastResult) {
    return (
      <div className="bg-zinc-900 rounded-xl p-5 border border-zinc-700 space-y-4">
        <CardHeader t={t} />
        <div className="flex flex-col items-center justify-center text-center gap-2 py-8">
          <div className="w-16 h-16 rounded-full bg-zinc-800/60 flex items-center justify-center">
            <BarChart3 size={26} className="text-indigo-500/70" />
          </div>
          <p className="text-zinc-300 text-sm font-medium">{t("pollResults.nenhumaPollAtiva")}</p>
          <p className="text-zinc-600 text-xs">{t("pollResults.previaApareceraAqui")}</p>
        </div>
      </div>
    );
  }

  const displayPoll = poll ?? lastResult?.poll;
  const options: PollOption[] = (displayPoll?.options as PollOption[]) ?? [];
  const totalVotes = options.reduce((s, o) => s + o.votes, 0);
  const isEnded = displayPoll?.status === "ended";
  const winnerIds = new Set(lastResult ? getWinners(lastResult.poll.options).map((w) => w.id) : []);

  return (
    <div className="bg-zinc-900 rounded-xl p-5 border border-zinc-700 space-y-4">
      <div className="flex items-start justify-between gap-2">
        <CardHeader t={t} />
        {isEnded && (
          <div className="flex items-center gap-2 shrink-0">
            <span className="text-xs bg-zinc-700 text-zinc-300 px-2 py-0.5 rounded-full">
              {t("pollResults.encerrada")}
            </span>
            <button
              onClick={clearCurrentPoll}
              title={t("pollResults.limparTitle")}
              className="flex items-center gap-1 text-zinc-500 hover:text-red-400 text-xs transition-colors"
            >
              <Trash2 size={13} />
              {t("common.limpar")}
            </button>
          </div>
        )}
      </div>

      <h3 className="text-white font-semibold text-base leading-snug [overflow-wrap:anywhere]">{displayPoll?.question}</h3>

      <div className="flex items-center gap-3 text-[11px] text-zinc-400">
        {VOTE_PLATFORMS.map((p) => (
          <span key={p} className="flex items-center gap-1">
            <span className={`w-2 h-2 rounded-full ${PLATFORM_BAR_COLOR[p]}`} />
            {PLATFORM_LABEL[p]}
          </span>
        ))}
      </div>

      <div className="space-y-3">
        {options.map((opt, i) => {
          const pct = totalVotes > 0 ? Math.round((opt.votes / totalVotes) * 100) : 0;
          const isWinner = isEnded && winnerIds.has(opt.id);

          return (
            <div key={opt.id}>
              <div className="flex justify-between gap-2 text-sm mb-1">
                <span className={`font-medium min-w-0 break-words ${isWinner ? "text-indigo-300" : "text-zinc-300"}`}>
                  <span className="text-zinc-500 mr-1.5">{i + 1}.</span>
                  {opt.label}
                  {isWinner && " 🏆"}
                </span>
                <span className="text-zinc-400 tabular-nums shrink-0">
                  {opt.votes} <span className="text-zinc-600">({pct}%)</span>
                </span>
              </div>
              <div
                className={`w-full bg-zinc-800 rounded-full h-2.5 overflow-hidden ${
                  isWinner ? "ring-1 ring-indigo-400" : ""
                }`}
              >
                <div
                  className="h-full flex transition-all duration-500"
                  style={{ width: `${pct}%` }}
                >
                  {VOTE_PLATFORMS.map((p) => {
                    const platformVotes = opt.votesByPlatform?.[p] ?? 0;
                    if (platformVotes === 0) return null;
                    const segPct = opt.votes > 0 ? (platformVotes / opt.votes) * 100 : 0;
                    return (
                      <div
                        key={p}
                        className={`h-full ${PLATFORM_BAR_COLOR[p]}`}
                        style={{ width: `${segPct}%` }}
                      />
                    );
                  })}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <p className="text-zinc-500 text-xs text-right">
        {totalVotes} {t(totalVotes !== 1 ? "common.votoPlural" : "common.votoSingular")}
      </p>
    </div>
  );
}
