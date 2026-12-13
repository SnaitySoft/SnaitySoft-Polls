import { VotePlatform } from "@/lib/poll/types";

export type GiveawayMode = "lista" | "chat";

// A giveaway set up once and reused with one click — saved per mode.
export interface ListGiveawayPreset {
  id: string;
  mode: "lista";
  name: string;
  title: string; // custom overlay title ("" = default)
  items: string[];
  createdAt: number;
}

export interface ChatGiveawayPreset {
  id: string;
  mode: "chat";
  name: string;
  title: string;
  keyword: string;
  entryMinutes: number;
  onePerPerson: boolean;
  subscriberMultiplier: number;
  createdAt: number;
}

export type GiveawayPreset = ListGiveawayPreset | ChatGiveawayPreset;

export interface GiveawayParticipant {
  id?: string; // entry id (chat: "platform:userid") — names can repeat across platforms
  label: string;
  weight: number;
  platforms: VotePlatform[];
  subscriber?: boolean;
}

// One finished draw, as revealed — kept so the streamer can prove who was in it.
export interface GiveawayRecord {
  id: string;
  mode: GiveawayMode;
  title: string; // the title shown on the overlay for that draw
  keyword?: string; // chat mode
  timestamp: number;
  winner: GiveawayParticipant;
  participants: GiveawayParticipant[];
}

export const MAX_GIVEAWAY_HISTORY = 100;
export const MAX_PRESET_NAME_LENGTH = 40;

export function newGiveawayId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
