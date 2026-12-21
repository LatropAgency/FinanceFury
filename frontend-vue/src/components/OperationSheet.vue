<script setup lang="ts">
/** Bottom-sheet manual operation entry — create (op=null) or edit (op set). */
import { reactive, ref, watch, computed } from "vue";
import { useI18n } from "vue-i18n";
import { Button } from "konsta/vue";
import { Decimal } from "decimal.js";
import type { OperationRecord, OperationType } from "@core/db/records";
import { useDataStore } from "@/stores/data";
import { todayIso } from "@/utils/dates";
import BottomSheet from "@/components/BottomSheet.vue";
import DatePicker from "@/components/DatePicker.vue";
import FilterChip from "@/components/FilterChip.vue";
import { inputClass } from "@/utils/inputStyles";
import { suggestTickers, type TickerSuggestion } from "@/quotes/instruments";

const props = defineProps<{
  opened: boolean;
  op: OperationRecord | null;
  /** Quick-add entry point: preselect this type when creating (op=null). */
  initialType?: OperationType;
}>();
const emit = defineEmits<{ close: [] }>();

const { t } = useI18n();
const data = useDataStore();

const TYPES: OperationType[] = [
  "buy",
  "sell",
  "deposit",
  "withdrawal",
  "dividend",
  "fee",
  "tax",
  "split",
  "spinoff",
  "merge",
];
const TRADE_TYPES = new Set<OperationType>(["buy", "sell"]);
const CORP_TYPES = new Set<OperationType>(["split", "spinoff", "merge"]);
const CURRENCIES = ["RUB", "USD", "EUR", "PLN", "BYN"] as const;

const form = reactive({
  account_id: "",
  op_date: "",
  type: "buy" as OperationType,
  ticker: "",
  quantity: "",
  price: "",
  amount: "",
  currency: "RUB",
  comment: "",
});

/** Surfaced save failures (Dexie write errors) instead of unhandled rejections. */
const saveError = ref<string | null>(null);
/** In-flight guard: a double-tap while the write awaits would insert twice. */
const saving = ref(false);

/** Set by the open watcher when it reassigns account_id, so the account watcher
 * below skips its currency sync for that programmatic change. */
let suppressAccountCurrencySync = false;

watch(
  () => props.opened,
  (opened) => {
    if (!opened) return;
    saveError.value = null;
    const op = props.op;
    const account = data.accountById.get(op?.account_id ?? "") ?? data.accounts[0];
    const prevAccountId = form.account_id;
    form.account_id = account?.id ?? "";
    // Editing an operation keeps the operation's own currency; the account-
    // currency sync below must only apply to genuine user account changes.
    form.currency = op?.currency ?? account?.currency ?? "RUB";
    if (form.account_id !== prevAccountId) suppressAccountCurrencySync = true;
    form.op_date = op?.op_date ?? todayIso();
    form.type = op?.type ?? props.initialType ?? "buy";
    form.ticker = op?.instrument_id
      ? data.instruments.find((i) => i.id === op.instrument_id)?.ticker ?? ""
      : "";
    form.quantity = op?.quantity ?? "";
    form.price = op?.price ?? "";
    form.amount = op?.amount ?? "";
    form.comment = op?.comment ?? "";
  },
);

// Keep the operation currency aligned with the selected account's currency —
// otherwise switching to a USD account silently records the amount in RUB.
watch(
  () => form.account_id,
  (id) => {
    if (suppressAccountCurrencySync) {
      suppressAccountCurrencySync = false;
      return;
    }
    const currency = data.accountById.get(id)?.currency;
    if (currency) form.currency = currency;
  },
);

const isTrade = computed(() => TRADE_TYPES.has(form.type));
const isCorpAction = computed(() => CORP_TYPES.has(form.type));

// --- ticker autocomplete (local instruments + cached MOEX index) -----------------
const tickerFocused = ref(false);
const tickerHighlight = ref(-1);
/** Escape dismisses the popup but keeps focus; the next query change reopens it. */
const tickerDismissed = ref(false);

const tickerSuggestions = computed<TickerSuggestion[]>(() => {
  const q = form.ticker.trim().toUpperCase();
  return q === "" ? [] : suggestTickers(q, data.instruments, data.moexSecIndex);
});

const tickerListOpen = computed(
  () => tickerFocused.value && !tickerDismissed.value && tickerSuggestions.value.length > 0,
);

