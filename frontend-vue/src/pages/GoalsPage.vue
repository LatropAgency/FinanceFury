<script setup lang="ts">
/** Tab — Savings goals: goal cards, scenario toggle, 3-scenario projection
 * chart with a dashed target line. Goals ride Drive snapshots from v2 on.
 * The selected goal's type (capital vs. dividend income) is the chart metric;
 * goal amounts are stored in the goal's own currency and converted to the
 * display currency for every read-out. */
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { Fab, Navbar } from "konsta/vue";
import VChart from "vue-echarts";
import "@/charts/echarts";
import {
  GOAL_SCENARIOS,
  convertGoalAmount,
  goalBaselines,
  goalOnTrack,
  projectGoal,
  type GoalScenario,
} from "@core/domain/goals";
import type { GoalRecord } from "@core/db/records";
import { useDataStore } from "@/stores/data";
import { useUiStore } from "@/stores/ui";
import { currencySymbol, formatCompactNumber, formatMoney } from "@/format/money";
import { formatDate, todayIso } from "@/utils/dates";
import GoalSheet from "@/components/GoalSheet.vue";
import SegmentedControl from "@/components/SegmentedControl.vue";

const { t } = useI18n();
const data = useDataStore();
const ui = useUiStore();

/** Today, once — cards compare deadlines against it. */
const today = todayIso();

const sheetOpen = ref(false);
/** Edit target for the sheet; null = create new. */
const editing = ref<boolean>(false);
const selectedId = ref<string | null>(null);

/** Nearest deadline first; ties broken by creation order (stable list). */
const sortedGoals = computed(() =>
  [...data.goals].sort(
    (a, b) => a.target_date.localeCompare(b.target_date) || a.created_at.localeCompare(b.created_at),
  ),
);

const selectedGoal = computed(
  () => sortedGoals.value.find((g) => g.id === selectedId.value) ?? null,
);

// Keep a valid selection: default to the nearest goal, follow deletions/edits.
watch(
  sortedGoals,
  (goals) => {
    if (goals.length === 0) {
      selectedId.value = null;
      return;
    }
    if (!goals.some((g) => g.id === selectedId.value)) {
      selectedId.value = goals[0]!.id;
    }
  },
  { immediate: true },
);

const scenario = ref<GoalScenario>("topup");

const scenarioOptions = computed<Array<{ value: GoalScenario; label: string }>>(() =>
  GOAL_SCENARIOS.map((value) => ({ value, label: t(`goals.scenario.${value}`) })),
);

// --- projection (today's capital + dividend forecast as baselines) -----------
/** Goal amount in the display currency (goal currency → display, at `asOf`). */
function goalAmountInDisplay(goal: GoalRecord): string {
  return convertGoalAmount(goal.amount, goal.currency, data.fxRates, ui.displayCurrency, ui.asOf);
}

/** Account name for the goal's scope; null when unset or deleted. */
function accountName(goal: GoalRecord): string | null {
  if (!goal.account_id) return null;
  return data.accounts.find((a) => a.id === goal.account_id)?.name ?? null;
}

const projection = computed(() => {
  const goal = selectedGoal.value;
  if (!goal) return null;
  // Capital + dividend forecast scoped to the goal's broker account (legacy
  // goals without one fall back to total capital inside goalBaselines).
  const baselines = goalBaselines(data.readData, goal.account_id, ui.asOf, ui.displayCurrency);
  return projectGoal({
    capital: baselines.capital,
    annualDividend: baselines.annualDividend,
    monthlyTopup: convertGoalAmount(
      goal.monthly_topup,
      goal.currency,
      data.fxRates,
      ui.displayCurrency,
      ui.asOf,
    ),
    targetDate: goal.target_date,
    asOf: ui.asOf,
  });
});

const onTrack = computed(() => {
  const goal = selectedGoal.value;
  if (!goal || !projection.value) return null;
  return goalOnTrack(projection.value, scenario.value, goal.type, goalAmountInDisplay(goal));
});

function openCreate(): void {
  editing.value = false;
  sheetOpen.value = true;
}

function openEdit(goalId: string): void {
  selectedId.value = goalId;
  editing.value = true;
  sheetOpen.value = true;
}

// --- projection chart --------------------------------------------------------
// iOS palette: topup green, flat gray, reinvest blue; target amber dashed.
const SCENARIO_COLORS: Record<GoalScenario, string> = {
  topup: "#30d158",
  flat: "#8e8e93",
  reinvest: "#0a84ff",
};

const chartOption = computed(() => {
  const goal = selectedGoal.value;
  const proj = projection.value;
  const axisColor = ui.dark ? "#8b95a5" : "#6b7280";
  const gridColor = ui.dark ? "#232c3a" : "#e5e7eb";
  if (!goal || !proj) return {};
  const isIncome = goal.type === "dividends";
  const scenarioSeries: Array<{
    name: string;
    type: string;
    showSymbol: boolean;
    data: number[];
    lineStyle: { width: number; color: string; type?: string };
  }> = GOAL_SCENARIOS.map((s) => ({
    name: t(`goals.scenario.${s}`),
    type: "line",
    showSymbol: false,
    data: proj.points.map((p) => Number(isIncome ? p.income[s] : p.capital[s])),
    lineStyle: { width: 2.5, color: SCENARIO_COLORS[s] },
  }));
  // Target as a flat dashed series (avoids MarkLine component registration).
  scenarioSeries.push({
    name: t("goals.targetLine"),
    type: "line",
    showSymbol: false,
    data: proj.points.map(() => Number(goalAmountInDisplay(goal))),
    lineStyle: { width: 1.5, color: "#ff9f0a", type: "dashed" },
  });
  return {
    grid: { left: 4, right: 12, top: 28, bottom: 4, containLabel: true },
    legend: {
      top: 0,
      textStyle: { fontSize: 10, color: axisColor },
      itemWidth: 14,
      itemHeight: 8,
    },
    tooltip: {
      trigger: "axis",
      valueFormatter: (v: number) => formatMoney(String(v), ui.displayCurrency, ui.localeTag),
    },
    xAxis: {
      type: "category",
      data: proj.points.map((p) => p.month),
      boundaryGap: false,
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: {
        fontSize: 10,
        color: axisColor,
        hideOverlap: true,
        showMinLabel: true,
        showMaxLabel: true,
        formatter: (v: string) =>
          v.length === 7 ? `${v.slice(2, 4)}.${v.slice(5, 7)}` : v,
      },
    },
    yAxis: {
      type: "value",
      axisLabel: {
        fontSize: 10,
        color: axisColor,
        formatter: (v: number) =>
          formatCompactNumber(v, ui.localeTag),
      },
      splitLine: { lineStyle: { color: gridColor } },
    },
    series: scenarioSeries,
  };
});
</script>

