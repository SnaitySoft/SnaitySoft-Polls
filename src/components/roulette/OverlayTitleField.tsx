"use client";

import { useTranslation } from "@/lib/i18n/useTranslation";
import { MAX_TITLE_LENGTH } from "@/hooks/useRouletteCustomization";

// Custom title shown in the giveaway's header tab (dashboard + OBS overlay). Left empty, the
// mode's default title is used — shown as the placeholder so the streamer sees what they'd get.
export function OverlayTitleField({
  value,
  onChange,
  defaultTitle,
}: {
  value: string;
  onChange: (title: string) => void;
  defaultTitle: string;
}) {
  const { t } = useTranslation();
  return (
    <div>
      <label className="text-zinc-400 text-xs uppercase tracking-wide block mb-1">
        {t("roulette.tituloOverlay")}
      </label>
      <input
        type="text"
        value={value}
        maxLength={MAX_TITLE_LENGTH}
        onChange={(e) => onChange(e.target.value)}
        placeholder={defaultTitle}
        className="w-full bg-zinc-800 border border-zinc-600 rounded-lg px-3 py-2 text-white placeholder-zinc-500 focus:outline-none focus:border-indigo-500"
      />
    </div>
  );
}
