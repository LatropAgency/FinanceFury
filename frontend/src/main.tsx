import React from "react";
import ReactDOM from "react-dom/client";
import { Provider } from "react-redux";

// Webfonts — weights used across src/ (400–700); JetBrains Mono at 400 backs --font-mono.
import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "@fontsource/inter/700.css";
import "@fontsource/jetbrains-mono/400.css";

import "./styles/tokens.css";
import { App } from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { store } from "./store";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Provider store={store}>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </Provider>
  </React.StrictMode>,
);
