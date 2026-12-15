/**
 * localStorage-backed reactive preference. Values round-trip through JSON so
 * null/number/boolean survive; strings are stored JSON-quoted (deliberate —
 * avoids ambiguity between "null" the string and null the value).
 */
import { ref, watch, type Ref } from "vue";

export function persistedRef<T>(key: string, initial: T): Ref<T> {
  const value = ref<T>(initial) as Ref<T>;
  const raw = localStorage.getItem(key);
  if (raw !== null) {
    try {
      value.value = JSON.parse(raw) as T;
    } catch {
      // corrupt stored value — keep the initial
    }
  }
  watch(value, (v) => {
    localStorage.setItem(key, JSON.stringify(v));
  });
  return value;
}