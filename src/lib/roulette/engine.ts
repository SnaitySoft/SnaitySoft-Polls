import { ChatMessage } from "@/lib/poll/types";

// The draw is shown as a vertical "slot reel": the list scrolls past a fixed highlight bar in
// the middle and stops with the winner inside it. Each layout is one of the mockup's variants —
// how many rows are visible around the highlight and how tall each row is (at scale 1).
// src-tauri/src/overlay.rs keeps an identical copy of these numbers for the OBS overlay.
export const LIST_LAYOUTS = {
  completa: { visibleRows: 11, rowPx: 46 }, // tall card with header + participant footer
  slim: { visibleRows: 5, rowPx: 34 }, // narrow column for a corner of the screen
  compacta: { visibleRows: 1, rowPx: 52 }, // single-line lower third
} as const;
export type ListLayoutKey = keyof typeof LIST_LAYOUTS;
export const LIST_LAYOUT_KEYS = Object.keys(LIST_LAYOUTS) as ListLayoutKey[];
export const DEFAULT_LIST_LAYOUT: ListLayoutKey = "completa";

export const LIST_SIZE_OPTIONS = [
  { key: "padrao", scale: 1 },
  { key: "grande", scale: 1.25 },
  { key: "enorme", scale: 1.5 },
] as const;
export type ListSizeKey = (typeof LIST_SIZE_OPTIONS)[number]["key"];
export const DEFAULT_LIST_SIZE: ListSizeKey = "padrao";

export function listScaleFor(size: ListSizeKey): number {
  return LIST_SIZE_OPTIONS.find((o) => o.key === size)?.scale ?? 1;
}

export const DEFAULT_SHOW_WINNER_CARD = true;

// ---- Reel animation math — mirrored line for line in overlay.rs so both stop in lockstep ----
//
// The reel position `p` is measured in rows: the entry at index mod(round(p), n) sits in the
// highlight. A spin always travels the same number of rows for a given spinId/duration (not
// "n full laps"), ending at p = winnerIndex — so a 500-person chat draw scrolls at the same
// speed as a 5-item list. The jump from the resting preview to the spin's start position
// happens under full motion blur, so it never reads as a jump.

// Rows travelled per 5s of draw — scaled by the duration so a longer draw scrolls further at the
// same top speed instead of the same distance in slow motion. (The 5000 is a fixed reference,
// not the default duration; overlay.rs uses the same literal.)
export function reelTravelRows(spinId: number, durationMs: number): number {
  return Math.round((24 + 4 * (spinId % 3)) * (durationMs / 5000));
}

// easeOutQuart: fast start, long smooth deceleration into the result.
export function reelEase(t: number): number {
  return 1 - Math.pow(1 - t, 4);
}

// Reel position at time t (0..1) of a spin landing on winnerIndex.
export function reelPositionAt(t: number, winnerIndex: number, travel: number): number {
  return winnerIndex - travel + travel * reelEase(Math.min(1, Math.max(0, t)));
}

// Motion blur in px, from the reel's actual speed (the derivative of reelEase) — strongest at
// the start, fading to sharp as the reel settles, like the mockup's "Sorteando" state.
export function reelBlurPx(t: number, travel: number, durationMs: number): number {
  const rowsPerSec = (travel * 4 * Math.pow(1 - Math.min(1, t), 3)) / (durationMs / 1000);
  return Math.min(4, rowsPerSec * 0.12);
}

export function mod(i: number, n: number): number {
  return ((i % n) + n) % n;
}

// How long the list scrolls before stopping on the winner ("Duração da animação" in Personalizar).
// Carried in each broadcast payload so the OBS overlay — reel, ticks and winner sound — runs for
// exactly the same time as the dashboard. The distance scrolled grows with it (reelTravelRows),
// so a longer draw keeps the same speed and just builds more suspense.
export const SPIN_SECONDS_OPTIONS = [5, 8, 12, 20] as const;
export const DEFAULT_SPIN_SECONDS = 8;
export const MIN_SPIN_SECONDS = 3;
export const MAX_SPIN_SECONDS = 30;

// Id for a new draw. The overlay only animates a spinId it hasn't shown yet (so a repeated
// payload doesn't replay the draw), so ids must never repeat — not between the two modes, which
// used to count from 1 each (a list draw right after a chat draw reused id 1 and didn't animate),
// and not across app restarts while the overlay stays open. Clock-based, strictly increasing.
let lastSpinId = 0;
export function newSpinId(): number {
  lastSpinId = Math.max(Date.now(), lastSpinId + 1);
  return lastSpinId;
}

export function clampSpinSeconds(sec: number): number {
  return Math.min(MAX_SPIN_SECONDS, Math.max(MIN_SPIN_SECONDS, Math.round(sec)));
}

