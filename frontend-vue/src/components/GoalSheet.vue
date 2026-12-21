<script setup lang="ts">
/** Bottom-sheet goal entry — create (goal=null) or edit (goal set).
 * Amounts are entered in the goal's own currency (new goals default to the
 * display currency; switching it converts the entered values via FX rates). */
import { reactive, ref, watch, computed } from "vue";
import { useI18n } from "vue-i18n";
import { Button } from "konsta/vue";
import { Decimal } from "decimal.js";
import type { GoalRecord, GoalType } from "@core/db/records";
import { convertGoalAmount, roundGoalMoney } from "@core/domain/goals";
import { getRate } from "@core/domain/fx";
import { useDataStore } from "@/stores/data";
import { useUiStore } from "@/stores/ui";
import BottomSheet from "@/components/BottomSheet.vue";
import DatePicker from "@/components/DatePicker.vue";
import SegmentedControl from "@/components/SegmentedControl.vue";
import { inputClass, selectClass } from "@/utils/inputStyles";

const props = defineProps<{
  opened: boolean;
  goal: GoalRecord | null;
}>();
const emit = defineEmits<{ close: [] }>();

const { t } = useI18n();
const data = useDataStore();
const ui = useUiStore();

const TYPES: ReadonlyArray<{ value: GoalType; label: string }> = [
  { value: "capital", label: t("goals.typeCapital") },
  { value: "dividends", label: t("goals.typeDividends") },
];

const form = reactive({
  name: "",
  type: "capital" as GoalType,
  account_id: "",
  amount: "",
  currency: "RUB",
  target_date: "",
  monthly_topup: "",
  note: "",
});

/** Surfaced save failures (Dexie write errors) instead of unhandled rejections. */
const saveError = ref<string | null>(null);
/** In-flight guard: a double-tap while the write awaits would insert twice. */
const saving = ref(false);
/** Currency-switch refusal when a rate is missing (input never zeroed). */
const rateError = ref<string | null>(null);

/** Goal-currency options: every currency in use, plus the current pick. */
const currencyOptions = computed<Array<{ value: string; label: string }>>(() => {
  const set = new Set<string>(data.brokerAccounts.map((a) => a.currency));
  set.add(ui.displayCurrency);
  set.add(form.currency);
  return [...set].sort().map((c) => ({ value: c, label: c }));
});

/**
 * Switching the goal currency converts the entered amount/top-up so the goal
 * keeps its real-world meaning. A missing OR non-positive rate (manual rows
 * accept "0"/negatives) would silently zero them — refuse and surface why
 * instead. Unparseable fields stay untouched (canSave already blocks them).
 */
function setGoalCurrency(to: string): void {
  const from = form.currency;
  if (to === from) return;
  rateError.value = null;
  const rf = getRate(data.fxRates, from, ui.asOf);
  const rt = getRate(data.fxRates, to, ui.asOf);
  if (rf === null || rf.v.lte(0) || rt === null || rt.v.lte(0)) {
    rateError.value = t("goals.rateMissing", { currency: to });
    return;
  }
  if (strictDecimal(form.amount) !== null) {
    form.amount = roundGoalMoney(convertGoalAmount(form.amount, from, data.fxRates, to, ui.asOf));
  }
  if (strictDecimal(form.monthly_topup) !== null) {
    form.monthly_topup = roundGoalMoney(
      convertGoalAmount(form.monthly_topup, from, data.fxRates, to, ui.asOf),
    );
  }
  form.currency = to;
}

watch(
  () => props.opened,
  (opened) => {
    if (!opened) return;
    saveError.value = null;
    rateError.value = null;
    const goal = props.goal;
    form.name = goal?.name ?? "";
    form.type = goal?.type ?? "capital";
    // Legacy rows carry no account — require a fresh pick (first broker as
    // the starting suggestion); new goals start at the first broker too.
    form.account_id = goal?.account_id ?? data.brokerAccounts[0]?.id ?? "";
    form.amount = goal ? roundGoalMoney(goal.amount) : "";
    // Legacy rows carry no currency — they read as RUB (convertGoalAmount rule).
    form.currency = goal ? goal.currency ?? "RUB" : ui.displayCurrency;
    form.target_date = goal?.target_date ?? "";
    form.monthly_topup = goal ? roundGoalMoney(goal.monthly_topup) : "";
    form.note = goal?.note ?? "";
  },
);

/** Strict decimal check (same gate as OperationSheet): rejects free-text junk
 * and decimal.js's "NaN" acceptance. */
function strictDecimal(raw: string): Decimal | null {
  try {
    const d = new Decimal(raw.trim());
    return d.isFinite() && !d.isNaN() ? d : null;
  } catch {
    return null;
  }
}

