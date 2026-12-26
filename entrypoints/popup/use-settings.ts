import { useCallback, useEffect, useRef, useState } from "react";
import {
  DEFAULT_SETTINGS,
  normalizeSettings,
  SettingsBackupCore,
  STORAGE_KEY,
  ThemeCore,
  type Settings
} from "./theme";

/**
 * Mirrors the legacy popup: reads the whole settings object, merges a patch
 * just before writing, and debounces input events so range sliders do not
 * produce one storage write per pixel.
 */
export function useSettings() {
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [clock, setClock] = useState(0);
  const pending = useRef<Partial<Settings>>({});
  const timer = useRef<number | null>(null);
  const writing = useRef(false);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const [attempt, setAttempt] = useState(0);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const flush = useCallback(async () => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
    if (writing.current) return;
    if (!Object.keys(pending.current).length) return;
    writing.current = true;
    try {
      // Drain every patch, including edits made while a storage write was in
      // flight; dropping the second one made rapid switches look ignored.
      while (Object.keys(pending.current).length) {
        const patch = pending.current;
        pending.current = {};
        try {
          const result = await chrome.storage.local.get(STORAGE_KEY);
          const current = (result[STORAGE_KEY] ?? {}) as Settings;
          const next = {
            ...DEFAULT_SETTINGS,
            ...SettingsBackupCore.withoutRetiredSearchSettings(current),
            ...ThemeCore.normalize(current),
            ...patch
          };
          await chrome.storage.local.set({ [STORAGE_KEY]: next });
          setSettings(normalizeSettings(next));
        } catch (error) {
          pending.current = { ...patch, ...pending.current };
          throw error;
        }
      }
    } finally {
      writing.current = false;
    }
  }, []);

  const update = useCallback(
    (patch: Partial<Settings>, immediate = false) => {
      if (status !== "ready") return;
      setSettings((previous) => normalizing({ ...previous, ...patch }));
      Object.assign(pending.current, patch);
      if (timer.current !== null) window.clearTimeout(timer.current);
      if (immediate) {
        void flush();
      } else {
        timer.current = window.setTimeout(() => void flush(), 140);
      }
    },
    [flush, status]
  );

  const reset = useCallback(async () => {
    pending.current = {};
    if (timer.current !== null) window.clearTimeout(timer.current);
    await chrome.storage.local.set({ [STORAGE_KEY]: DEFAULT_SETTINGS });
    setSettings(DEFAULT_SETTINGS);
    ThemeCore.apply(document.documentElement, DEFAULT_SETTINGS);
  }, []);

  useEffect(() => {
    let current = true;
    let updated = false;
    const applyStored = (raw: Settings | undefined) => {
      const next = normalizeSettings(raw);
      const tone = ThemeCore.apply(document.documentElement, next);
      document.documentElement.classList.toggle("dark", tone === "dark");
      setSettings(next);
      setStatus("ready");
    };
    const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area !== "local" || !changes[STORAGE_KEY] || writing.current) return;
      updated = true;
      applyStored(changes[STORAGE_KEY].newValue as Settings | undefined);
    };
    chrome.storage.onChanged.addListener(listener);
    void (async () => {
      try {
        const result = await chrome.storage.local.get(STORAGE_KEY);
        // A change received during the initial read supersedes its old snapshot.
        if (current && !updated) applyStored(result[STORAGE_KEY] as Settings | undefined);
      } catch {
        if (current && !updated) setStatus("failed");
      }
    })();
    return () => {
      current = false;
      chrome.storage.onChanged.removeListener(listener);
    };
  }, [attempt]);

  useEffect(() => {
    if (status !== "ready") return;
    // ThemeCore.watch rechecks at minute boundaries and on focus, so an
    // "auto" tone crosses day/night while the popup stays open.
    return ThemeCore.watch(
      () => settingsRef.current,
      () => setClock((value) => value + 1)
    );
  }, [settings.themeMode, settings.enabled, status]);

  useEffect(() => {
    if (status !== "ready") return;
    // Keep the popup itself in the selected tone so the preview follows the
    // forum colours while the user edits them.
    const tone = ThemeCore.apply(document.documentElement, settings);
    document.documentElement.classList.toggle("dark", tone === "dark");
  }, [settings, clock, status]);

  return {
    settings,
    update,
    reset,
    flush,
    status,
    retry: () => {
      setStatus("loading");
      setAttempt((value) => value + 1);
    },
    tone: ThemeCore.resolveTone(settings) as "light" | "dark"
  };
}

function normalizing(settings: Settings): Settings {
  return { ...settings, ...ThemeCore.normalize(settings) };
}