// Chat giveaway entry period: how long chat can join by typing the keyword before the draw
// runs on its own. Presets plus a free "Personalizado" field, in minutes.
export const ENTRY_MINUTE_OPTIONS = [1, 3, 5, 10] as const;
export const DEFAULT_ENTRY_MINUTES = 5;
export const MIN_ENTRY_MINUTES = 1;
export const MAX_ENTRY_MINUTES = 60;

export function clampEntryMinutes(min: number): number {
  return Math.min(MAX_ENTRY_MINUTES, Math.max(MIN_ENTRY_MINUTES, Math.round(min)));
}

export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export const DEFAULT_SOUND_ENABLED = true;
// 0-100, mirrors how the overlay's Audio elements set their own `volume` (see overlay.rs's
// playTick/playWinSound) — kept as a percentage here since that's what the slider shows.
export const DEFAULT_SOUND_VOLUME = 70;

export interface RouletteEntry {
  id: string; // normalized key — lowercased username (chat mode) or lowercased item text (list mode)
  label: string;
  weight: number;
  platforms: ChatMessage["platform"][];
  // Chat mode only: how many keyword messages this person sent, and whether any of them came
  // from a subscriber/member. Kept raw so the weight can be recomputed when the rules change.
  messages?: number;
  subscriber?: boolean;
}

// How chances are counted in the chat giveaway.
export interface ChatWeightRules {
  onePerPerson: boolean; // true: one chance per person · false: one chance per keyword message
  subscriberMultiplier: number; // 1 = no bonus; e.g. 2 = subscribers/members count double
}

export const SUBSCRIBER_MULTIPLIER_OPTIONS = [1, 2, 3, 5] as const;
export const DEFAULT_CHAT_WEIGHT_RULES: ChatWeightRules = { onePerPerson: true, subscriberMultiplier: 1 };

export function chatEntryWeight(entry: RouletteEntry, rules: ChatWeightRules): number {
  const base = rules.onePerPerson ? 1 : Math.max(1, entry.messages ?? entry.weight);
  return entry.subscriber ? base * Math.max(1, rules.subscriberMultiplier) : base;
}

export function applyChatWeights(entries: RouletteEntry[], rules: ChatWeightRules): RouletteEntry[] {
  return entries.map((e) => {
    const weight = chatEntryWeight(e, rules);
    return weight === e.weight ? e : { ...e, weight };
  });
}

// Adds one chat message to a giveaway's participants if it contains the keyword. Each account is
// its own participant, keyed by platform + user id: the app can't tell that two accounts belong
// to the same person, and matching by name would both merge different people who share a nick
// across platforms and still let one person with two different nicks in twice. The stored
// `weight` is the raw message count — pass the entries through applyChatWeights to get the
// weights a draw should use. Returns whether it counted.
export function addChatEntry(byUser: Map<string, RouletteEntry>, msg: ChatMessage, keyword: string): boolean {
  const needle = keyword.trim().toLowerCase();
  if (!needle || !msg.text.toLowerCase().includes(needle)) return false;
  const account = (msg.userId || msg.username).trim().toLowerCase();
  if (!account || !msg.username.trim()) return false;
  const key = `${msg.platform}:${account}`;

  const existing = byUser.get(key);
  if (existing) {
    // New object rather than mutating — entries already handed to React state stay untouched.
    const messages = (existing.messages ?? existing.weight) + 1;
    byUser.set(key, {
      ...existing,
      label: msg.username.trim(), // latest display name, in case they renamed mid-giveaway
      weight: messages,
      messages,
      subscriber: Boolean(existing.subscriber || msg.isSubscriber),
    });
  } else {
    byUser.set(key, {
      id: key,
      label: msg.username.trim(),
      weight: 1,
      messages: 1,
      subscriber: Boolean(msg.isSubscriber),
      platforms: [msg.platform],
    });
  }
  return true;
}

// Manual list mode — every item gets equal weight, blank lines are dropped, and duplicate
// items (case-insensitive) collapse into one entry so they don't silently double an item's odds.
export function buildEntriesFromList(items: string[]): RouletteEntry[] {
  const seen = new Set<string>();
  const entries: RouletteEntry[] = [];

  for (const raw of items) {
    const label = raw.trim();
    if (!label) continue;
    const key = label.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push({ id: key, label, weight: 1, platforms: [] });
  }

  return entries;
}

// Fisher–Yates on a copy. Only changes the order the list/reel shows — the winner is picked by
// pickWeightedWinner either way, so shuffling never changes anyone's odds.
export function shuffleEntries<T>(items: readonly T[], rng: () => number = Math.random): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function pickWeightedWinner(entries: RouletteEntry[], rng: () => number = Math.random): RouletteEntry {
  const total = entries.reduce((sum, e) => sum + e.weight, 0);
  let roll = rng() * total;
  for (const entry of entries) {
    roll -= entry.weight;
    if (roll <= 0) return entry;
  }
  return entries[entries.length - 1];
}