const canSave = computed(() => {
  if (!form.name.trim() || !form.target_date) return false;
  // Account association is required — the projection is scoped to it.
  if (!form.account_id) return false;
  const amount = strictDecimal(form.amount);
  if (amount === null || !amount.isPositive()) return false;
  // Top-up is optional; when present it must be a non-negative decimal.
  if (form.monthly_topup.trim() !== "") {
    const topup = strictDecimal(form.monthly_topup);
    if (topup === null || topup.isNegative()) return false;
  }
  return true;
});

async function save(): Promise<void> {
  if (!canSave.value || saving.value) return;
  saving.value = true;
  saveError.value = null;
  const topup = form.monthly_topup.trim() === "" ? "0" : strictDecimal(form.monthly_topup)!.toString();
  const payload = {
    name: form.name.trim(),
    type: form.type,
    account_id: form.account_id,
    amount: strictDecimal(form.amount)!.toString(),
    currency: form.currency,
    target_date: form.target_date,
    monthly_topup: topup,
    note: form.note.trim() === "" ? null : form.note.trim(),
  };
  try {
    if (props.goal) {
      await data.updateGoal(props.goal.id, payload);
    } else {
      await data.createGoal(payload);
    }
    emit("close");
  } catch (err) {
    saveError.value = t("goals.saveFailed", {
      message: err instanceof Error ? err.message : String(err),
    });
  } finally {
    saving.value = false;
  }
}

async function remove(): Promise<void> {
  const goal = props.goal;
  if (!goal) return;
  if (!window.confirm(t("goals.deleteConfirm"))) return;
  try {
    await data.deleteGoal(goal.id);
    emit("close");
  } catch (err) {
    saveError.value = t("goals.saveFailed", {
      message: err instanceof Error ? err.message : String(err),
    });
  }
}
</script>

<template>
  <!-- BottomSheet teleports itself to <body>, painting above the sticky tabbar. -->
  <BottomSheet
    :opened="props.opened"
    :title="props.goal ? t('goals.editGoal') : t('goals.newGoal')"
    @close="emit('close')"
  >
    <div class="flex flex-col gap-4 p-4">
      <label class="flex flex-col gap-1 text-xs text-gray-500 dark:text-gray-400">
        {{ t("goals.name") }}
        <input
          v-model="form.name"
          type="text"
          autocomplete="off"
          :placeholder="t('goals.namePlaceholder')"
          :class="inputClass"
        />
      </label>

      <div class="flex min-w-0 flex-col gap-1">
        <span class="text-xs text-gray-500 dark:text-gray-400">{{ t("goals.type") }}</span>
        <SegmentedControl v-model="form.type" :options="TYPES" />
      </div>

      <label class="flex min-w-0 flex-col gap-1 text-xs text-gray-500 dark:text-gray-400">
        {{ t("goals.account") }}
        <select v-model="form.account_id" :class="selectClass">
          <option v-if="!form.account_id" value="" disabled>{{ t("goals.accountPick") }}</option>
          <option v-for="account in data.brokerAccounts" :key="account.id" :value="account.id">
            {{ account.name }}
          </option>
        </select>
        <p v-if="data.brokerAccounts.length === 0" class="text-xs text-amber-600 dark:text-amber-400">
          {{ t("goals.accountNone") }}
        </p>
      </label>

      <div class="flex min-w-0 flex-col gap-1">
        <span class="text-xs text-gray-500 dark:text-gray-400">{{ t("goals.currency") }}</span>
        <SegmentedControl
          :model-value="form.currency"
          :options="currencyOptions"
          @update:model-value="setGoalCurrency"
        />
        <p v-if="rateError" class="text-xs text-amber-600 dark:text-amber-400">
          {{ rateError }}
        </p>
      </div>

      <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label class="flex min-w-0 flex-col gap-1 text-xs text-gray-500 dark:text-gray-400">
          {{ t("goals.amount", { currency: form.currency }) }}
          <input
            v-model="form.amount"
            type="text"
            inputmode="decimal"
            autocomplete="off"
            :class="inputClass"
          />
        </label>
        <div class="flex min-w-0 flex-col gap-1">
          <span class="text-xs text-gray-500 dark:text-gray-400">{{ t("goals.targetDate") }}</span>
          <DatePicker
            :model-value="form.target_date || null"
            @update:model-value="(v) => (form.target_date = v ?? '')"
          />
        </div>
      </div>

      <label class="flex flex-col gap-1 text-xs text-gray-500 dark:text-gray-400">
        {{ t("goals.monthlyTopup", { currency: form.currency }) }}
        <input
          v-model="form.monthly_topup"
          type="text"
          inputmode="decimal"
          autocomplete="off"
          :placeholder="t('goals.monthlyTopupHint')"
          :class="inputClass"
        />
      </label>

      <label class="flex flex-col gap-1 text-xs text-gray-500 dark:text-gray-400">
        {{ t("goals.note") }}
        <input v-model="form.note" type="text" :class="inputClass" />
      </label>

      <p v-if="saveError" class="text-sm text-red-600 dark:text-red-400">
        {{ saveError }}
      </p>
      <div class="flex items-center gap-2">
        <div v-if="props.goal" class="shrink-0">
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