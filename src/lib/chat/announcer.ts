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
// Kept on globalThis rather than in a module variable: a dev hot reload re-executes this module
// (it imports the store), which would reset a module variable to null while the registering
// effect in useChatConnections doesn't run again — every announcement would then be dropped.
type Sender = (message: string) => void;
const holder = globalThis as typeof globalThis & { __chatAnnouncer?: Sender | null };

// Returns the unregister function for the effect's cleanup. It only clears the slot if it still
// holds this same sender: on a hot reload the old effect's cleanup can run after the new effect
// already registered, and must not wipe the newer registration.
export function registerChatAnnouncer(send: Sender): () => void {
  holder.__chatAnnouncer = send;
  return () => {
    if (holder.__chatAnnouncer === send) holder.__chatAnnouncer = null;
  };
}

// Posts to every chat that supports posting (Twitch and Kick, via the bot accounts — YouTube is
// read-only), honoring the "Anunciar no chat" setting.
export function announceInChat(message: string) {
  if (!usePollStore.getState().settings.announceInChat) return;
  const send = holder.__chatAnnouncer;
  if (!send) {
    console.warn("[announce] sem conexão de chat registrada — mensagem não enviada:", message);
    return;
  }
  send(hardTruncate(message));
}