// The suggestion list changed: invalidate the keyboard highlight position (it
// indexes into the list, so a re-order or re-fetch makes it stale).
watch(tickerSuggestions, () => {
  tickerHighlight.value = -1;
});

// Only a real query change reopens a popup dismissed with Escape — an async
// index load or enrichment reload must NOT resurrect it.
watch(() => form.ticker, () => {
  tickerDismissed.value = false;
});

// Fresh sheet = fresh popup state (a blurred-away input may not fire @blur).
watch(
  () => props.opened,
  (opened) => {
    if (!opened) return;
    tickerFocused.value = false;
    tickerDismissed.value = false;
    tickerHighlight.value = -1;
  },
);

function focusTicker(): void {
  tickerFocused.value = true;
  tickerDismissed.value = false;
  void data.ensureMoexSecIndex();
}

/** Blur clears focus AND the highlight: a hidden list must not leave a dangling
 *  aria-activedescendant, and refocus must not pre-select a stale option. */
function onTickerBlur(): void {
  tickerFocused.value = false;
  tickerHighlight.value = -1;
}

function pickSuggestion(s: TickerSuggestion): void {
  form.ticker = s.ticker;
  tickerFocused.value = false;
  tickerHighlight.value = -1;
}

function onTickerKeydown(event: KeyboardEvent): void {
  if (event.key === "Escape") {
    if (tickerListOpen.value) {
      // Dismiss the popup only; consume Escape so BottomSheet's window-level
      // Esc-close doesn't fire and drop the whole form.
      event.stopPropagation();
      tickerDismissed.value = true;
      tickerHighlight.value = -1;
    }
    // Popup closed: let Escape bubble up — BottomSheet closes the sheet.
    return;
  }
  if (!tickerListOpen.value) return;
  const count = tickerSuggestions.value.length;
  if (event.key === "ArrowDown") {
    event.preventDefault();
    tickerHighlight.value = (tickerHighlight.value + 1) % count;
  } else if (event.key === "ArrowUp") {
    event.preventDefault();
    tickerHighlight.value = (tickerHighlight.value - 1 + count) % count;
  } else if (event.key === "Enter" && tickerHighlight.value >= 0) {
    const s = tickerSuggestions.value[tickerHighlight.value];
    if (s !== undefined) {
      event.preventDefault();
      pickSuggestion(s);
    }
  }
}

/** Buy/sell: amount derives from qty×price when both present (exact decimal).
 * Corporate actions: cash is untouched — amount is always "0". */
function computedAmount(): string {
  if (isCorpAction.value) {
    return "0";
  }
  const qty = form.quantity.trim();
  const price = form.price.trim();
  if (isTrade.value && qty !== "" && price !== "") {
    try {
      return new Decimal(qty).mul(price).toString();
    } catch {
      // Malformed free-text numbers ("1,5", "abc") — treat as empty so the
      // Save button stays disabled instead of throwing during render.
      return "";
    }
  }
  return form.amount;
}

/** Strict decimal check: rejects free-text junk ("1,5", "1 000", "abc") and
 * decimal.js's "NaN" acceptance, which would otherwise poison replay. */
function strictDecimal(raw: string): Decimal | null {
  try {
    const d = new Decimal(raw.trim());
    return d.isFinite() && !d.isNaN() ? d : null;
  } catch {
    return null;
  }
}

const canSave = computed(() => {
  if (!form.account_id || !form.op_date) return false;
  // Corporate actions carry no amount — the credited quantity is the payload.
  // Split/spinoff credit shares (must be positive); merge cancels them (may be
  // negative). Zero quantity is meaningless (replay skips such rows).
  if (isCorpAction.value) {
    const qty = strictDecimal(form.quantity);
    if (qty === null || qty.isZero()) return false;
    if (form.type === "split" || form.type === "spinoff") return qty.isPositive();
    return true; // merge: negative (cancellation) is valid
  }
  // Plain amounts (deposit/withdrawal/dividend/fee/tax) are stored verbatim —
  // validate here or junk ("1,5", "abc") would throw during replay reads.
  if (!isTrade.value) return strictDecimal(form.amount) !== null;
  // Trades: each non-empty quantity/price must be a strict decimal.
  if (form.quantity.trim() !== "" && strictDecimal(form.quantity) === null) return false;
  if (form.price.trim() !== "" && strictDecimal(form.price) === null) return false;
  // With qty or price empty, computedAmount falls back to the prefilled amount
  // verbatim (legacy shape) — the fallback must be strict too, or junk amount
  // gets stored (e.g. typed as deposit, then switched to buy).
  if (form.quantity.trim() === "" || form.price.trim() === "") {
    return strictDecimal(form.amount) !== null;
  }
  return true; // both present: amount = qty × price, both strict decimals
});

