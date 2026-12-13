import { load, Store } from "@tauri-apps/plugin-store";
import { PollTemplate, PollResult } from "@/lib/poll/types";
import { GiveawayPreset, GiveawayRecord } from "@/lib/roulette/saved";

const STORE_FILE = "polls-data.json";

let _store: Store | null = null;

async function getStore(): Promise<Store> {
  if (!_store) _store = await load(STORE_FILE, { autoSave: false });
  return _store;
}

// Giveaway presets/history live in the same file as poll templates/history — same load guard,
// same "clear all data" reset.
export interface PollsData {
  templates: PollTemplate[];
  history: PollResult[];
  giveawayPresets: GiveawayPreset[];
  giveawayHistory: GiveawayRecord[];
}

// Throws if the store can't be read. Callers must NOT fall back to saving defaults on failure:
// that would overwrite the real file (logins, history) with empty values.
export async function loadPollsData(): Promise<Partial<PollsData>> {
  const store = await getStore();
  const result: Partial<PollsData> = {};

  const templates = await store.get<PollTemplate[]>("templates");
  const history = await store.get<PollResult[]>("history");
  const giveawayPresets = await store.get<GiveawayPreset[]>("giveawayPresets");
  const giveawayHistory = await store.get<GiveawayRecord[]>("giveawayHistory");

  if (templates) result.templates = templates;
  if (history) result.history = history;
  if (giveawayPresets) result.giveawayPresets = giveawayPresets;
  if (giveawayHistory) result.giveawayHistory = giveawayHistory;

  return result;
}

export async function savePollsData(data: PollsData): Promise<void> {
  const store = await getStore();
  await store.set("templates", data.templates);
  await store.set("history", data.history);
  await store.set("giveawayPresets", data.giveawayPresets);
  await store.set("giveawayHistory", data.giveawayHistory);
  await store.save();
}
