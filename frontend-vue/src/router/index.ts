import { createRouter, createWebHistory } from "vue-router";

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    { path: "/", name: "capital", component: () => import("@/pages/CapitalPage.vue") },
    { path: "/portfolio", name: "portfolio", component: () => import("@/pages/PortfolioPage.vue") },
    { path: "/asset/:isin", name: "asset", component: () => import("@/pages/AssetPage.vue") },
    { path: "/calendar", name: "calendar", component: () => import("@/pages/CalendarPage.vue") },
    { path: "/goals", name: "goals", component: () => import("@/pages/GoalsPage.vue") },
    { path: "/operations", name: "operations", component: () => import("@/pages/OperationsPage.vue") },
    { path: "/settings", name: "settings", component: () => import("@/pages/SettingsPage.vue") },
    {
      path: "/:pathMatch(.*)*",
      name: "not-found",
      component: () => import("@/pages/NotFoundPage.vue"),
    },
  ],
});

export default router;