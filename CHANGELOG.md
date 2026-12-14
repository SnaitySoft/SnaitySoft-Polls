# Changelog

All notable changes to this project are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.0.0/).

The `## [x.y.z]` heading text below this line is what `.github/workflows/release.yml`
extracts as the GitHub release body when you push a matching `vx.y.z` tag — keep it
updated before tagging a release, or the workflow falls back to a generic message.

## [0.4.1] - 2026-12-14

### Added

- **Poll timer in the overlay.** The poll overlay now shows the time left and a countdown bar
  that turns yellow, then red, as time runs out.
- **Shuffle button** for list and chat giveaways. It mixes up the order shown in the app and in
  the overlay. It doesn't change anyone's chances.

### Fixed

- Long poll questions are no longer cut off with "…" in the overlay. They wrap over up to five
  lines, with a slightly smaller font for long questions. In the app, long questions and options
  wrap instead of running out of their box.

## [0.4.0] - 2026-12-13

### ✨ Highlights

- **New Giveaway screen**, with two ways to draw a winner:
  - **Chat Draw**: viewers join by typing a keyword in chat on Twitch, YouTube or Kick, for a
    set number of minutes. The app announces the start and the winner in chat (Twitch and Kick).
  - **List Draw**: paste a list (games, prizes, names, one per line) and draw one item. You can
    remove the drawn item so it doesn't come up again.
- **Giveaway overlay for OBS.** It's a separate browser source at
  `http://localhost:9898/?view=roulette`. The draw plays as a slot-machine-style list that
  slows down and stops on the winner, followed by a winner card.
- **Fairer chat entries.** Each account counts once per platform, so someone watching on two
  platforms isn't penalized for having different names. You choose between "one chance per
  account" and "more messages, more chances", and you can give subscribers and members
  2×, 3× or 5× the chances.
- **Saved giveaways and history.** Save a list or a chat setup by name and load it again later.
  Every draw is kept in the giveaway history with its winner and full participant list.

### Added

- Platform icons next to each participant, in the app and in the overlay.
- Overlay customization:
  - three layouts: Full, Slim and Compact;
  - size;
  - animation length: 5, 8, 12 or 20 seconds, or a custom 3–30 s;
  - winner card on or off;
  - a custom title of up to 40 characters.
  Long titles and winner names wrap over several lines instead of being cut off.
- Sound effects in the overlay: ticks as the list passes, then a winner sound, with adjustable
  volume. If the browser blocks audio, the overlay shows a button to turn sound on.
- Subscriber/member detection on all three platforms, used by the subscriber bonus.

### Fixed

- Connection settings and saved polls could be overwritten with empty defaults if the app
  failed to read them at startup. The app no longer saves anything after a failed read.

## [0.3.1] - 2026-12-13

### Fixed

- **Kick chat works again.** Kick rotated the key its chat feed uses, so no Kick messages or
  votes were arriving even though the connection looked fine. The connector now uses the new
  key, and it shows an error instead of looking "connected" if Kick ever rejects it again.
- **Ties are now reported as ties.** A poll that ended with two or more options tied for the
  most votes announced only one of them as the winner. The chat message now reads
  "Tie between: A (50%), B (50%)", and the results, history and overlay preview highlight
  every tied option.
- A poll that ended with no votes no longer announces "Winner: no votes" in chat. It now
  says no votes were received, and the history shows just "No votes".

## [0.3.0] - 2026-10-04

### ✨ Highlights

- **Votes now show which platform they came from.** The poll overlay and the in-app
  preview/history render a stacked, color-coded bar per option — Twitch, YouTube, and Kick
  each get their own segment and color, with a legend.
- **Poll history got a lot more detailed.** Each entry now shows the winner, total votes per
  platform, and an expandable audit log listing every individual vote (voter, platform,
  chosen option, timestamp).

### Fixed

- A chat client (notably Twitch's own web UI) silently appends an invisible character when
  you resend an identical message, to dodge the platform's duplicate-message filter — this
  could make a resent vote fail to match its option. Votes are now normalized to strip these
  before matching.
- The Kick connector was re-processing its own poll start/end chat announcements as incoming
  messages when they echoed back over the Pusher socket.

## [0.2.0] - 2026-08-25

### ✨ Highlights

- **YouTube chat reading no longer needs a Google account.** No OAuth, no login, and no
  more hitting Google's 10,000-unit/day quota mid-stream. Just paste your live's URL in
  Connections — supports `watch?v=`, `youtu.be/`, `/live/`, and `/@handle/live` links.
  Trade-off: YouTube is read-only now (it can't post the start/end chat announcement the
  way Twitch and Kick still do).
- **The app now speaks English**, alongside the existing Portuguese. It auto-detects your
  OS language on first run and falls back to English for anything that isn't Portuguese;
  switch anytime in Settings.
- **In-app update notifications** — on launch, the app checks GitHub for a newer release
  and shows a persistent toast with a link if one's available.

### Added

- Persistent log files for troubleshooting, with a one-click "Open logs folder" button in
  Settings. Keeps the last 5 sessions.
- A global toast notification system — connection drops, save failures, and other
  background errors now surface visibly instead of failing silently.
- "Open repository on GitHub" button and the current app version, both visible in the UI.
- A length limit on poll options, matching the existing question length limit.

### Fixed

- Kick chat reading was broken (wrong Pusher channel name, wrong event name, wrong message
  field) — fixed by sniffing Kick's own live traffic instead of relying on third-party docs.
- Kick chat announcements (poll start/end) were failing with an HTTP 500.
- Several YouTube live-URL formats failed to resolve, including unlisted/private streams
  and channel `/live` redirects.
- Long, unbroken poll option text (e.g. no spaces) could overflow the whole window instead
  of wrapping.
- Chat announcement messages could exceed Twitch/Kick's 500-character limit with many long
  options — now truncated safely with a "+N more" indicator.
- Settings could get stuck showing "Saving…" forever under certain conditions.
- The update-available toast could appear twice.

### Security

- The bundled OAuth app credentials (`.env`) are now encrypted at rest (AES-256-GCM)
  instead of shipped as plain text, with the encryption key generated locally per build and
  never committed to source — relevant now that the project is open source.

### Internal

- GitHub Actions release workflow: pushing a `v*` tag now builds Windows, macOS
  (universal), and Linux bundles and publishes them as a pre-release automatically.
- Backend (Rust) error messages are now localized too, not just the UI.

## [0.1.0] - 2026-08-23

Initial release.
