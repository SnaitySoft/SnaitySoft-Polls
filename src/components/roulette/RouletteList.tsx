"use client";

import { useEffect, useState } from "react";
import { Gift, Users } from "lucide-react";
import {
  RouletteEntry,
  ListLayoutKey,
  LIST_LAYOUTS,
  mod,
  reelTravelRows,
  reelPositionAt,
  reelBlurPx,
} from "@/lib/roulette/engine";
import { PlatformIcons } from "./PlatformIcons";
import styles from "./RouletteList.module.css";

const ROW_GAP_PX = 8;

interface RouletteListProps {
  entries: RouletteEntry[];
  spinId: number; // bump to trigger a new draw
  winnerId: string | null; // entry the reel lands on for the current spinId; rests on it while set
  onSpinEnd?: () => void;
  emptyLabel: string;
  title: string;
  footerText: string;
  layout: ListLayoutKey;
  durationMs: number;
  scale?: number;
}

// Vertical "slot reel" draw: the list scrolls past a fixed highlight bar and stops with the
// winner in it. The OBS overlay (src-tauri/src/overlay.rs) runs the exact same math from
// engine.ts (travel, easing, blur), so the dashboard and the stream stop in lockstep.
export function RouletteList({
  entries,
  spinId,
  winnerId,
  onSpinEnd,
  emptyLabel,
  title,
  footerText,
  layout,
  durationMs,
  scale = 1,
}: RouletteListProps) {
  // Only set while a draw is animating; otherwise the reel rests on the winner (or the first entry).
  const [anim, setAnim] = useState<{ p: number; blur: number } | null>(null);

  useEffect(() => {
    if (spinId === 0) return;
    const winnerIndex = entries.findIndex((e) => e.id === winnerId);
    if (winnerIndex < 0) return;

    const travel = reelTravelRows(spinId, durationMs);
    const start = performance.now();
    let raf = 0;
    const frame = (now: number) => {
      const t = Math.min(1, (now - start) / durationMs);
      setAnim({ p: reelPositionAt(t, winnerIndex, travel), blur: reelBlurPx(t, travel, durationMs) });
      if (t < 1) raf = requestAnimationFrame(frame);
      else setAnim(null);
    };
    raf = requestAnimationFrame(frame);

    // Same +100ms as the overlay's reveal timer, so both declare the winner together.
    const timeout = setTimeout(() => onSpinEnd?.(), durationMs + 100);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(timeout);
      setAnim(null);
    };
    // entries/winnerId/onSpinEnd are read from the same render that set spinId, so they're
    // already current — deliberately omitted so this only fires on an actual new draw.
  }, [spinId]); // eslint-disable-line react-hooks/exhaustive-deps

  const { visibleRows, rowPx } = LIST_LAYOUTS[layout];
  const half = (visibleRows - 1) / 2;
  const n = entries.length;
  const restIndex = winnerId ? Math.max(0, entries.findIndex((e) => e.id === winnerId)) : 0;
  const p = anim ? anim.p : restIndex;
  const blur = anim ? anim.blur : 0;
  const base = Math.floor(p);

  const rows: { key: number; top: number; entry: RouletteEntry }[] = [];
  if (n > 0) {
    for (let k = -half - 1; k <= half + 1; k++) {
      const index = base + k;
      rows.push({
        key: k,
        top: (index - p + half) * rowPx + ROW_GAP_PX / 2,
        entry: entries[mod(index, n)],
      });
    }
  }
  const center = n > 0 ? entries[mod(Math.round(p), n)] : null;
  const iconSize = layout === "slim" ? 12 : 15;

  return (
    <div className={styles.root} data-layout={layout} style={{ zoom: scale }}>
      <div className={styles.header}>
        <div className={styles.headerInner}>
          <span className={styles.gift}>
            <Gift size={18} />
          </span>
          <span className={styles.title}>{title}</span>
        </div>
      </div>

      <div className={styles.frame}>
        <div className={styles.viewport} style={{ height: visibleRows * rowPx }}>
          <div className={styles.strip} style={{ filter: blur > 0.15 ? `blur(${blur.toFixed(2)}px)` : undefined }}>
            {rows.map((r) => (
              <div key={r.key} className={styles.row} style={{ top: r.top, height: rowPx - ROW_GAP_PX }}>
                <PlatformIcons platforms={r.entry.platforms} size={iconSize} />
                <span className={styles.label}>{r.entry.label}</span>
              </div>
            ))}
          </div>

          {center ? (
            <div className={styles.highlight} style={{ top: half * rowPx + 1, height: rowPx - 2 }}>
              <span className={styles.arrowL} />
              <PlatformIcons platforms={center.platforms} size={iconSize + 3} mono />
              <span className={styles.label}>{center.label}</span>
              <span className={styles.arrowR} />
            </div>
          ) : (
            <div className={styles.empty}>{emptyLabel}</div>
          )}
        </div>

        {layout === "completa" && !anim && footerText && (
          <div className={styles.footer}>
            <Users size={20} />
            {footerText}
          </div>
        )}
      </div>
    </div>
  );
}
