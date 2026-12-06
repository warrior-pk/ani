/**
 * Settings persisted to chrome.storage.local. Insert size and retained history
 * are configurable; OCR is fixed product behaviour.
 */

export const HISTORY_LIMIT_OPTIONS = [1, 5, 10, 20, 50] as const;
export const INSERT_LIMIT_OPTIONS = [0, 50000, 120000, 250000, 500000] as const;
export const SITE_IDS = ['chatgpt', 'gemini', 'claude'] as const;
export type SiteId = typeof SITE_IDS[number];

export interface ExtensionSettings {
  insertLimit: number;
  insertLimitBySite: Partial<Record<SiteId, number>>;
  historyLimit: number;
  historyLimitBySite: Partial<Record<SiteId, number>>;
  ocrEnabled: boolean;
}

export const DEFAULT_SETTINGS: ExtensionSettings = {
  insertLimit: 120000, // max characters auto-inserted into the chat (Copy is never limited)
  insertLimitBySite: {},
  historyLimit: 10,
  historyLimitBySite: {},

  // Behaviour constants (not user-configurable). Forced on load so values
  // stored by earlier versions of the settings UI can never resurface.
  ocrEnabled: true,
};

export function resolveSettingsForSite(
  settings: Partial<ExtensionSettings>,
  siteId: SiteId
): Pick<ExtensionSettings, 'insertLimit'> {
  const globalLimit = isInsertLimit(settings.insertLimit)
    ? settings.insertLimit
    : DEFAULT_SETTINGS.insertLimit;
  const siteLimit = settings.insertLimitBySite?.[siteId];
  return {
    insertLimit: isInsertLimit(siteLimit) ? siteLimit : globalLimit,
  };
}

function isInsertLimit(value: unknown): value is number {
  return typeof value === 'number' && INSERT_LIMIT_OPTIONS.includes(value as typeof INSERT_LIMIT_OPTIONS[number]);
}

export async function loadSettings() {
  try {
    const stored = ((await chrome.storage.local.get('settings')) || {}) as { settings?: Record<string, any> };
    const { themeMode: _legacyThemeMode, themeModeBySite: _legacySiteModes, ...storedSettings } = stored.settings || {};
    const settings = {
      ...DEFAULT_SETTINGS,
      ...storedSettings,
      insertLimitBySite: { ...DEFAULT_SETTINGS.insertLimitBySite, ...storedSettings.insertLimitBySite },
      historyLimitBySite: { ...DEFAULT_SETTINGS.historyLimitBySite, ...storedSettings.historyLimitBySite },
      ocrEnabled: true,
    };
    return settings;
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export async function saveSettings(settings: Record<string, any>) {
  try {
    await chrome.storage.local.set({ settings });
  } catch {
    /* storage may be unavailable in test harnesses */
  }
}
