import { create } from "zustand";
import { Poll, PollResult, PollTemplate, ChatMessage } from "@/lib/poll/types";
import { createPoll, processVote, endPoll, serializePoll } from "@/lib/poll/engine";
import { translate } from "@/lib/i18n/useTranslation";
import { nextOverlaySeq } from "@/lib/overlaySeq";
import {
  GiveawayPreset,
  GiveawayRecord,
  ListGiveawayPreset,
  ChatGiveawayPreset,
  MAX_GIVEAWAY_HISTORY,
  newGiveawayId,
} from "@/lib/roulette/saved";

type NewGiveawayPreset = Omit<ListGiveawayPreset, "id" | "createdAt"> | Omit<ChatGiveawayPreset, "id" | "createdAt">;

export type ConnectionStatus = "disconnected" | "connecting" | "connected" | "error";
export type ChatPlatform = "twitch" | "youtube" | "kick";

export interface TwitchBotAuth {
  username: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: number; // epoch ms
}

// YouTube reading has no OAuth login — it scrapes the live chat straight from the pasted
// live URL/ID, so there's no bot account or token to manage, just this one config field.
export interface YouTubeConfig {
  liveUrl: string;
}

export interface KickBotAuth {
  username: string;
  userId: number;
  accessToken: string;
  refreshToken: string;
  expiresAt: number; // epoch ms
}

export const EMPTY_TWITCH_BOT: TwitchBotAuth = {
  username: "",
  accessToken: "",
  refreshToken: "",
  expiresAt: 0,
};

export const EMPTY_YOUTUBE_CONFIG: YouTubeConfig = {
  liveUrl: "",
};

export const EMPTY_KICK_BOT: KickBotAuth = {
  username: "",
  userId: 0,
  accessToken: "",
  refreshToken: "",
  expiresAt: 0,
};

export type Locale = "pt" | "en";

export interface Settings {
  locale: Locale;
  overlayPort: number;
  autoConnectTwitch: boolean;
  autoConnectYouTube: boolean;
  autoConnectKick: boolean;
  announceInChat: boolean;
  maxPollOptions: number;
  autoClearDelay: number; // seconds after a poll ends before preview/overlay auto-clear; 0 = never
  twitchBot: TwitchBotAuth;
  youtubeConfig: YouTubeConfig;
  kickBot: KickBotAuth;
}

export const DEFAULT_SETTINGS: Settings = {
  locale: "pt",
  overlayPort: 9898,
  autoConnectTwitch: false,
  autoConnectYouTube: false,
  autoConnectKick: false,
  announceInChat: true,
  maxPollOptions: 10,
  autoClearDelay: 0,
  twitchBot: EMPTY_TWITCH_BOT,
  youtubeConfig: EMPTY_YOUTUBE_CONFIG,
  kickBot: EMPTY_KICK_BOT,
};

interface PollStore {
  poll: Poll | null;
  lastResult: PollResult | null;
  templates: PollTemplate[];
  history: PollResult[];
  giveawayPresets: GiveawayPreset[];
  giveawayHistory: GiveawayRecord[];
  connections: {
    twitch: ConnectionStatus;
    youtube: ConnectionStatus;
    kick: ConnectionStatus;
  };
  settings: Settings;
  settingsLoaded: boolean;
  pollsDataLoaded: boolean;
  chatLog: ChatMessage[];
  onOverlayUpdate: ((json: string) => void) | null;

  // actions
  setSettings: (s: Partial<Settings>) => void;
  setSettingsLoaded: () => void;
  setPollsData: (data: {
    templates?: PollTemplate[];
    history?: PollResult[];
    giveawayPresets?: GiveawayPreset[];
    giveawayHistory?: GiveawayRecord[];
  }) => void;
  // Same mode + name replaces the existing preset (so "save" again updates it).
  saveGiveawayPreset: (preset: NewGiveawayPreset) => void;
  deleteGiveawayPreset: (id: string) => void;
  addGiveawayRecord: (record: Omit<GiveawayRecord, "id">) => void;
  deleteGiveawayRecord: (id: string) => void;
  clearGiveawayHistory: () => void;
  setPollsDataLoaded: () => void;
  setConnectionStatus: (platform: ChatPlatform, status: ConnectionStatus) => void;
  setOnOverlayUpdate: (cb: (json: string) => void) => void;
  startPoll: (question: string, labels: string[], durationSec: number, uniqueVotes: boolean) => void;
  endCurrentPoll: () => void;
  clearCurrentPoll: () => void;
  processMessage: (msg: ChatMessage) => void;
  clearLog: () => void;
  saveTemplate: (template: Omit<PollTemplate, "id" | "createdAt">) => void;
  deleteTemplate: (id: string) => void;
  deleteHistoryEntry: (pollId: string) => void;
  clearHistory: () => void;
  resetAllData: () => void;
}

let autoClearTimer: ReturnType<typeof setTimeout> | null = null;

function cancelAutoClear() {
  if (autoClearTimer) {
    clearTimeout(autoClearTimer);
    autoClearTimer = null;
  }
}

