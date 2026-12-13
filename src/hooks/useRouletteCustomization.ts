import { useSyncExternalStore } from "react";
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
  DEFAULT_SPIN_SECONDS,
  clampSpinSeconds,
  DEFAULT_CHAT_WEIGHT_RULES,
  SUBSCRIBER_MULTIPLIER_OPTIONS,
} from "@/lib/roulette/engine";

const STORAGE_KEY = "roulette-customization";

interface StoredCustomization {
  layout: ListLayoutKey;
  size: ListSizeKey;
  entryMinutes: number;
  spinSeconds: number; // reel animation length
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
  spinSeconds: DEFAULT_SPIN_SECONDS,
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
      spinSeconds:
        typeof parsed.spinSeconds === "number" ? clampSpinSeconds(parsed.spinSeconds) : DEFAULTS.spinSeconds,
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

// A tiny external store over localStorage, read through useSyncExternalStore. The page is
// prerendered (static export) without localStorage, so the first client render must match that
// HTML: React renders the defaults (getServerSnapshot) while hydrating, then switches to the
// stored values. Reading localStorage straight in a useState initializer instead made the first
// client render differ from the HTML (e.g. a saved title) and broke hydration.
let current: StoredCustomization | null = null;
const listeners = new Set<() => void>();

function getSnapshot(): StoredCustomization {
  return (current ??= readStored());
}

function getServerSnapshot(): StoredCustomization {
  return DEFAULTS;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function update(patch: Partial<StoredCustomization>) {
  current = { ...getSnapshot(), ...patch };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
  } catch {
    // ignore — this is a convenience preference, not critical state
  }
  listeners.forEach((l) => l());
}

const setter =
  <K extends keyof StoredCustomization>(key: K) =>
  (value: StoredCustomization[K]) =>
    update({ [key]: value } as Partial<StoredCustomization>);

const setters = {
  setLayout: setter("layout"),
  setSize: setter("size"),
  setEntryMinutes: setter("entryMinutes"),
  setSpinSeconds: setter("spinSeconds"),
  setShowWinnerCard: setter("showWinnerCard"),
  setSoundEnabled: setter("soundEnabled"),
  setSoundVolume: setter("soundVolume"),
  setOnePerPerson: setter("onePerPerson"),
  setSubscriberMultiplier: setter("subscriberMultiplier"),
  setListTitle: setter("listTitle"),
  setChatTitle: setter("chatTitle"),
};

// Purely a per-device preference (layout/size of the draw, default entry period, titles) — kept
// in localStorage rather than the app's Tauri-backed Settings store, since it doesn't need to
// round-trip through Rust or be part of the "clear all app data" reset.
export function useRouletteCustomization() {
  const values = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  return { ...values, ...setters };
}