<template>
  <div class="min-h-screen pb-24">
    <Navbar :title="t('tabs.goals')" />

    <main class="flex flex-col gap-4 px-4 pt-3">

      <!-- Goal cards: tap to select, long-press-free edit via a pencil chip. -->
      <section v-if="sortedGoals.length > 0" class="goals-list flex flex-col gap-2">
        <button
          v-for="goal in sortedGoals"
          :key="goal.id"
          type="button"
          class="card flex items-center gap-3 text-left"
          :class="{ 'card-selected': goal.id === selectedId }"
          @click="selectedId = goal.id"
        >
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-2">
              <span class="truncate text-sm font-semibold">{{ goal.name }}</span>
              <span class="chip shrink-0">
                {{ goal.type === "capital" ? t("goals.typeCapital") : t("goals.typeDividends") }}
              </span>
              <span
                v-if="goal.target_date < today"
                class="chip shrink-0 text-amber-600 dark:text-amber-400"
              >
                {{ t("goals.overdue") }}
              </span>
            </div>
            <p class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
              {{ formatMoney(goalAmountInDisplay(goal), ui.displayCurrency, ui.localeTag) }}
              ·
              <span :class="goal.target_date < today ? 'text-amber-600 dark:text-amber-400' : ''">
                {{ formatDate(goal.target_date, ui.localeTag) }}
              </span>
              <template v-if="accountName(goal)"> · {{ accountName(goal) }}</template>
            </p>
          </div>
          <span
            class="h-2.5 w-2.5 shrink-0 rounded-full"
            :style="{ background: goal.id === selectedId ? '#0a84ff' : 'transparent' }"
            aria-hidden="true"
          />
        </button>
      </section>

      <p v-else class="px-1 py-8 text-center text-sm text-gray-500 dark:text-gray-400">
        {{ t("goals.empty") }}
      </p>

      <!-- Projection for the selected goal. -->
      <template v-if="selectedGoal && projection">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <SegmentedControl v-model="scenario" :options="scenarioOptions" />
          <span
            v-if="onTrack !== null"
            class="chip"
            :class="onTrack ? 'text-green-600 dark:text-green-400' : 'text-amber-600 dark:text-amber-400'"
          >
            {{ onTrack ? t("goals.onTrack") : t("goals.offTrack") }}
          </span>
        </div>

        <section class="card">
          <!-- Fixed-height wrapper: vue-echarts injects height:100% that beats
               layered Tailwind utilities (see style.css). -->
          <!-- monthsToTarget = 0 (due/past): the projection collapses to a single
               point — a chart of one flat dot reads as broken, so show a note. -->
          <div v-if="projection.monthsToTarget > 0" class="h-56 w-full">
            <VChart :option="chartOption" autoresize />
          </div>
          <p
            class="text-xs text-gray-500 dark:text-gray-400"
            :class="{ 'mt-2': projection.monthsToTarget > 0 }"
          >
            {{
              projection.monthsToTarget > 0
                ? t(selectedGoal.type === "dividends" ? "goals.projectionNoteIncome" : "goals.projectionNote", {
                    months: projection.monthsToTarget,
                    currency: currencySymbol(ui.displayCurrency, ui.localeTag),
                  })
                : t("goals.projectionReached")
            }}
          </p>
        </section>

        <section class="card flex flex-col gap-1">
          <button type="button" class="text-left text-sm text-blue-600 dark:text-blue-400" @click="openEdit(selectedGoal.id)">
            {{ t("goals.editGoal") }}
          </button>
          <p v-if="selectedGoal.note" class="text-xs text-gray-500 dark:text-gray-400">
            {{ selectedGoal.note }}
          </p>
        </section>
      </template>
    </main>

    <Fab
      class="fixed right-4 z-30 bottom-[calc(5rem+env(safe-area-inset-bottom))]"
      :aria-label="t('goals.addGoal')"
      @click="openCreate"
    >
      <span class="text-lg leading-none">+</span>
    </Fab>

    <GoalSheet
      :opened="sheetOpen"
      :goal="editing && selectedGoal ? selectedGoal : null"
      @close="sheetOpen = false"
    />
  </div>
</template>

<style scoped>
.card {
  border-radius: 1rem;
  padding: 0.75rem;
  background: #fff;
  border: 1px solid transparent;
}
:global(.dark) .card {
  background: #1c2431;
}
.card-selected {
  border-color: #0a84ff;
}
.chip {
  border-radius: 9999px;
  padding: 0.125rem 0.5rem;
  font-size: 0.6875rem;
  background: rgba(142, 142, 147, 0.15);
  color: #6b7280;
}
:global(.dark) .chip {
  color: #8b95a5;
}
</style>