async function save(): Promise<void> {
  if (!canSave.value || saving.value) return;
  saving.value = true;
  saveError.value = null;
  const ticker = form.ticker.trim().toUpperCase();
  const shared = {
    account_id: form.account_id,
    op_date: form.op_date,
    op_time: props.op?.op_time ?? null,
    type: form.type,
    // Store trimmed values: the gate trims, so " 42 " would pass yet poison
    // replay reads (core STRICT_DEC rejects whitespace).
    quantity:
      (isTrade.value || isCorpAction.value) && form.quantity.trim() !== ""
        ? form.quantity.trim()
        : null,
    price: isTrade.value && form.price.trim() !== "" ? form.price.trim() : null,
    amount: computedAmount().trim(),
    currency: form.currency,
    dividend_gross: props.op?.dividend_gross ?? null,
    tax: props.op?.tax ?? null,
    comment: form.comment.trim() === "" ? null : form.comment.trim(),
  };
  try {
    if (props.op) {
      // Mirror the create path: resolve-or-create the instrument so correcting
      // the ticker to an unregistered symbol doesn't silently null it out and
      // drop the operation from replay.
      const instrumentId = ticker
        ? (await data.ensureInstrument(ticker, form.currency))?.id ?? null
        : null;
      await data.updateOperation(props.op.id, { ...shared, instrument_id: instrumentId });
    } else {
      await data.createOperation({ ...shared, ticker: ticker || null });
    }
    emit("close");
  } catch (err) {
    saveError.value = t("ops.saveFailed", {
      message: err instanceof Error ? err.message : String(err),
    });
  } finally {
    saving.value = false;
  }
}

async function remove(): Promise<void> {
  const op = props.op;
  if (!op) return;
  if (!window.confirm(t("ops.deleteOperationConfirm"))) return;
  try {
    await data.deleteOperation(op.id);
    emit("close");
  } catch (err) {
    saveError.value = t("ops.saveFailed", {
      message: err instanceof Error ? err.message : String(err),
    });
  }
}
</script>

