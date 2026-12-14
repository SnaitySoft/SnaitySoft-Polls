use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        Query, State,
    },
    http::header,
    response::{Html, IntoResponse},
    routing::get,
    Router,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use futures_util::{SinkExt, StreamExt};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use tokio::sync::{broadcast, Mutex};

use crate::oauth::{CallbackParams, OAuthCoordinator};

const LOGO_PNG: &[u8] = include_bytes!("../icons/128x128.png");
// The giveaway's sound effects are synthesized in the page itself (Web Audio — see playTick /
// playWinSound in overlay_html), so there are no audio files to embed.

pub type OverlayTx = broadcast::Sender<String>;

pub struct OverlayState {
    pub tx: OverlayTx,
    pub last: Mutex<Option<String>>,
    pub port: u16,
    pub oauth: OAuthCoordinator,
    last_seq: AtomicU64,
}

impl OverlayState {
    pub fn new(tx: OverlayTx, port: u16) -> Arc<Self> {
        Arc::new(Self {
            tx,
            last: Mutex::new(None),
            port,
            oauth: OAuthCoordinator::default(),
            last_seq: AtomicU64::new(0),
        })
    }

    // Every browser-side broadcast is its own fire-and-forget `invoke` call (see
    // src/lib/roulette/overlay.ts and usePollStore.ts) — nothing awaits the previous one before
    // starting the next. Several issued in quick succession (e.g. one component's unmount
    // "cleared" racing the next component's mount "preview" on a section/mode switch) can have
    // their async IPC round-trips land here out of order, leaving a stale message as the cached
    // `last` state a newly connecting OBS browser source gets replayed. Each payload carries a
    // monotonically increasing `seq` (src/lib/overlaySeq.ts); dropping anything that doesn't
    // strictly advance it makes the outcome depend on send order, not arrival order. A payload
    // with no parseable `seq` (a malformed or future non-JS caller) is always accepted.
    pub async fn broadcast(&self, msg: String) {
        if let Ok(value) = serde_json::from_str::<serde_json::Value>(&msg) {
            if let Some(seq) = value.get("seq").and_then(|v| v.as_u64()) {
                let prev = self.last_seq.fetch_max(seq, Ordering::SeqCst);
                if seq <= prev {
                    log::info!("[overlay] dropping out-of-order broadcast (seq {seq} <= {prev})");
                    return;
                }
            }
        }
        *self.last.lock().await = Some(msg.clone());
        let _ = self.tx.send(msg);
    }
}

pub fn create_overlay_channel() -> (OverlayTx, broadcast::Receiver<String>) {
    broadcast::channel(32)
}

pub async fn start_overlay_server(state: Arc<OverlayState>) {
    let app = Router::new()
        .route("/", get(html_handler))
        .route("/ws", get(ws_handler))
        .route("/oauth/kick/callback", get(kick_oauth_callback))
        .with_state(Arc::clone(&state));

    let addr = format!("0.0.0.0:{}", state.port);
    let listener = tokio::net::TcpListener::bind(&addr)
        .await
        .unwrap_or_else(|e| panic!("Failed to bind overlay server on {addr}: {e}"));

    log::info!("Overlay server listening on {addr}");
    axum::serve(listener, app).await.expect("Overlay server error");
}

async fn html_handler(State(state): State<Arc<OverlayState>>) -> impl IntoResponse {
    // This page is regenerated (and its embedded JS changes) on every app update, but OBS's
    // Browser Source is backed by CEF, which — with no cache-control header telling it not to —
    // has repeatedly been observed serving a stale cached copy after a rebuild, silently running
    // old animation/rendering logic. no-store makes every load (including OBS's periodic
    // "Refresh cache of current page") fetch the current version instead of a stale one.
    (
        [(header::CACHE_CONTROL, "no-store, no-cache, must-revalidate")],
        Html(overlay_html(state.port)),
    )
}

async fn ws_handler(
    ws: WebSocketUpgrade,
    State(state): State<Arc<OverlayState>>,
) -> impl IntoResponse {
    ws.on_upgrade(move |socket| handle_ws(socket, state))
}

async fn handle_ws(socket: WebSocket, state: Arc<OverlayState>) {
    log::info!("[overlay] OBS/browser source conectado ao WebSocket");
    let mut rx = state.tx.subscribe();
    let last = state.last.lock().await.clone();
    let (mut sender, mut receiver) = socket.split();

    if let Some(msg) = last {
        if sender.send(Message::Text(msg.into())).await.is_err() {
            log::info!("[overlay] conexão encerrada ao enviar estado inicial");
            return;
        }
    }

    let send_task = tokio::spawn(async move {
        while let Ok(msg) = rx.recv().await {
            if sender.send(Message::Text(msg.into())).await.is_err() {
                break;
            }
        }
    });

    while let Some(Ok(msg)) = receiver.next().await {
        if matches!(msg, Message::Close(_)) {
            break;
        }
    }

    send_task.abort();
    log::info!("[overlay] OBS/browser source desconectado do WebSocket");
}

async fn kick_oauth_callback(
    State(state): State<Arc<OverlayState>>,
    Query(params): Query<CallbackParams>,
) -> impl IntoResponse {
    let ok = state.oauth.resolve("kick", params).await;
    oauth_callback_page(ok)
}

