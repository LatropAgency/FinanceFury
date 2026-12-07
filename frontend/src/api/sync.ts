import axios from "axios";

import { api } from "./client";

export const getAuthState = async () => {
  const { data } = await api.get("/sync/auth/state");
  return data; // { auth_url, state_token }
};

export const getAuthStatus = async () => {
  const { data } = await api.get("/sync/auth/status");
  return data; // { connected, user_id, last_sync_at, expires_at }
};

export const runSync = async (strategy: "merge" | "overwrite" = "merge") => {
  const { data } = await axios.post(
    "/api/sync/sync/run",
    {},
    { params: { strategy } },
  );
  return data; // { success, exported_count, imported_count, errors, message }
};
