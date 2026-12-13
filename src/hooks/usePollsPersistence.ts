"use client";

import { useEffect, useRef } from "react";
import { usePollStore } from "@/store/usePollStore";
import { loadPollsData, savePollsData } from "@/lib/polls/persistence";
import { useToastStore } from "@/store/useToastStore";
import { useTranslation, translate } from "@/lib/i18n/useTranslation";

export function usePollsPersistence() {
  const { t } = useTranslation();
  const {
    templates,
    history,
    giveawayPresets,
    giveawayHistory,
    setPollsData,
    setPollsDataLoaded,
    settingsLoaded,
    pollsDataLoaded,
  } = usePollStore();
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveBlocked = useRef(false);

  // Waits for useSettingsPersistence to finish loading first (assumes it's mounted
  // alongside this hook, which it always is in app/page.tsx) — locale lives in settings,
  // and this hook's own startup log line needs it to already be correct rather than racing
  // against settings' own load and printing in whatever locale happened to be active first.
  // Like settings, "loaded" is the store's own flag (see useSettingsPersistence): a store
  // re-created by a dev hot reload starts empty and must re-read the file before any save.
  useEffect(() => {
    if (!settingsLoaded || pollsDataLoaded) return;
    loadPollsData()
      .then((saved) => {
        if (Object.keys(saved).length > 0) setPollsData(saved);
        saveBlocked.current = false;
        // translate(), not t() — same reasoning as useSettingsPersistence: this runs in an
        // async callback whose t() closure predates both this load and settings' own load
        // (which is what actually sets the locale), so it can't reliably reflect it.
        console.log(
          translate("log.pollsDataLoaded", {
            templates: saved.templates?.length ?? 0,
            history: saved.history?.length ?? 0,
          })
        );
      })
      .catch((err) => {
        // Same guard as useSettingsPersistence: never save over polls-data.json after failing
        // to read it, or the templates/history in it would be replaced by empty lists.
        saveBlocked.current = true;
        console.error(translate("log.pollsDataLoadFailed"), err);
        useToastStore.getState().pushToast(translate("toast.falhaCarregarPolls"), "error");
      })
      .finally(() => {
        setPollsDataLoaded();
      });
  }, [settingsLoaded, pollsDataLoaded]); // eslint-disable-line react-hooks/exhaustive-deps

  // auto-save with debounce whenever templates/history change — only after they came from disk
  useEffect(() => {
    if (!pollsDataLoaded || saveBlocked.current) return;

    if (debounceRef.current) clearTimeout(debounceRef.current);

    debounceRef.current = setTimeout(() => {
      savePollsData({ templates, history, giveawayPresets, giveawayHistory }).catch(() => {
        useToastStore.getState().pushToast(t("toast.falhaSalvarPolls"), "error");
      });
    }, 800);

    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [templates, history, giveawayPresets, giveawayHistory, pollsDataLoaded, t]);

  return { loaded: pollsDataLoaded };
}