<template>
  <!-- BottomSheet teleports itself to <body>, painting above the sticky tabbar. -->
  <BottomSheet
    :opened="props.opened"
    :title="props.op ? t('ops.editOperation') : t('ops.newOperation')"
    @close="emit('close')"
  >
    <div class="flex flex-col gap-4 p-4">

        <!-- Wrapping chips: 10 types never fit a segmented row on a phone. -->
        <div class="flex flex-wrap gap-2">
          <FilterChip
            v-for="type in TYPES"
            :key="type"
            :active="form.type === type"
            @click="form.type = type"
          >
            {{ t(`types.${type}`) }}
          </FilterChip>
        </div>

        <label class="flex flex-col gap-1 text-xs text-gray-500 dark:text-gray-400">
          {{ t("ops.account") }}
          <select v-if="data.accounts.length" v-model="form.account_id" :class="inputClass">
            <option v-for="acc in data.accounts" :key="acc.id" :value="acc.id">
              {{ acc.name }}
            </option>
          </select>
          <p v-else class="text-sm text-gray-500 dark:text-gray-400">
            {{ t("ops.noAccountsHint") }}
          </p>
        </label>

        <!-- Date + Currency stack on phones: the picker trigger has a large
             intrinsic min-width and would overlap its neighbor in a 2-col grid. -->
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div class="flex min-w-0 flex-col gap-1">
            <span class="text-xs text-gray-500 dark:text-gray-400">{{ t("ops.date") }}</span>
            <DatePicker
              :model-value="form.op_date || null"
              @update:model-value="(v) => (form.op_date = v ?? '')"
            />
          </div>
          <label class="flex min-w-0 flex-col gap-1 text-xs text-gray-500 dark:text-gray-400">
            {{ t("ops.currency") }}
            <select v-model="form.currency" :class="inputClass">
              <option v-for="c in CURRENCIES" :key="c" :value="c">{{ c }}</option>
            </select>
          </label>
        </div>

        <label class="relative flex flex-col gap-1 text-xs text-gray-500 dark:text-gray-400">
          {{ t("ops.ticker") }}
          <input
            v-model="form.ticker"
            type="text"
            autocomplete="off"
            :placeholder="t('ops.tickerPlaceholder')"
            :class="inputClass"
            role="combobox"
            aria-autocomplete="list"
            :aria-expanded="tickerListOpen"
            :aria-controls="tickerListOpen ? 'ticker-listbox' : undefined"
            :aria-activedescendant="tickerHighlight >= 0 ? `ticker-opt-${tickerHighlight}` : undefined"
            @focus="focusTicker"
            @blur="onTickerBlur"
            @keydown="onTickerKeydown"
          />
          <!-- mousedown.prevent keeps focus on the input so the click lands -->
          <ul
            v-if="tickerListOpen"
            id="ticker-listbox"
            class="absolute left-0 right-0 top-full z-20 mt-1 max-h-56 overflow-y-auto rounded-xl border border-gray-200 bg-white py-1 shadow-lg dark:border-gray-700 dark:bg-gray-800"
            role="listbox"
          >
            <li
              v-for="(s, i) in tickerSuggestions"
              :id="`ticker-opt-${i}`"
              :key="s.ticker"
              role="option"
              :aria-selected="i === tickerHighlight"
              class="flex cursor-pointer items-baseline gap-2 px-3 py-1.5 text-sm"
              :class="i === tickerHighlight ? 'bg-blue-50 dark:bg-blue-950/50' : ''"
              @mousedown.prevent="pickSuggestion(s)"
            >
              <span class="font-medium text-gray-900 dark:text-gray-100">{{ s.ticker }}</span>
              <span
                v-if="s.name !== null"
                class="min-w-0 truncate text-xs text-gray-500 dark:text-gray-400"
              >
                {{ s.name }}
              </span>
            </li>
          </ul>
        </label>

        <div v-if="isTrade" class="grid grid-cols-2 gap-3">
          <label class="flex min-w-0 flex-col gap-1 text-xs text-gray-500 dark:text-gray-400">
            {{ t("ops.quantity") }}
            <input v-model="form.quantity" type="text" inputmode="decimal" :class="inputClass" />
          </label>
          <label class="flex min-w-0 flex-col gap-1 text-xs text-gray-500 dark:text-gray-400">
            {{ t("ops.price") }}
            <input v-model="form.price" type="text" inputmode="decimal" :class="inputClass" />
          </label>
        </div>
        <label
          v-else-if="isCorpAction"
          class="flex flex-col gap-1 text-xs text-gray-500 dark:text-gray-400"
        >
          {{ t("ops.corpQuantity") }}
          <input v-model="form.quantity" type="text" inputmode="decimal" :class="inputClass" />
        </label>

        <label v-if="!isTrade && !isCorpAction" class="flex flex-col gap-1 text-xs text-gray-500 dark:text-gray-400">
          {{ t("ops.amount") }}
          <input
            v-model="form.amount"
            type="text"
            inputmode="decimal"
            :class="inputClass"
          />
        </label>
        <label v-else-if="isTrade" class="flex flex-col gap-1 text-xs text-gray-500 dark:text-gray-400">
          {{ t("ops.amountDerived") }}
          <output class="rounded-lg bg-gray-100 px-3 py-2 text-sm dark:bg-gray-800">
            {{ computedAmount() || "—" }}
          </output>
        </label>

        <label class="flex flex-col gap-1 text-xs text-gray-500 dark:text-gray-400">
          {{ t("ops.comment") }}
          <input v-model="form.comment" type="text" :class="inputClass" />
        </label>

        <p v-if="saveError" class="text-sm text-red-600 dark:text-red-400">
          {{ saveError }}
        </p>
        <div class="flex items-center gap-2">
          <div v-if="props.op" class="shrink-0">
            <Button outline rounded color="red" @click="remove">
              {{ t("common.delete") }}
            </Button>
          </div>
          <div class="flex-1">
            <Button filled rounded strong :disabled="!canSave || saving" @click="save">
              {{ t("common.save") }}
            </Button>
          </div>
        </div>
      </div>
  </BottomSheet>
</template>