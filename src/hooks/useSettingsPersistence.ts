"use client";

import { useEffect, useRef, useState } from "react";
import { usePollStore } from "@/store/usePollStore";
import { loadSettings, saveSettings } from "@/lib/settings/persistence";
import { useToastStore } from "@/store/useToastStore";
import { useTranslation, translate, detectSystemLocale } from "@/lib/i18n/useTranslation";

export type SaveStatus = "idle" | "saving" | "saved" | "error";

export function useSettingsPersistence() {
  const { t } = useTranslation();
  const { settings, setSettings, settingsLoaded, setSettingsLoaded } = usePollStore();
  const [status, setStatus] = useState<SaveStatus>("idle");
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveBlocked = useRef(false);

  // "Loaded" lives in the store, not in this hook: in `next dev`, editing a module the store
  // imports re-creates the store with DEFAULT_SETTINGS while this component keeps its state. A
  // local flag would still say "loaded" and autosave those defaults over settings.json, wiping
  // the bot logins. Keyed on the store's flag, a fresh store re-reads the file before anything
  // is saved.
  useEffect(() => {
    if (settingsLoaded) return;
    loadSettings()
      .then((saved) => {
        // No saved locale (fresh install, or an older settings.json from before locale
        // existed) — detect it from the OS instead of silently keeping the hardcoded "pt"
        // default. Merged in unconditionally so this also covers a truly empty store (saved
        // === {}), which the old `if (Object.keys(saved).length > 0)` guard would've skipped
        // entirely, never giving detection a chance to run.
        const merged = saved.locale ? saved : { ...saved, locale: detectSystemLocale() };
        setSettings(merged);
        saveBlocked.current = false;
        // translate(), not t() — t's closure was captured at mount, before this async load
        // resolved and (possibly) changed the locale; translate() reads the store fresh, so
        // it reflects the just-loaded locale instead of always printing in the previous one.
        console.log(translate("log.settingsLoaded", { count: Object.keys(merged).length }));
      })
      .catch((err) => {
        // Couldn't read settings.json (e.g. the store handle went stale across a webview
        // reload). Saving now would write the in-memory defaults over the real file and wipe
        // the bot logins — so autosave stays off for this session instead.
        saveBlocked.current = true;
        console.error(translate("log.settingsLoadFailed"), err);
        useToastStore.getState().pushToast(translate("toast.falhaCarregarConfiguracoes"), "error");
      })
      .finally(() => {
        setSettingsLoaded();
      });
  }, [settingsLoaded]); // eslint-disable-line react-hooks/exhaustive-deps

  // auto-save with debounce whenever settings change — only once this store's settings came
  // from disk, so the defaults it starts with are never written.
  useEffect(() => {
    if (!settingsLoaded || saveBlocked.current) return;

    if (debounceRef.current) clearTimeout(debounceRef.current);

    setStatus("saving");

    debounceRef.current = setTimeout(async () => {
      try {
        await saveSettings(settings);
        setStatus("saved");
        setTimeout(() => setStatus("idle"), 2000);
      } catch {
        setStatus("error");
        setTimeout(() => setStatus("idle"), 3000);
        useToastStore.getState().pushToast(t("toast.falhaSalvarConfiguracoes"), "error");
      }
    }, 800);

    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [settings, settingsLoaded, t]);

  return { loaded: settingsLoaded, status };
}

export function useSaveStatus(status: SaveStatus) {
  const { t } = useTranslation();
  if (status === "saving") return { label: t("settings.saveStatusSaving"), color: "text-zinc-400" };
  if (status === "saved") return { label: t("settings.saveStatusSaved"), color: "text-green-400" };
  if (status === "error") return { label: t("settings.saveStatusError"), color: "text-red-400" };
  return { label: "", color: "" };
}
