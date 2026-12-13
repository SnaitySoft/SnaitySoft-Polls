import { useEffect, useState } from "react";
import {
  ListLayoutKey,
  ListSizeKey,
  DEFAULT_LIST_LAYOUT,
  DEFAULT_LIST_SIZE,
  DEFAULT_SHOW_WINNER_CARD,
  DEFAULT_ENTRY_MINUTES,
  DEFAULT_SOUND_ENABLED,
  DEFAULT_SOUND_VOLUME,
  LIST_LAYOUTS,
  LIST_SIZE_OPTIONS,
  clampEntryMinutes,
  DEFAULT_CHAT_WEIGHT_RULES,
  SUBSCRIBER_MULTIPLIER_OPTIONS,
} from "@/lib/roulette/engine";

const STORAGE_KEY = "roulette-customization";

interface StoredCustomization {
  layout: ListLayoutKey;
  size: ListSizeKey;
  entryMinutes: number;
  showWinnerCard: boolean;
  soundEnabled: boolean;
  soundVolume: number;
  onePerPerson: boolean;
  subscriberMultiplier: number;
  // Custom overlay titles per mode; "" means the default ("Sorteio de lista" / "Sorteio: !palavra").
  listTitle: string;
  chatTitle: string;
}

// Fits the header tab in two lines (three in slim) — see .title in RouletteList.module.css.
export const MAX_TITLE_LENGTH = 40;
const readTitle = (v: unknown) => (typeof v === "string" ? v.slice(0, MAX_TITLE_LENGTH) : "");

const DEFAULTS: StoredCustomization = {
  layout: DEFAULT_LIST_LAYOUT,
  size: DEFAULT_LIST_SIZE,
  entryMinutes: DEFAULT_ENTRY_MINUTES,
  showWinnerCard: DEFAULT_SHOW_WINNER_CARD,
  soundEnabled: DEFAULT_SOUND_ENABLED,
  soundVolume: DEFAULT_SOUND_VOLUME,
  onePerPerson: DEFAULT_CHAT_WEIGHT_RULES.onePerPerson,
  subscriberMultiplier: DEFAULT_CHAT_WEIGHT_RULES.subscriberMultiplier,
  listTitle: "",
  chatTitle: "",
};

function isValidLayout(v: unknown): v is ListLayoutKey {
  return typeof v === "string" && v in LIST_LAYOUTS;
}

function isValidSize(v: unknown): v is ListSizeKey {
  return typeof v === "string" && LIST_SIZE_OPTIONS.some((o) => o.key === v);
}

// Reads synchronously so useState's lazy initializer can pick it up on the very first render —
// no mount effect needed, so there's no flash of default values before the stored ones apply.
// Throws (and falls back to defaults) during Next.js's static-export prerendering pass in Node,
// same as useTranslation's detectSystemLocale, since `localStorage` doesn't exist there either.
// Fields left over from the old wheel (theme, customColors, showLabels, durationMs) are simply
// ignored; `wheelSize` is still read as a fallback so a saved size carries over to the list.
function readStored(): StoredCustomization {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULTS;
    const parsed = JSON.parse(raw) as Partial<StoredCustomization> & { wheelSize?: unknown };
    const size = parsed.size ?? parsed.wheelSize;
    return {
      layout: isValidLayout(parsed.layout) ? parsed.layout : DEFAULTS.layout,
      size: isValidSize(size) ? size : DEFAULTS.size,
      entryMinutes:
        typeof parsed.entryMinutes === "number" ? clampEntryMinutes(parsed.entryMinutes) : DEFAULTS.entryMinutes,
      showWinnerCard:
        typeof parsed.showWinnerCard === "boolean" ? parsed.showWinnerCard : DEFAULTS.showWinnerCard,
      soundEnabled: typeof parsed.soundEnabled === "boolean" ? parsed.soundEnabled : DEFAULTS.soundEnabled,
      soundVolume:
        typeof parsed.soundVolume === "number" && parsed.soundVolume >= 0 && parsed.soundVolume <= 100
          ? parsed.soundVolume
          : DEFAULTS.soundVolume,
      onePerPerson: typeof parsed.onePerPerson === "boolean" ? parsed.onePerPerson : DEFAULTS.onePerPerson,
      subscriberMultiplier: (SUBSCRIBER_MULTIPLIER_OPTIONS as readonly unknown[]).includes(parsed.subscriberMultiplier)
        ? (parsed.subscriberMultiplier as number)
        : DEFAULTS.subscriberMultiplier,
      listTitle: readTitle(parsed.listTitle),
      chatTitle: readTitle(parsed.chatTitle),
    };
  } catch {
    return DEFAULTS;
  }
}

// Purely a per-device preference (layout/size of the draw, default entry period) — kept in
// localStorage rather than the app's Tauri-backed Settings store, since it doesn't need to
// round-trip through Rust or be part of the "clear all app data" reset.
export function useRouletteCustomization() {
  const [layout, setLayout] = useState<ListLayoutKey>(() => readStored().layout);
  const [size, setSize] = useState<ListSizeKey>(() => readStored().size);
  const [entryMinutes, setEntryMinutes] = useState(() => readStored().entryMinutes);
  const [showWinnerCard, setShowWinnerCard] = useState(() => readStored().showWinnerCard);
  const [soundEnabled, setSoundEnabled] = useState(() => readStored().soundEnabled);
  const [soundVolume, setSoundVolume] = useState(() => readStored().soundVolume);
  const [onePerPerson, setOnePerPerson] = useState(() => readStored().onePerPerson);
  const [subscriberMultiplier, setSubscriberMultiplier] = useState(() => readStored().subscriberMultiplier);
  const [listTitle, setListTitle] = useState(() => readStored().listTitle);
  const [chatTitle, setChatTitle] = useState(() => readStored().chatTitle);

  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          layout,
          size,
          entryMinutes,
          showWinnerCard,
          soundEnabled,
          soundVolume,
          onePerPerson,
          subscriberMultiplier,
          listTitle,
          chatTitle,
        })
      );
    } catch {
      // ignore — this is a convenience preference, not critical state
    }
  }, [layout, size, entryMinutes, showWinnerCard, soundEnabled, soundVolume, onePerPerson, subscriberMultiplier, listTitle, chatTitle]);

  return {
    layout,
    setLayout,
    size,
    setSize,
    entryMinutes,
    setEntryMinutes,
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
  };
}
