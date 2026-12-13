import { ChatMessage } from "@/lib/poll/types";
import { translate } from "@/lib/i18n/useTranslation";

// Kick's official API only delivers incoming chat messages via webhooks, which need a
// public HTTPS URL — not viable for a local desktop app. Reading instead uses the same
// public Pusher WebSocket kick.com's own site connects to. This is unofficial and could
// change without notice; if it stops working, that's the first place to look.
// The app key was rotated in Oct 2026 (old 32cbd69e4b950bf97679 now closes with
// 4001 "App key ... not in this cluster"); if that error shows up again, the key moved again.
const PUSHER_WS_URL =
  "wss://ws-us2.pusher.com/app/34bf7a0ff419a2a775b9?protocol=7&client=js&version=8.4.0&flash=false";
const RECONNECT_DELAY_MS = 3000;

interface KickChatMessagePayload {
  id: string;
  content: string;
  created_at?: string;
  sender?: KickSender;
  user?: KickSender;
}

interface KickSender {
  id: number;
  username: string;
  identity?: { badges?: { type?: string }[] };
}

const KICK_SUBSCRIBER_BADGES = new Set(["subscriber", "founder"]);

export class KickChatConnector {
  private username: string;
  private broadcasterUserId: number;
  private onMessage: (msg: ChatMessage) => void;
  private onStatusChange: (status: "disconnected" | "connecting" | "connected" | "error") => void;
  private getAccessToken: () => Promise<string | null>;

  private ws: WebSocket | null = null;
  private chatroomId: number | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;

  // Unlike Twitch's tmi.js (which flags self-sent messages so we can drop them), Kick's
  // Pusher feed echoes back everything posted in the chatroom — including our own say()
  // announcements — with no "this was me" marker. We can't filter by sender id either,
  // since that's the same account a streamer legitimately votes from when testing with
  // their own bot. Instead, track the exact text of what we just sent and swallow the
  // next matching echo from that account within a short window.
  private pendingSentTexts = new Map<string, number>(); // content -> expiry ms
  private static readonly ECHO_WINDOW_MS = 5000;

  constructor(
    username: string,
    broadcasterUserId: number,
    onMessage: (msg: ChatMessage) => void,
    onStatusChange: (s: "disconnected" | "connecting" | "connected" | "error") => void,
    getAccessToken: () => Promise<string | null>
  ) {
    this.username = username.toLowerCase();
    this.broadcasterUserId = broadcasterUserId;
    this.onMessage = onMessage;
    this.onStatusChange = onStatusChange;
    this.getAccessToken = getAccessToken;
  }

  async connect() {
    this.stopped = false;
    this.onStatusChange("connecting");
    try {
      this.chatroomId = await this.fetchChatroomId();
      this.openSocket();
    } catch {
      this.onStatusChange("error");
    }
  }

  private async fetchChatroomId(): Promise<number> {
    const res = await fetch(`https://kick.com/api/v2/channels/${this.username}`);
    if (!res.ok) throw new Error("Kick channel fetch failed");
    const data = await res.json();
    const id: number | undefined = data?.chatroom?.id;
    if (!id) throw new Error("Kick chatroom not found");
    return id;
  }

  private openSocket() {
    if (this.stopped || !this.chatroomId) return;

    const ws = new WebSocket(PUSHER_WS_URL);
    this.ws = ws;

    ws.onopen = () => {
      // Kick's site itself subscribes to several variants of this channel name, but only
      // the ".v2" one actually carries ChatMessageEvent — confirmed by sniffing kick.com's
      // own WebSocket traffic directly, since third-party docs for this got it wrong.
      ws.send(
        JSON.stringify({
          event: "pusher:subscribe",
          data: { channel: `chatrooms.${this.chatroomId}.v2` },
        })
      );
    };

    ws.onmessage = (evt) => {
      try {
        const outer = JSON.parse(evt.data);
        // Only report "connected" once Pusher confirms the subscription — an open socket
        // alone isn't proof, since a rejected app key still opens before erroring out.
        if (outer.event === "pusher_internal:subscription_succeeded") {
          this.onStatusChange("connected");
          return;
        }
        if (outer.event === "pusher:error") {
          console.error("[kick] pusher error", outer.data);
          this.onStatusChange("error");
          return;
        }
        if (outer.event !== "App\\Events\\ChatMessageEvent") return;

        const payload: KickChatMessagePayload = JSON.parse(outer.data);
        const sender = payload.sender ?? payload.user;
        if (!sender) return;

        if (sender.id === this.broadcasterUserId) {
          const expiry = this.pendingSentTexts.get(payload.content);
          if (expiry !== undefined) {
            this.pendingSentTexts.delete(payload.content);
            if (expiry > Date.now()) return; // echo of our own say() — not a viewer message
          }
        }

        const msg: ChatMessage = {
          platform: "kick",
          userId: String(sender.id),
          username: sender.username,
          text: payload.content,
          timestamp: payload.created_at ? new Date(payload.created_at).getTime() : Date.now(),
          isSubscriber: (sender.identity?.badges ?? []).some((b) => KICK_SUBSCRIBER_BADGES.has(b.type ?? "")),
        };
        this.onMessage(msg);
      } catch {
        // not a chat message frame (ping, subscription ack, etc.) — ignore
      }
    };

    ws.onclose = (evt) => {
      if (this.ws === ws) this.ws = null;
      if (this.stopped) return;
      // Pusher 4000–4099 close codes are permanent (bad app key, over quota…) — retrying
      // the same URL can't succeed, so stay in "error" instead of looping every 3s.
      if (evt.code >= 4000 && evt.code < 4100) {
        console.error(`[kick] pusher closed ${evt.code}: ${evt.reason}`);
        this.onStatusChange("error");
        return;
      }
      this.onStatusChange("disconnected");
      this.reconnectTimer = setTimeout(() => this.openSocket(), RECONNECT_DELAY_MS);
    };
  }

  disconnect() {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.ws?.close();
    this.ws = null;
    this.chatroomId = null;
    this.pendingSentTexts.clear();
    this.onStatusChange("disconnected");
  }

  async say(message: string) {
    try {
      const accessToken = await this.getAccessToken();
      if (!accessToken) {
        console.error(translate("log.kickSayNoToken"));
        return;
      }

      const res = await fetch("https://api.kick.com/public/v1/chat", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          content: message,
          type: "user",
          broadcaster_user_id: this.broadcasterUserId,
        }),
      });

      if (!res.ok) {
        const body = await res.text().catch(() => "");
        console.error(
          translate("log.kickSayHttpError", { status: res.status, statusText: res.statusText, body })
        );
      } else {
        this.pendingSentTexts.set(message, Date.now() + KickChatConnector.ECHO_WINDOW_MS);
      }
    } catch (e) {
      // best-effort — chat announcement failures shouldn't break the poll flow
      console.error(translate("log.kickSayException"), e);
    }
  }
}
