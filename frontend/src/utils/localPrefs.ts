/** Theme and the header currency are the only preferences stored across visits. */

const GLOBAL_PREF_KEYS = new Set(["capital.themeMode", "capital.displayCurrency"]);

/** Drop every app preference except theme and display currency. */
export const retainGlobalPrefs = (): void => {
  try {
    const stale: Array<string> = [];
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index);
      if (key && key.startsWith("capital.") && !GLOBAL_PREF_KEYS.has(key)) {
        stale.push(key);
      }
    }
    for (const key of stale) {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Ignore private mode / disabled storage.
  }
};

export const readLocalString = (key: string): string | null => {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
};

export const writeLocalString = (key: string, value: string): void => {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore quota / private mode failures.
  }
};

