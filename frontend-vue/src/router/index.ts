import { createRouter, createWebHistory } from "vue-router";

// GitHub Pages SPA shim (public/404.html): restore the originally requested path
// BEFORE createWebHistory captures window.location — module imports are evaluated
// before main.ts's body, so the shim must live here, not in main.ts.
// Must start with "/" — never an off-site URL.
const shimmed = new URLSearchParams(window.location.search).get("p");
if (shimmed && shimmed.startsWith("/")) {
  window.history.replaceState({}, "", decodeURIComponent(shimmed));
}

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  // New navigation starts at the top — position lists are long, so tapping a
  // row near the bottom would otherwise clamp the short asset page to its end.
  // Back/forward still restores the saved position.
  scrollBehavior(_to, _from, savedPosition) {
    return savedPosition ?? { left: 0, top: 0 };
  },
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