export const usePollStore = create<PollStore>((set, get) => ({
  poll: null,
  lastResult: null,
  templates: [],
  history: [],
  giveawayPresets: [],
  giveawayHistory: [],
  connections: { twitch: "disconnected", youtube: "disconnected", kick: "disconnected" },
  settings: DEFAULT_SETTINGS,
  settingsLoaded: false,
  pollsDataLoaded: false,
  chatLog: [],
  onOverlayUpdate: null,

  setSettings: (s) =>
    set((state) => ({ settings: { ...state.settings, ...s } })),

  setSettingsLoaded: () => set({ settingsLoaded: true }),

  setPollsData: (data) =>
    set((state) => ({
      templates: data.templates ?? state.templates,
      history: data.history ?? state.history,
      giveawayPresets: data.giveawayPresets ?? state.giveawayPresets,
      giveawayHistory: data.giveawayHistory ?? state.giveawayHistory,
    })),

  saveGiveawayPreset: (preset) =>
    set((state) => {
      const existing = state.giveawayPresets.find(
        (p) => p.mode === preset.mode && p.name.trim().toLowerCase() === preset.name.trim().toLowerCase()
      );
      const saved = { ...preset, id: existing?.id ?? newGiveawayId(), createdAt: Date.now() } as GiveawayPreset;
      return {
        giveawayPresets: [saved, ...state.giveawayPresets.filter((p) => p.id !== saved.id)],
      };
    }),

  deleteGiveawayPreset: (id) =>
    set((state) => ({ giveawayPresets: state.giveawayPresets.filter((p) => p.id !== id) })),

  addGiveawayRecord: (record) =>
    set((state) => ({
      giveawayHistory: [{ ...record, id: newGiveawayId() }, ...state.giveawayHistory].slice(0, MAX_GIVEAWAY_HISTORY),
    })),

  deleteGiveawayRecord: (id) =>
    set((state) => ({ giveawayHistory: state.giveawayHistory.filter((r) => r.id !== id) })),

  clearGiveawayHistory: () => set({ giveawayHistory: [] }),

  setPollsDataLoaded: () => set({ pollsDataLoaded: true }),

  setConnectionStatus: (platform, status) => {
    console.log(translate("log.connectionStatus", { platform, status }));
    set((state) => ({
      connections: { ...state.connections, [platform]: status },
    }));
  },

  setOnOverlayUpdate: (cb) => set({ onOverlayUpdate: cb }),

  startPoll: (question, labels, durationSec, uniqueVotes) => {
    cancelAutoClear();
    const poll = createPoll(question, labels, durationSec, uniqueVotes);
    console.log(
      translate("log.pollStarted", {
        question,
        options: JSON.stringify(labels),
        duration: durationSec,
        unique: String(uniqueVotes),
      })
    );
    set({ poll, lastResult: null });
    get().onOverlayUpdate?.(JSON.stringify({ type: "poll_update", data: serializePoll(poll), seq: nextOverlaySeq() }));
  },

  endCurrentPoll: () => {
    const { poll } = get();
    if (!poll) return;
    const result = endPoll(poll);
    console.log(
      translate("log.pollEnded", {
        question: poll.question,
        winner: result.winners?.length
          ? result.winners.map((w) => w.label).join(" | ")
          : translate("log.pollEndedNoWinner"),
        total: result.totalVotes,
      })
    );
    set((state) => ({
      poll: { ...poll, status: "ended" },
      lastResult: result,
      history: [result, ...state.history].slice(0, 200),
    }));
    get().onOverlayUpdate?.(
      JSON.stringify({ type: "poll_ended", data: { ...serializePoll(poll), result }, seq: nextOverlaySeq() })
    );

    cancelAutoClear();
    const delay = get().settings.autoClearDelay;
    if (delay > 0) {
      autoClearTimer = setTimeout(() => get().clearCurrentPoll(), delay * 1000);
    }
  },

  clearCurrentPoll: () => {
    cancelAutoClear();
    console.log(translate("log.pollCleared"));
    set({ poll: null, lastResult: null });
    get().onOverlayUpdate?.(JSON.stringify({ type: "poll_cleared", data: null, seq: nextOverlaySeq() }));
  },

  processMessage: (msg) => {
    const { poll } = get();

    set((state) => ({
      chatLog: [msg, ...state.chatLog].slice(0, 100),
    }));

    if (!poll || poll.status !== "active") return;

    const wasDuplicate = poll.uniqueVotes && poll.voters.has(msg.userId);
    const { voted, updatedOptions } = processVote(poll, msg.userId, msg.username, msg.text, msg.platform);
    console.log("[vote]", {
      platform: msg.platform,
      userId: msg.userId,
      username: msg.username,
      text: msg.text,
      voted,
      rejectedAsDuplicate: wasDuplicate,
    });
    if (voted) {
      const updatedPoll = { ...poll, options: updatedOptions };
      set({ poll: updatedPoll });
      get().onOverlayUpdate?.(
        JSON.stringify({ type: "poll_update", data: serializePoll(updatedPoll), seq: nextOverlaySeq() })
      );
    }
  },

  clearLog: () => set({ chatLog: [] }),

  saveTemplate: (template) => {
    console.log(translate("log.templateSaved", { question: template.question }));
    set((state) => ({
      templates: [
        { ...template, id: `tpl-${Date.now()}`, createdAt: Date.now() },
        ...state.templates,
      ],
    }));
  },

  deleteTemplate: (id) => {
    console.log(translate("log.templateDeleted", { id }));
    set((state) => ({ templates: state.templates.filter((t) => t.id !== id) }));
  },

  deleteHistoryEntry: (pollId) => {
    console.log(translate("log.historyEntryDeleted", { id: pollId }));
    set((state) => ({ history: state.history.filter((h) => h.poll.id !== pollId) }));
  },

  clearHistory: () => {
    console.log(translate("log.historyCleared"));
    set({ history: [] });
  },

  resetAllData: () => {
    console.log(translate("log.allDataReset"));
    set({ settings: DEFAULT_SETTINGS, templates: [], history: [], giveawayPresets: [], giveawayHistory: [] });
  },
}));