// This renders in the system browser (not the app's webview) after the OAuth redirect
// completes, so it has no access to the app's Settings.locale — plumbing that through would
// need shared state synced from the frontend for a page the user sees once per login. Shown
// bilingually instead, which is simpler and correct regardless of the app's language.
fn oauth_callback_page(ok: bool) -> Html<String> {
    let (title, body) = if ok {
        ("Conectado! / Connected!", "Pode fechar esta aba e voltar para o SnaitySoft Polls.<br/>You can close this tab and go back to SnaitySoft Polls.")
    } else {
        (
            "Falha na autorização / Authorization failed",
            "Algo deu errado. Volte ao SnaitySoft Polls e tente novamente.<br/>Something went wrong. Go back to SnaitySoft Polls and try again.",
        )
    };
    Html(format!(
        r#"<!DOCTYPE html><html><head><meta charset="UTF-8"/><title>{title}</title>
        <style>body{{font-family:sans-serif;background:#18181b;color:#e4e4e7;display:flex;align-items:center;justify-content:center;height:100vh;margin:0}}
        div{{text-align:center}}</style></head>
        <body><div><h2>{title}</h2><p>{body}</p></div></body></html>"#
    ))
}

fn overlay_html(port: u16) -> String {
    let logo_b64 = STANDARD.encode(LOGO_PNG);
    format!(
        r#"<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>Poll Overlay</title>
<style>
  * {{ box-sizing: border-box; margin: 0; padding: 0; }}
  /* Sized and centered for a full 1920x1080 Browser Source (the OBS standard) — set the source
     to that resolution and the poll/roulette lands centered in it, ready to reposition or scale
     as one unit in the scene, instead of being pinned to the top-left corner of whatever
     smaller canvas the source happened to be cropped to. */
  html, body {{ width: 100%; height: 100%; }}
  body {{
    background: transparent; font-family: 'Segoe UI', system-ui, sans-serif;
    display: flex; align-items: center; justify-content: center;
  }}
  #poll {{
    display: none;
    position: relative;
    background: linear-gradient(160deg, rgba(15,9,35,0.97) 0%, rgba(28,13,54,0.97) 55%, rgba(19,10,40,0.97) 100%);
    border: 1px solid rgba(139,92,246,0.35);
    border-radius: 20px;
    padding: 22px 26px;
    max-width: 640px;
    box-shadow: 0 0 0 1px rgba(139,92,246,0.12), 0 25px 60px rgba(76,29,149,0.35), 0 0 40px rgba(99,102,241,0.15);
    backdrop-filter: blur(10px);
  }}
  #poll.visible {{ display: block; }}

  .header {{ display: flex; align-items: center; gap: 14px; margin-bottom: 18px; }}
  .logo {{ width: 48px; height: 48px; border-radius: 12px; flex-shrink: 0; box-shadow: 0 4px 14px rgba(99,102,241,0.4); }}
  .titleblock {{ flex: 1; min-width: 0; }}
  .badge-poll {{
    display: inline-flex; align-items: center; gap: 5px;
    background: linear-gradient(90deg,#6366f1,#a855f7);
    color: #fff; font-size: 10px; font-weight: 800; letter-spacing: 0.06em;
    padding: 3px 9px; border-radius: 999px; text-transform: uppercase;
    margin-bottom: 6px;
  }}
  /* Wraps instead of cutting the question off with "…". The creator caps questions at 120
     characters: at the smallest font step (see questionFontPx) that's 3–4 lines of normal text
     and 5 in all caps, the widest case, so the 5-line clamp never cuts a real question.
     overflow-wrap breaks long words with no spaces, too. */
  #question {{
    color: #fff; font-size: 24px; font-weight: 800; line-height: 1.2;
    overflow-wrap: anywhere;
    display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 5; overflow: hidden;
  }}
  .badge-live {{
    display: inline-flex; align-items: center; gap: 6px; flex-shrink: 0;
    background: rgba(239,68,68,0.16); border: 1px solid rgba(239,68,68,0.45);
    color: #fff; font-size: 11px; font-weight: 800; letter-spacing: 0.04em;
    padding: 6px 12px; border-radius: 999px; text-transform: uppercase;
  }}
  .badge-live .dot {{
    width: 7px; height: 7px; border-radius: 50%; background: #ef4444;
    box-shadow: 0 0 6px #ef4444;
    animation: pulse 1.4s ease-in-out infinite;
  }}
  @keyframes pulse {{ 0%,100% {{ opacity: 1; }} 50% {{ opacity: 0.35; }} }}

  .legend {{ display: flex; gap: 14px; margin-bottom: 14px; }}
  .legend-item {{ display: flex; align-items: center; gap: 6px; color: #a1a1aa; font-size: 11px; font-weight: 600; }}
  .legend-item .dot {{ width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }}
  .dot-twitch, .seg-twitch {{ background: #9146ff; }}
  .dot-youtube, .seg-youtube {{ background: #ff0000; }}
  .dot-kick, .seg-kick {{ background: #53fc18; }}

  #options {{ display: flex; flex-direction: column; gap: 12px; }}
  .opt {{ display: flex; align-items: center; gap: 10px; }}
  .opt-num {{
    width: 30px; height: 30px; flex-shrink: 0; border-radius: 9px;
    background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.08);
    color: #fff; font-weight: 800; font-size: 13px;
    display: flex; align-items: center; justify-content: center;
  }}
  .opt-body {{ flex: 1; min-width: 0; }}
  .opt-row {{ display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 5px; }}
  .opt-label {{ display: flex; align-items: center; gap: 6px; color: #e4e4e7; font-size: 14px; font-weight: 600; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }}
  .opt-count {{ color: #fff; font-size: 14px; font-weight: 700; flex-shrink: 0; white-space: nowrap; }}
  .bar-bg {{ background: rgba(255,255,255,0.07); border-radius: 999px; height: 9px; overflow: hidden; }}
  .bar-bg.winner {{ box-shadow: inset 0 0 0 1.5px rgba(168,85,247,0.9); }}
  .bar-stack {{ height: 100%; display: flex; transition: width 0.5s ease; }}
  .seg {{ height: 100%; }}

  .footer {{ display: flex; justify-content: space-between; align-items: center; margin-top: 18px; }}
  .votes {{ display: flex; align-items: center; gap: 6px; color: #a1a1aa; font-size: 12px; font-weight: 600; }}
  .badge-status {{
    display: inline-flex; align-items: center; gap: 5px;
    font-size: 11px; font-weight: 700; padding: 5px 11px; border-radius: 999px;
    background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.1); color: #d4d4d8;
  }}
  .badge-status.active {{ background: rgba(99,102,241,0.18); border-color: rgba(99,102,241,0.4); color: #c7d2fe; }}
  .footer-right {{ display: flex; align-items: center; gap: 8px; }}

  /* Poll countdown — same thresholds and colors as the app's PollTimer.tsx
     (green above 50% left, yellow above 20%, red below). */
  #poll-timer {{ display: none; margin-top: 18px; }}
  #poll-timer.visible {{ display: block; }}
  .timer-track {{ background: rgba(255,255,255,0.07); border-radius: 999px; height: 5px; overflow: hidden; }}
  #timer-bar {{ height: 100%; border-radius: 999px; background: #22c55e; transition: width 0.25s linear, background-color 0.4s ease; }}
  #timer-badge {{
    display: none; align-items: center; gap: 5px;
    font-size: 12px; font-weight: 800; padding: 4px 10px; border-radius: 999px;
    font-variant-numeric: tabular-nums;
    background: rgba(34,197,94,0.14); border: 1px solid rgba(34,197,94,0.4); color: #86efac;
  }}
  #timer-badge.visible {{ display: inline-flex; }}
  #timer-badge.warn {{ background: rgba(234,179,8,0.14); border-color: rgba(234,179,8,0.4); color: #fde047; }}
  #timer-badge.danger {{ background: rgba(239,68,68,0.16); border-color: rgba(239,68,68,0.45); color: #fca5a5; }}

  /* List draw ("Sorteio de lista" mockup) — same look as the dashboard's
     src/components/roulette/RouletteList.module.css; keep the two in step. */
  #roulette {{
    display: none;
    position: relative;
    flex-direction: column;
    align-items: stretch;
    user-select: none;
  }}
  #roulette.visible {{ display: inline-flex; }}
  #roulette[data-layout="completa"] {{ width: 330px; }}
  #roulette[data-layout="slim"] {{ width: 200px; }}
  #roulette[data-layout="compacta"] {{ width: 440px; }}
  .rl-header {{
    position: relative; z-index: 2; align-self: flex-start; margin-bottom: -10px; padding: 2px; max-width: 100%;
    background: linear-gradient(90deg, #a78bfa, #7c3aed);
    clip-path: polygon(0 0, 100% 0, calc(100% - 16px) 100%, 0 100%);
    filter: drop-shadow(0 0 8px rgba(124,58,237,0.6));
  }}
  .rl-header-inner {{
    display: flex; align-items: center; gap: 10px; padding: 7px 30px 7px 8px;
    background: linear-gradient(180deg, #1d1640, #130e2b);
    clip-path: polygon(0 0, 100% 0, calc(100% - 15px) 100%, 0 100%);
  }}
  .rl-gift {{
    width: 30px; height: 30px; flex-shrink: 0; border-radius: 7px;
    display: flex; align-items: center; justify-content: center; color: #fff;
    background: linear-gradient(160deg, #8b5cf6, #6d28d9);
  }}
  /* Custom titles wrap (2 lines, 3 in slim) instead of being cut with "…"; the dashboard caps
     them at 40 characters (MAX_TITLE_LENGTH), which fits in that space. */
  .rl-title {{
    color: #fff; font-weight: 800; font-size: 17px; line-height: 1.2; letter-spacing: 0.02em; text-transform: uppercase;
    display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden;
    white-space: normal; overflow-wrap: anywhere;
  }}
  #roulette[data-layout="slim"] .rl-title {{ -webkit-line-clamp: 3; }}
  #roulette[data-layout="slim"] .rl-header {{ max-width: calc(100% + 24px); }}
  #roulette[data-layout="slim"] .rl-header-inner {{ gap: 7px; padding: 5px 22px 5px 6px; }}
  #roulette[data-layout="slim"] .rl-gift {{ width: 24px; height: 24px; }}
  #roulette[data-layout="slim"] .rl-title {{ font-size: 12.5px; }}
  .rl-frame {{
    position: relative; background: #120d26; border: 2px solid rgba(139,92,246,0.85); border-radius: 14px;
    padding: 18px 14px 12px;
    box-shadow: 0 0 18px rgba(124,58,237,0.45), inset 0 0 24px rgba(76,29,149,0.35);
  }}
  #roulette[data-layout="compacta"] .rl-frame {{ padding: 14px 12px 10px; }}
  .rl-viewport {{ position: relative; }}
  .rl-strip {{ position: absolute; inset: 0; overflow: hidden; }}
  .rl-row {{
    position: absolute; left: 0; right: 0; padding: 0 16px;
    display: flex; align-items: center;
    border-radius: 7px; background: rgba(255,255,255,0.045); color: #dcd8f2;
    font-size: 16px; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }}
  #roulette[data-layout="slim"] .rl-row {{ font-size: 13px; padding: 0 12px; }}
  .rl-highlight {{
    position: absolute; left: -6px; right: -6px; z-index: 1;
    display: flex; align-items: center; justify-content: center; padding: 0 22px;
    border-radius: 9px; border: 2px solid #a78bfa;
    background: linear-gradient(90deg, #5b21b6, #7c3aed 50%, #5b21b6);
    box-shadow: 0 0 22px rgba(139,92,246,0.75);
    color: #fff; font-size: 21px; font-weight: 800; white-space: nowrap;
  }}
  #rl-center {{ display: flex; align-items: center; gap: 9px; min-width: 0; overflow: hidden; }}
  /* Chat giveaway: brand mark(s) of the platforms each participant joined from, before the name. */
  .rl-row {{ gap: 8px; }}
  .rl-label {{ min-width: 0; overflow: hidden; text-overflow: ellipsis; }}
  .rl-pi {{ display: inline-flex; flex-shrink: 0; font-size: 15px; }}
  #roulette[data-layout="slim"] .rl-pi {{ font-size: 12px; }}
  #rl-center .rl-pi {{ font-size: 18px; color: #fff; }}
  .rl-pi-twitch {{ color: #a970ff; }}
  .rl-pi-youtube {{ color: #ff3b3b; }}
  .rl-pi-kick {{ color: #53fc18; }}
  /* "Digite !sorteio no chat pra participar!" while an open giveaway has nobody yet. */
  .rl-highlight.rl-empty {{ font-size: 15px; font-weight: 700; }}
  #roulette[data-layout="slim"] .rl-highlight {{ font-size: 15px; padding: 0 14px; left: -4px; right: -4px; }}
  #roulette[data-layout="compacta"] .rl-highlight {{ left: 0; right: 0; font-size: 24px; }}
  .rl-arrow-l, .rl-arrow-r {{
    position: absolute; top: 50%; width: 0; height: 0;
    border-top: 14px solid transparent; border-bottom: 14px solid transparent;
    filter: drop-shadow(0 0 4px rgba(167,139,250,0.9));
  }}
  .rl-arrow-l {{ left: -18px; transform: translateY(-50%); border-left: 16px solid #ece6ff; }}
  .rl-arrow-r {{ right: -18px; transform: translateY(-50%); border-right: 16px solid #ece6ff; }}
  #roulette[data-layout="slim"] .rl-arrow-l, #roulette[data-layout="slim"] .rl-arrow-r {{ border-top-width: 10px; border-bottom-width: 10px; }}
  #roulette[data-layout="slim"] .rl-arrow-l {{ border-left-width: 11px; left: -13px; }}
  #roulette[data-layout="slim"] .rl-arrow-r {{ border-right-width: 11px; right: -13px; }}
  #roulette[data-layout="compacta"] .rl-arrow-l, #roulette[data-layout="compacta"] .rl-arrow-r {{ display: none; }}
  .rl-footer {{
    margin-top: 12px; display: flex; align-items: center; justify-content: center; gap: 10px;
    padding: 9px 14px; border-radius: 999px; border: 2px solid rgba(139,92,246,0.8); background: #17112f;
    color: #fff; font-weight: 800; font-size: 14px; letter-spacing: 0.03em; text-transform: uppercase;
  }}
  .rl-footer svg {{ color: #a78bfa; }}

  /* Winner highlight card (mockup 4) — pops in centered over the list when it stops. The pop
     runs once (its last keyframe holds via "both"), the glow loops while visible; both restart
     cleanly on the next draw because display:none fully unmounts them. */
  #roulette-winner {{
    display: none; position: absolute; top: 50%; left: 50%; z-index: 10;
    width: max-content; min-width: 300px; max-width: 620px;
    padding: 40px 26px 22px; text-align: center;
    background: linear-gradient(180deg, #1d1540, #100b24);
    border: 2px solid #8b5cf6; border-radius: 18px;
  }}
  #roulette-winner.visible {{
    display: block;
    animation: rw-pop 0.5s cubic-bezier(0.34, 1.56, 0.64, 1) both, rw-glow 1.8s ease-in-out 0.5s infinite;
  }}
  @keyframes rw-pop {{
    0% {{ transform: translate(-50%, -50%) scale(0.4); opacity: 0; }}
    100% {{ transform: translate(-50%, -50%) scale(1); opacity: 1; }}
  }}
  /* The compact bar is a single line, so centered over it the card would hide it completely —
     there it pops up above the bar instead. */
  #roulette[data-layout="compacta"] #roulette-winner {{ top: auto; bottom: calc(100% + 34px); }}
  #roulette[data-layout="compacta"] #roulette-winner.visible {{
    animation: rw-pop-up 0.5s cubic-bezier(0.34, 1.56, 0.64, 1) both, rw-glow 1.8s ease-in-out 0.5s infinite;
  }}
  @keyframes rw-pop-up {{
    0% {{ transform: translate(-50%, 30%) scale(0.4); opacity: 0; }}
    100% {{ transform: translate(-50%, 0) scale(1); opacity: 1; }}
  }}
  @keyframes rw-glow {{
    0%, 100% {{ box-shadow: 0 0 22px rgba(139,92,246,0.45); }}
    50% {{ box-shadow: 0 0 50px rgba(139,92,246,0.85); }}
  }}
  .rw-crown {{
    position: absolute; top: -28px; left: 50%; transform: translateX(-50%);
    width: 56px; height: 56px; border-radius: 12px; border: 2px solid #c4b5fd;
    display: flex; align-items: center; justify-content: center; color: #fff;
    background: linear-gradient(160deg, #8b5cf6, #5b21b6);
    box-shadow: 0 0 16px rgba(139,92,246,0.8);
  }}
  .rw-crown svg {{ animation: rw-crown-bounce 1.1s ease-in-out 0.5s infinite; }}
  @keyframes rw-crown-bounce {{
    0%, 100% {{ transform: translateY(0) rotate(0deg); }}
    50% {{ transform: translateY(-12%) rotate(-6deg); }}
  }}
  #rw-tag {{
    color: #a78bfa; font-size: 20px; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase;
    margin-bottom: 12px;
  }}
  .rw-namebox {{
    border: 2px solid #8b5cf6; border-radius: 12px; background: #0d0a1d; padding: 10px 30px;
    box-shadow: inset 0 0 16px rgba(124,58,237,0.35);
  }}
  /* Long names wrap (up to 3 lines) instead of being cut with "…"; the font steps down with
     length in JS (see winnerFontPx) so most names still fit on one or two lines. */
  #roulette-winner-label {{
    display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden;
    color: #fff; font-size: 44px; font-weight: 800; line-height: 1.15;
    white-space: normal; overflow-wrap: anywhere; max-width: 540px;
  }}
  .confetti-piece {{
    position: absolute; top: 50%; left: 50%; width: 8px; height: 14px;
    z-index: 11; pointer-events: none; opacity: 1;
    animation: confetti-burst 1.3s cubic-bezier(0.15, 0.7, 0.3, 1) forwards;
  }}
  @keyframes confetti-burst {{
    0% {{ transform: translate(-50%, -50%) rotate(0deg) scale(1); opacity: 1; }}
    100% {{ transform: translate(var(--dx), var(--dy)) rotate(var(--rot)) scale(0.5); opacity: 0; }}
  }}
  /* Only shown when a normal browser tab blocks the giveaway sound (never in OBS). */
  #sound-unlock {{
    display: none; position: fixed; top: 12px; left: 12px; z-index: 50;
    padding: 8px 14px; border-radius: 10px; cursor: pointer;
    background: #7c3aed; color: #fff; font: 600 13px 'Segoe UI', system-ui, sans-serif;
    box-shadow: 0 0 14px rgba(124,58,237,0.6);
  }}
  #sound-unlock.visible {{ display: block; }}
</style>
</head>
<body>
<div id="sound-unlock">🔊 Clique para ativar o som / Click to enable sound</div>
<div id="poll">
  <div class="header">
    <img class="logo" src="data:image/png;base64,{logo_b64}" alt="" />
    <div class="titleblock">
      <span class="badge-poll">
        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M3 3v18h18"/><path d="M7 16V10"/><path d="M12 16V6"/><path d="M17 16v-4"/></svg>
        Poll
      </span>
      <div id="question"></div>
    </div>
    <span id="live-badge" class="badge-live" style="display:none">
      <span class="dot"></span>
      Ao vivo
    </span>
  </div>

  <div class="legend">
    <span class="legend-item"><span class="dot dot-twitch"></span>Twitch</span>
    <span class="legend-item"><span class="dot dot-youtube"></span>YouTube</span>
    <span class="legend-item"><span class="dot dot-kick"></span>Kick</span>
  </div>

  <div id="options"></div>

  <div id="poll-timer"><div class="timer-track"><div id="timer-bar"></div></div></div>

  <div class="footer">
    <span class="votes">
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
      <span id="total"></span>
    </span>
    <span class="footer-right">
      <span id="timer-badge">
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2"/><path d="M10 2h4"/></svg>
        <span id="timer-text"></span>
      </span>
      <span id="status-badge" class="badge-status"></span>
    </span>
  </div>
</div>

<div id="roulette" data-layout="completa">
  <div class="rl-header">
    <div class="rl-header-inner">
      <span class="rl-gift"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13"/><path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7"/><path d="M7.5 8a2.5 2.5 0 0 1 0-5A4.8 8 0 0 1 12 8a4.8 8 0 0 1 4.5-5 2.5 2.5 0 0 1 0 5"/></svg></span>
      <span class="rl-title" id="rl-title"></span>
    </div>
  </div>
  <div class="rl-frame">
    <div class="rl-viewport" id="rl-viewport">
      <div class="rl-strip" id="rl-strip"></div>
      <div class="rl-highlight" id="rl-highlight">
        <span class="rl-arrow-l"></span>
        <span id="rl-center"></span>
        <span class="rl-arrow-r"></span>
      </div>
    </div>
    <div class="rl-footer" id="rl-footer">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
      <span id="rl-footer-text"></span>
    </div>
  </div>
  <div id="roulette-winner">
    <div class="rw-crown"><svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor"><path d="M3 18h18l-1.5-10-4.5 4-3-6-3 6-4.5-4z"/></svg></div>
    <div id="rw-tag"></div>
    <div class="rw-namebox"><span id="roulette-winner-label"></span></div>
  </div>
</div>
<script>
(function(){{
  var port = {port};
  var ws, retryTimer, stopped = false;
  var liveBadge = document.getElementById('live-badge');
  var roulette = {{ lastSpinId: 0, soundEnabled: true, soundVolume: 0.7, raf: 0, revealTimer: null }};
  // ?view=poll or ?view=roulette lets each OBS Browser Source subscribe to just one panel —
  // add one Browser Source per URL to place/size the poll and the roulette independently.
  // No param (or any other value) keeps the combined behavior: whichever was broadcast last.
  var view = new URLSearchParams(location.search).get('view');

  function connect() {{
    if (stopped) return;
    ws = new WebSocket('ws://localhost:' + port + '/ws');
    ws.onopen = function() {{ liveBadge.style.display = 'inline-flex'; }};
    ws.onmessage = function(e) {{
      try {{
        var payload = JSON.parse(e.data);
        var isRoulette = payload.type === 'roulette_spin' || payload.type === 'roulette_cleared';
        if (view === 'poll' && isRoulette) return;
        if (view === 'roulette' && !isRoulette) return;

        if (payload.type === 'roulette_spin') {{
          document.getElementById('poll').classList.remove('visible');
          renderRoulette(payload.data);
        }} else if (payload.type === 'roulette_cleared') {{
          cancelReel();
          cutSpinAudio();
          document.getElementById('roulette').classList.remove('visible');
        }} else {{
          document.getElementById('roulette').classList.remove('visible');
          render(payload);
        }}
      }} catch(ex) {{}}
    }};
    ws.onclose = function() {{
      liveBadge.style.display = 'none';
      if (!stopped) retryTimer = setTimeout(connect, 2000);
    }};
  }}

  // ---- List draw — mirrors src/lib/roulette/engine.ts (LIST_LAYOUTS + reel math) and
  // src/components/roulette/RouletteList.tsx line for line, so the OBS overlay scrolls and
  // stops in lockstep with what the streamer sees on their own screen. ----
  var LIST_LAYOUTS = {{
    completa: {{ visibleRows: 11, rowPx: 46 }},
    slim: {{ visibleRows: 5, rowPx: 34 }},
    compacta: {{ visibleRows: 1, rowPx: 52 }}
  }};
  var ROW_GAP_PX = 8;
  function mod(i, n) {{ return ((i % n) + n) % n; }}
  function reelTravelRows(spinId, durationMs) {{ return Math.round((24 + 4 * (spinId % 3)) * (durationMs / 5000)); }}
  function reelEase(t) {{ return 1 - Math.pow(1 - t, 4); }}
  function reelPositionAt(t, winnerIndex, travel) {{
    return winnerIndex - travel + travel * reelEase(Math.min(1, Math.max(0, t)));
  }}
  function reelBlurPx(t, travel, durationMs) {{
    var rowsPerSec = travel * 4 * Math.pow(1 - Math.min(1, t), 3) / (durationMs / 1000);
    return Math.min(4, rowsPerSec * 0.12);
  }}

  // Same brand marks as src/components/icons/BrandIcons.tsx (simple-icons, CC0), sized by font-size.
  var PLATFORM_ICON_PATHS = {{
    twitch: 'M11.571 4.714h1.715v5.143H11.57zm4.715 0H18v5.143h-1.714zM6 0L1.714 4.286v15.428h5.143V24l4.286-4.286h3.428L22.286 12V0zm14.571 11.143l-3.428 3.428h-3.429l-3 3v-3H6.857V1.714h13.714Z',
    youtube: 'M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z',
    kick: 'M1.333 0h8v5.333H12V2.667h2.667V0h8v8H20v2.667h-2.667v2.666H20V16h2.667v8h-8v-2.667H12v-2.666H9.333V24h-8Z'
  }};

  // Fills a reel row (or the highlight) with the entry's platform marks + name. Rows are redrawn
  // every animation frame, so it only rebuilds when the entry shown in that row actually changes.
  function setReelContent(el, entry) {{
    // id + label + platforms: the same person joining from another platform keeps their id, and
    // the highlight element persists across updates, so it must still be rebuilt in that case.
    var key = entry ? entry.id + '|' + entry.label + '|' + (entry.platforms || []).join(',') : '';
    if (el.rlKey === key) return;
    el.rlKey = key;
    el.innerHTML = '';
    if (!entry) return;
    var platforms = entry.platforms || [];
    for (var i = 0; i < platforms.length; i++) {{
      var path = PLATFORM_ICON_PATHS[platforms[i]];
      if (!path) continue;
      var icon = document.createElement('span');
      icon.className = 'rl-pi rl-pi-' + platforms[i];
      icon.innerHTML = '<svg viewBox="0 0 24 24" width="1em" height="1em" fill="currentColor"><path d="' + path + '"/></svg>';
      el.appendChild(icon);
    }}
    var label = document.createElement('span');
    label.className = 'rl-label';
    label.textContent = entry.label;
    el.appendChild(label);
  }}

  function winnerFontPx(label) {{
    var len = (label || '').length;
    return len <= 16 ? 44 : len <= 28 ? 38 : len <= 45 ? 32 : 28;
  }}

  var reelRows = [];
  function drawReel(entries, layout, p, blur) {{
    var n = entries.length;
    var half = (layout.visibleRows - 1) / 2;
    var base = Math.floor(p);
    for (var j = 0; j < reelRows.length; j++) {{
      var index = base + (j - half - 1);
      reelRows[j].style.top = ((index - p + half) * layout.rowPx + ROW_GAP_PX / 2) + 'px';
      setReelContent(reelRows[j], n ? entries[mod(index, n)] : null);
    }}
    document.getElementById('rl-strip').style.filter = blur > 0.15 ? 'blur(' + blur.toFixed(2) + 'px)' : '';
    setReelContent(document.getElementById('rl-center'), n ? entries[mod(Math.round(p), n)] : null);
  }}

  function cancelReel() {{
    if (roulette.raf) cancelAnimationFrame(roulette.raf);
    if (roulette.revealTimer) clearTimeout(roulette.revealTimer);
    roulette.raf = 0;
    roulette.revealTimer = null;
  }}

  function renderRoulette(d) {{
    // Carried on every payload (see RouletteSpinOptions in src/lib/roulette/overlay.ts) so
    // playTick/playWinSound — fired later from their own timers, not from here — always use
    // whatever the streamer last set in "Personalizar sorteio" rather than a stale value.
    roulette.soundEnabled = d.soundEnabled !== false;
    roulette.soundVolume = (typeof d.soundVolume === 'number' ? d.soundVolume : 70) / 100;
    cancelReel();

    var layoutKey = LIST_LAYOUTS[d.layout] ? d.layout : 'completa';
    var layout = LIST_LAYOUTS[layoutKey];
    var root = document.getElementById('roulette');
    root.setAttribute('data-layout', layoutKey);
    // "Tamanho" scales the whole card as one unit, same as the dashboard's `zoom`.
    root.style.zoom = (typeof d.scale === 'number' && d.scale > 0) ? d.scale : 1;
    document.getElementById('rl-title').textContent = d.title || '';
    document.getElementById('rl-footer-text').textContent = d.footerText || '';

    var entries = d.entries || [];
    var half = (layout.visibleRows - 1) / 2;
    document.getElementById('rl-viewport').style.height = (layout.visibleRows * layout.rowPx) + 'px';
    var highlight = document.getElementById('rl-highlight');
    highlight.style.top = (half * layout.rowPx + 1) + 'px';
    highlight.style.height = (layout.rowPx - 2) + 'px';
    highlight.style.display = (entries.length || d.emptyText) ? 'flex' : 'none';
    highlight.classList.toggle('rl-empty', !entries.length);

    var strip = document.getElementById('rl-strip');
    strip.innerHTML = '';
    reelRows = [];
    for (var j = 0; j < layout.visibleRows + 2; j++) {{
      var row = document.createElement('div');
      row.className = 'rl-row';
      row.style.height = (layout.rowPx - ROW_GAP_PX) + 'px';
      strip.appendChild(row);
      reelRows.push(row);
    }}

    document.getElementById('roulette-winner').classList.remove('visible');
    var footer = document.getElementById('rl-footer');
    function showFooter(on) {{ footer.style.display = (on && layoutKey === 'completa' && d.footerText) ? 'flex' : 'none'; }}

    var winnerIndex = -1;
    for (var i = 0; i < entries.length; i++) {{ if (entries[i].id === d.winnerId) {{ winnerIndex = i; break; }} }}

    // spinId 0 is a live "who/what's in the running" preview (see broadcastRoulettePreview in
    // src/lib/roulette/overlay.ts) — it just rests on the first entry. A new spinId scrolls.
    if (d.spinId > 0 && d.spinId !== roulette.lastSpinId && winnerIndex >= 0) {{
      roulette.lastSpinId = d.spinId;
      var travel = reelTravelRows(d.spinId, d.durationMs);
      var start = performance.now();
      showFooter(false);
      drawReel(entries, layout, reelPositionAt(0, winnerIndex, travel), reelBlurPx(0, travel, d.durationMs));
      var frame = function(now) {{
        var t = Math.min(1, (now - start) / d.durationMs);
        drawReel(entries, layout, reelPositionAt(t, winnerIndex, travel), reelBlurPx(t, travel, d.durationMs));
        if (t < 1) roulette.raf = requestAnimationFrame(frame);
      }};
      roulette.raf = requestAnimationFrame(frame);
      // ticks, whoosh and winner sound for the whole draw, on the audio clock
      scheduleSpinAudio(travel, d.durationMs);

      // Same +100ms as RouletteList.tsx's onSpinEnd timer. Also snaps the reel onto the winner,
      // in case OBS throttled animation frames while the source was hidden.
      roulette.revealTimer = setTimeout(function() {{
        if (roulette.raf) cancelAnimationFrame(roulette.raf);
        drawReel(entries, layout, winnerIndex, 0);
        showFooter(true);
        if (d.showWinnerCard !== false) {{
          document.getElementById('rw-tag').textContent = d.winnerTag || '';
          var winnerLabel = document.getElementById('roulette-winner-label');
          winnerLabel.textContent = entries[winnerIndex].label;
          winnerLabel.style.fontSize = winnerFontPx(entries[winnerIndex].label) + 'px';
          document.getElementById('roulette-winner').classList.add('visible');
          burstConfetti(root);
        }}
      }}, d.durationMs + 100);
    }} else {{
      drawReel(entries, layout, d.spinId > 0 && winnerIndex >= 0 ? winnerIndex : 0, 0);
      if (!entries.length) {{
        var center = document.getElementById('rl-center');
        center.rlKey = null; // written directly — make the next setReelContent rebuild it
        center.textContent = d.emptyText || '';
      }}
      showFooter(true);
    }}

    root.classList.add('visible');
  }}

  function esc(s) {{
    return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  }}

  var CONFETTI_COLORS = ['#f472b6','#facc15','#4ade80','#60a5fa','#a78bfa','#fb923c','#f87171'];

  // Bursts small colored pieces outward from the winner card's center, each with a randomized
  // angle/distance/spin driven entirely by the confetti-burst keyframe via CSS custom
  // properties — cheap to spawn a few dozen of and they clean themselves up after the animation.
  function burstConfetti(container) {{
    for (var i = 0; i < 40; i++) {{
      var angle = Math.random() * Math.PI * 2;
      var dist = 90 + Math.random() * 200;
      var dx = Math.cos(angle) * dist;
      var dy = Math.sin(angle) * dist - 60;
      var piece = document.createElement('div');
      piece.className = 'confetti-piece';
      piece.style.setProperty('--dx', dx.toFixed(0) + 'px');
      piece.style.setProperty('--dy', dy.toFixed(0) + 'px');
      piece.style.setProperty('--rot', (Math.random() * 720 - 360).toFixed(0) + 'deg');
      piece.style.background = CONFETTI_COLORS[i % CONFETTI_COLORS.length];
      piece.style.animationDelay = (Math.random() * 0.12).toFixed(2) + 's';
      container.appendChild(piece);
      (function(p) {{ setTimeout(function() {{ p.remove(); }}, 1600); }})(piece);
    }}
  }}

  // ---- Sound effects, synthesized with the Web Audio API (no audio files) ----
  // Reel: a short "tick" every time a name crosses the highlight bar, so the ticks slow down
  // with the reel itself, over a soft whoosh that follows the scroll speed. Winner: a low impact,
  // a rising arpeggio into a held major chord, and a few sparkles on top.
  //
  // The reel's motion is a fixed curve (reelPositionAt), so the whole draw's audio — every tick
  // at the exact moment its name reaches the bar, the whoosh and the winner sound at the reveal —
  // is rendered up front with an OfflineAudioContext, turned into a WAV and played through an
  // <audio> element. Two reasons for not playing it on a live AudioContext:
  //  - browsers only start a live AudioContext after a click/key on that page, which never
  //    happens in an overlay tab; <audio> follows the media autoplay rules instead (the ones the
  //    old MP3 sounds relied on), and OBS's browser source allows it either way;
  //  - one pre-rendered track keeps playing in sync even when the browser pauses animation
  //    frames and throttles timers (window covered, background tab).
  var sfx = {{ token: null, audio: null, url: null, startedAt: 0 }};

  // Quick attack, exponential decay.
  function envelope(param, t0, peak, attack, decay) {{
    param.setValueAtTime(0.0001, t0);
    param.exponentialRampToValueAtTime(peak, t0 + attack);
    param.exponentialRampToValueAtTime(0.0001, t0 + attack + decay);
  }}

  function makeNoise(ctx) {{
    var len = ctx.sampleRate;
    var buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    var data = buffer.getChannelData(0);
    for (var i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    return buffer;
  }}

  // speed: rows per second — fast ticks are a touch brighter, like a reel winding down.
  function playTick(ctx, out, noise, at, speed) {{
    var k = Math.min(1, speed / 16);
    var level = ctx.createGain();
    level.gain.value = 0.5;
    level.connect(out);

    var body = ctx.createOscillator();
    body.type = 'triangle';
    body.frequency.setValueAtTime(1300 + 500 * k + Math.random() * 60, at);
    body.frequency.exponentialRampToValueAtTime(650, at + 0.04);
    var bodyGain = ctx.createGain();
    envelope(bodyGain.gain, at, 0.55, 0.002, 0.05);
    body.connect(bodyGain);
    bodyGain.connect(level);
    body.start(at);
    body.stop(at + 0.07);

    var click = ctx.createBufferSource();
    click.buffer = noise;
    var band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = 3600;
    band.Q.value = 1.4;
    var clickGain = ctx.createGain();
    envelope(clickGain.gain, at, 0.4, 0.001, 0.022);
    click.connect(band);
    band.connect(clickGain);
    clickGain.connect(level);
    click.start(at, Math.random() * 0.5, 0.04);
  }}

  // Noise through a band-pass whose level and brightness follow the reel's speed over the draw.
  function playWhoosh(ctx, out, noise, start, durationSec, speedAt) {{
    var src = ctx.createBufferSource();
    src.buffer = noise;
    src.loop = true;
    var band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.Q.value = 0.8;
    var gain = ctx.createGain();
    var steps = 40;
    var levels = new Float32Array(steps + 1);
    var freqs = new Float32Array(steps + 1);
    for (var i = 0; i <= steps; i++) {{
      var k = Math.min(1, speedAt(i / steps) / 16);
      levels[i] = 0.16 * k;
      freqs[i] = 350 + 1500 * k;
    }}
    levels[steps] = 0;
    gain.gain.value = 0;
    gain.gain.setValueCurveAtTime(levels, start, durationSec);
    band.frequency.setValueCurveAtTime(freqs, start, durationSec);
    src.connect(band);
    band.connect(gain);
    gain.connect(out);
    src.start(start);
    src.stop(start + durationSec + 0.05);
  }}

  function playWinSound(ctx, out, t) {{
    var level = ctx.createGain();
    level.gain.value = 0.45;
    level.connect(out);

    // A short feedback delay for a bit of room around the chord.
    var delay = ctx.createDelay();
    delay.delayTime.value = 0.14;
    var feedback = ctx.createGain();
    feedback.gain.value = 0.3;
    var wet = ctx.createGain();
    wet.gain.value = 0.3;
    delay.connect(feedback);
    feedback.connect(delay);
    delay.connect(wet);
    wet.connect(level);

    function voice(freq, start, dur, type, peak) {{
      var osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.value = freq;
      var g = ctx.createGain();
      envelope(g.gain, start, peak, 0.012, dur);
      osc.connect(g);
      g.connect(level);
      g.connect(delay);
      osc.start(start);
      osc.stop(start + dur + 0.05);
    }}

    // Impact: a sine thump dropping in pitch, as the reel lands.
    var thump = ctx.createOscillator();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(160, t);
    thump.frequency.exponentialRampToValueAtTime(45, t + 0.35);
    var thumpGain = ctx.createGain();
    envelope(thumpGain.gain, t, 1, 0.005, 0.4);
    thump.connect(thumpGain);
    thumpGain.connect(level);
    thump.start(t);
    thump.stop(t + 0.5);

    // Rising arpeggio C5 E5 G5 C6.
    var notes = [523.25, 659.25, 783.99, 1046.5];
    for (var i = 0; i < notes.length; i++) {{
      var at = t + 0.05 + i * 0.075;
      voice(notes[i], at, 0.28, 'triangle', 0.4);
      voice(notes[i] * 2, at, 0.16, 'square', 0.03);
    }}

    // Held C major chord, each note doubled slightly detuned for width, with C4 underneath.
    var chordAt = t + 0.05 + notes.length * 0.075;
    for (var j = 0; j < notes.length; j++) {{
      voice(notes[j], chordAt, 1.5, 'triangle', 0.2);
      voice(notes[j] * 1.004, chordAt, 1.5, 'sine', 0.12);
    }}
    voice(261.63, chordAt, 1.3, 'sine', 0.3);

    // Sparkles: high notes from the C major pentatonic.
    var sparkle = [2093, 2349.3, 2637, 3136, 3520];
    for (var m = 0; m < 8; m++) {{
      var note = sparkle[Math.floor(Math.random() * sparkle.length)];
      voice(note, chordAt + 0.05 + m * 0.085 + Math.random() * 0.04, 0.2, 'sine', 0.08);
    }}
  }}

  // 16-bit mono PCM WAV.
  function encodeWav(buffer) {{
    var data = buffer.getChannelData(0);
    var n = data.length;
    var view = new DataView(new ArrayBuffer(44 + n * 2));
    function text(offset, s) {{ for (var i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i)); }}
    text(0, 'RIFF');
    view.setUint32(4, 36 + n * 2, true);
    text(8, 'WAVE');
    text(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, buffer.sampleRate, true);
    view.setUint32(28, buffer.sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    text(36, 'data');
    view.setUint32(40, n * 2, true);
    for (var i = 0; i < n; i++) {{
      var v = Math.max(-1, Math.min(1, data[i]));
      view.setInt16(44 + i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true);
    }}
    return new Blob([view], {{ type: 'audio/wav' }});
  }}

  // Stops the current draw's audio (overlay cleared, or a new draw replacing it).
  function cutSpinAudio() {{
    sfx.token = null;
    if (sfx.audio) {{
      try {{ sfx.audio.pause(); }} catch (ex) {{}}
      sfx.audio = null;
    }}
    if (sfx.url) {{
      URL.revokeObjectURL(sfx.url);
      sfx.url = null;
    }}
  }}

  // Renders and plays the whole draw's audio. The reel sits on row round(p) and p moves from
  // winnerIndex - travel to winnerIndex along travel * reelEase(t), so a new name reaches the bar
  // each time travel * reelEase(t) passes k - 0.5 — inverting easeOutQuart gives those times.
  // The winner sound lands with the reveal (+100ms, same as the card).
  function scheduleSpinAudio(travel, durationMs) {{
    cutSpinAudio();
    if (!roulette.soundEnabled || roulette.soundVolume <= 0) return;
    var OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (!OAC) return;
    var token = {{}};
    sfx.token = token;
    var startedAt = performance.now();
    sfx.startedAt = startedAt;
    var lead = 0.03;
    var dur = durationMs / 1000;
    var rate = 44100;
    var ctx;
    try {{
      ctx = new OAC(1, Math.ceil((lead + dur + 0.1 + 2.3) * rate), rate);
      var bus = ctx.createDynamicsCompressor();
      bus.threshold.value = -10;
      bus.ratio.value = 6;
      bus.connect(ctx.destination);
      var noise = makeNoise(ctx);
      var speedAt = function(t) {{ return travel * 4 * Math.pow(1 - t, 3) / dur; }};
      for (var k = 1; k <= travel; k++) {{
        var t = 1 - Math.pow(1 - (k - 0.5) / travel, 0.25);
        playTick(ctx, bus, noise, lead + t * dur, speedAt(t));
      }}
      playWhoosh(ctx, bus, noise, lead, dur, speedAt);
      playWinSound(ctx, bus, lead + dur + 0.1);
    }} catch (ex) {{ return; }}

    ctx.startRendering().then(function(rendered) {{
      if (sfx.token !== token) return; // cleared or replaced while rendering
      var url = URL.createObjectURL(encodeWav(rendered));
      var audio = new Audio(url);
      audio.volume = roulette.soundVolume;
      // Rendering takes a moment — start the track that far in, so it stays on the reel.
      var elapsed = (performance.now() - startedAt) / 1000;
      if (elapsed > 0.02) {{ try {{ audio.currentTime = elapsed; }} catch (ex) {{}} }}
      sfx.audio = audio;
      sfx.url = url;
      var p = audio.play();
      if (p && p.catch) {{
        p.catch(function(err) {{
          // The browser wants a click on this page first — offer one (OBS never gets here).
          if (err && err.name === 'NotAllowedError') document.getElementById('sound-unlock').classList.add('visible');
        }});
      }}
    }}).catch(function() {{}});
  }}

  // One click on the page lets this tab play sound from then on; also resumes the current draw's
  // audio at the right point if one is still running.
  document.getElementById('sound-unlock').addEventListener('click', function() {{
    this.classList.remove('visible');
    var audio = sfx.audio;
    var at = (performance.now() - sfx.startedAt) / 1000;
    if (audio && !audio.ended && (!audio.duration || at < audio.duration)) {{
      try {{ audio.currentTime = at; }} catch (ex) {{}}
      var p = audio.play();
      if (p && p.catch) p.catch(function() {{}});
    }}
  }});

  // ---- Poll countdown. Runs off the poll's own endsAt: the app and OBS share this machine's
  // clock, so there's nothing to sync — the overlay just ticks locally between broadcasts. ----
  var pollTimer = {{ endsAt: 0, totalMs: 0, interval: 0 }};

  function formatPollTime(ms) {{
    var seconds = Math.ceil(ms / 1000);
    var mins = Math.floor(seconds / 60);
    var secs = seconds % 60;
    return mins > 0 ? mins + ':' + (secs < 10 ? '0' : '') + secs : seconds + 's';
  }}

  function tickPollTimer() {{
    var left = Math.max(0, pollTimer.endsAt - Date.now());
    var pct = pollTimer.totalMs > 0 ? Math.min(100, left / pollTimer.totalMs * 100) : 0;
    var level = pct > 50 ? '' : pct > 20 ? 'warn' : 'danger';
    document.getElementById('timer-text').textContent = formatPollTime(left);
    document.getElementById('timer-badge').className = 'visible' + (level ? ' ' + level : '');
    var bar = document.getElementById('timer-bar');
    bar.style.width = pct + '%';
    bar.style.backgroundColor = level === 'danger' ? '#ef4444' : level === 'warn' ? '#eab308' : '#22c55e';
  }}

  function stopPollTimer() {{
    if (pollTimer.interval) clearInterval(pollTimer.interval);
    pollTimer.interval = 0;
    document.getElementById('poll-timer').classList.remove('visible');
    document.getElementById('timer-badge').className = '';
  }}

  function startPollTimer(endsAt, durationSec) {{
    pollTimer.endsAt = endsAt;
    pollTimer.totalMs = durationSec * 1000;
    document.getElementById('poll-timer').classList.add('visible');
    tickPollTimer();
    if (!pollTimer.interval) pollTimer.interval = setInterval(tickPollTimer, 250);
  }}

  // Long questions step the font down so they wrap onto fewer lines and the card doesn't grow
  // too tall (questions go up to 120 characters).
  function questionFontPx(q) {{
    var n = q.length;
    return n <= 40 ? 24 : n <= 80 ? 21 : 19;
  }}

  function render(payload) {{
    var d = payload.data;
    if (!d || d.status === 'idle') {{
      stopPollTimer();
      document.getElementById('poll').classList.remove('visible');
      return;
    }}
    if (d.status === 'active' && d.endsAt > 0 && d.durationSec > 0) startPollTimer(d.endsAt, d.durationSec);
    else stopPollTimer();

    var total = d.options.reduce(function(s, o) {{ return s + o.votes; }}, 0);
    var isEnded = d.status === 'ended';
    var winnerVotes = isEnded ? Math.max.apply(null, d.options.map(function(o){{ return o.votes; }})) : -1;

    var questionEl = document.getElementById('question');
    questionEl.textContent = d.question;
    questionEl.style.fontSize = questionFontPx(d.question || '') + 'px';

    var platforms = ['twitch', 'youtube', 'kick'];
    var html = '';
    d.options.forEach(function(opt, i) {{
      var pct = total > 0 ? Math.round(opt.votes / total * 100) : 0;
      var isWin = isEnded && opt.votes === winnerVotes && total > 0;
      var vbp = opt.votesByPlatform || {{}};
      var segHtml = '';
      platforms.forEach(function(p) {{
        var v = vbp[p] || 0;
        if (!v || !opt.votes) return;
        var segPct = Math.round(v / opt.votes * 100);
        segHtml += '<div class="seg seg-' + p + '" style="width:' + segPct + '%"></div>';
      }});
      html += '<div class="opt">'
        + '<div class="opt-num">' + (i+1) + '</div>'
        + '<div class="opt-body">'
        + '<div class="opt-row">'
        + '<span class="opt-label">' + (isWin ? '🏆 ' : '') + esc(opt.label) + '</span>'
        + '<span class="opt-count">' + opt.votes + ' (' + pct + '%)</span>'
        + '</div>'
        + '<div class="bar-bg' + (isWin ? ' winner' : '') + '"><div class="bar-stack" style="width:' + pct + '%">' + segHtml + '</div></div>'
        + '</div>'
        + '</div>';
    }});
    document.getElementById('options').innerHTML = html;

    document.getElementById('total').textContent = total + ' voto' + (total !== 1 ? 's' : '');

    var statusBadge = document.getElementById('status-badge');
    if (isEnded) {{
      statusBadge.className = 'badge-status';
      statusBadge.innerHTML = '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/></svg> Encerrada';
    }} else {{
      statusBadge.className = 'badge-status active';
      statusBadge.innerHTML = '<span style="width:6px;height:6px;border-radius:50%;background:#818cf8;display:inline-block;"></span> Ativa';
    }}

    document.getElementById('poll').classList.add('visible');
  }}

  connect();
  window.addEventListener('beforeunload', function() {{ stopped = true; ws && ws.close(); }});
}})();
</script>
</body>
</html>"#,
        port = port,
        logo_b64 = logo_b64,
    )
}
