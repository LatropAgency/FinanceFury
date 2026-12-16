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

const props = defineProps<{ opened: boolean; op: OperationRecord | null }>();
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
];
const TRADE_TYPES = new Set<OperationType>(["buy", "sell"]);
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
    form.type = op?.type ?? "buy";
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

/** Buy/sell: amount derives from qty×price when both present (exact decimal). */
function computedAmount(): string {
  if (isTrade.value && form.quantity !== "" && form.price !== "") {
    try {
      return new Decimal(form.quantity).mul(form.price).toString();
    } catch {
      // Malformed free-text numbers ("1,5", "abc") — treat as empty so the
      // Save button stays disabled instead of throwing during render.
      return "";
    }
  }
  return form.amount;
}

const canSave = computed(() =>
  Boolean(form.account_id && form.op_date && computedAmount() !== ""),
);

async function save(): Promise<void> {
  if (!canSave.value) return;
  const ticker = form.ticker.trim().toUpperCase();
  const shared = {
    account_id: form.account_id,
    op_date: form.op_date,
    op_time: props.op?.op_time ?? null,
    type: form.type,
    quantity: isTrade.value && form.quantity !== "" ? form.quantity : null,
    price: isTrade.value && form.price !== "" ? form.price : null,
    amount: computedAmount(),
    currency: form.currency,
    dividend_gross: props.op?.dividend_gross ?? null,
    tax: props.op?.tax ?? null,
    comment: form.comment.trim() === "" ? null : form.comment.trim(),
  };
  try {
    if (props.op) {
      const instrumentId = ticker
        ? data.instruments.find((i) => i.ticker === ticker)?.id ?? null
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

        <!-- Wrapping chips: 7 types never fit a segmented row on a phone. -->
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

        <label class="flex flex-col gap-1 text-xs text-gray-500 dark:text-gray-400">
          {{ t("ops.ticker") }}
          <input
            v-model="form.ticker"
            type="text"
            autocomplete="off"
            :placeholder="t('ops.tickerPlaceholder')"
            :class="inputClass"
          />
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

        <label class="flex flex-col gap-1 text-xs text-gray-500 dark:text-gray-400">
          {{ isTrade ? t("ops.amountDerived") : t("ops.amount") }}
          <input
            v-if="!isTrade"
            v-model="form.amount"
            type="text"
            inputmode="decimal"
            :class="inputClass"
          />
          <output v-else class="rounded-lg bg-gray-100 px-3 py-2 text-sm dark:bg-gray-800">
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
            <Button filled rounded strong :disabled="!canSave" @click="save">
              {{ t("common.save") }}
            </Button>
          </div>
        </div>
      </div>
  </BottomSheet>
</template>