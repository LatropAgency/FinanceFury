import { createApp } from "vue";
import { createPinia } from "pinia";
import App from "./App.vue";
import router from "./router";
import { i18n } from "./i18n";
import "./style.css";

// GitHub Pages SPA shim (public/404.html): restore the originally requested path
// before the router initializes. Must start with "/" — never an off-site URL.
const shimmed = new URLSearchParams(window.location.search).get("p");
if (shimmed && shimmed.startsWith("/")) {
  window.history.replaceState({}, "", decodeURIComponent(shimmed));
}

createApp(App).use(createPinia()).use(router).use(i18n).mount("#app");