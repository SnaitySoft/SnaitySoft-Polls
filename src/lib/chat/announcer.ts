import { usePollStore } from "@/store/usePollStore";

// Twitch's IRC PRIVMSG limit and Kick's documented POST /public/v1/chat "content" field both
// cap at 500 characters — this margin leaves room for encoding differences (unicode/emoji
// byte-length vs character count) rather than cutting it exactly at the wire.
export const MAX_ANNOUNCE_LENGTH = 480;

export function hardTruncate(message: string): string {
  return message.length > MAX_ANNOUNCE_LENGTH ? message.slice(0, MAX_ANNOUNCE_LENGTH - 1) + "…" : message;
}

// The connectors (and their bot logins) live in useChatConnections; it registers its sender
// here so features outside it — the giveaway — can post to chat without owning a connection.
let sender: ((message: string) => void) | null = null;

export function registerChatAnnouncer(send: ((message: string) => void) | null) {
  sender = send;
}

// Posts to every chat that supports posting (Twitch and Kick, via the bot accounts — YouTube is
// read-only), honoring the "Anunciar no chat" setting.
export function announceInChat(message: string) {
  if (!usePollStore.getState().settings.announceInChat) return;
  sender?.(hardTruncate(message));
}
