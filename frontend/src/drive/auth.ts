/**
 * Google OAuth — Auth Code Flow with PKCE (browser SPA, public client).
 *
 * Notes:
 * - Google's token endpoint demands `client_secret` even for Desktop-app clients
 *   with PKCE (observed 2026-12; docs say "optional"). For installed apps the
 *   secret is not a credential by design — protection comes from PKCE + the
 *   redirect URI — so we send it from VITE_GOOGLE_CLIENT_SECRET (.env.local).
 * - GIS token model rejected: it holds nothing across browser restarts. We use the
 *   full authorization-code flow with access_type=offline to get a refresh token.
 * - Google ROTATES refresh tokens: every refresh response may carry a new one —
 *   we persist it immediately or the next refresh dies.
 * - invalid_grant (revocation / password change) → clear session, app shows re-auth prompt.
 * - Consent screen must be published to Production; tokens minted while in Testing
 *   expire after 7 days even after publishing → re-consent once after publishing.
 */

const CLIENT_ID_KEY = "capital.google.clientId";
const REFRESH_TOKEN_KEY = "capital.google.refreshToken";
const ACCESS_TOKEN_KEY = "capital.google.accessToken";
const ACCESS_EXPIRY_KEY = "capital.google.accessTokenExpiry";
const PENDING_PKCE_KEY = "capital.google.pkce";
const PENDING_STATE_KEY = "capital.google.state";

export const DRIVE_SCOPES = ["https://www.googleapis.com/auth/drive.appfolder"];

export function getClientId(): string {
  return import.meta.env.VITE_GOOGLE_CLIENT_ID || localStorage.getItem(CLIENT_ID_KEY) || "";
}

export function setClientId(clientId: string): void {
  localStorage.setItem(CLIENT_ID_KEY, clientId.trim());
}

/** Desktop-app secret; Google's token endpoint requires it even with PKCE. */
function getClientSecret(): string {
  return import.meta.env.VITE_GOOGLE_CLIENT_SECRET || "";
}

/** Single token-endpoint POST that attaches the client secret when configured. */
async function postToken(params: URLSearchParams): Promise<Response> {
  const secret = getClientSecret();
  if (secret) params.set("client_secret", secret);
  return fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params,
  });
}

export function isSignedIn(): boolean {
  return localStorage.getItem(REFRESH_TOKEN_KEY) !== null;
}

export function clearSession(): void {
  localStorage.removeItem(REFRESH_TOKEN_KEY);
  localStorage.removeItem(ACCESS_TOKEN_KEY);
  localStorage.removeItem(ACCESS_EXPIRY_KEY);
}

function randomString(len: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function sha256Base64Url(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

/** Redirects the browser to Google's consent screen. Returns after redirect (never resolves). */
export async function startSignIn(): Promise<void> {
  const clientId = getClientId();
  if (!clientId) throw new Error("Google client ID not configured (Settings → Drive)");
  if (!crypto?.subtle) {
    // PKCE's code challenge needs crypto.subtle, which browsers only expose
    // in secure contexts — an http:// LAN-IP origin makes the button dead.
    throw new Error("Secure context required: open the app via HTTPS or localhost");
  }
  const verifier = randomString(48);
  const challenge = await sha256Base64Url(verifier);
  sessionStorage.setItem(PENDING_PKCE_KEY, verifier);
  const state = randomString(16);
  sessionStorage.setItem(PENDING_STATE_KEY, state);

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: window.location.origin + import.meta.env.BASE_URL,
    response_type: "code",
    scope: DRIVE_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    code_challenge: challenge,
    code_challenge_method: "S256",
    state,
  });
  window.location.assign(
    `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
  );
}

/** Call once on app boot: if the URL carries ?code=, complete the exchange. */
export async function handleRedirectIfNeeded(): Promise<"signed-in" | "none" | "error"> {
  const url = new URL(window.location.href);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const error = url.searchParams.get("error");
  if (!code && !error) return "none";

  // CSRF check: state must match what we sent on redirect.
  const expectedState = sessionStorage.getItem(PENDING_STATE_KEY);
  sessionStorage.removeItem(PENDING_STATE_KEY);
  if (state && expectedState && state !== expectedState) return "error";

  // Clean the URL without a reload.
  url.searchParams.delete("code");
  url.searchParams.delete("state");
  url.searchParams.delete("error");
  window.history.replaceState({}, "", url.toString());

  if (error) return "error";
  if (!code) return "error";
  const verifier = sessionStorage.getItem(PENDING_PKCE_KEY);
  sessionStorage.removeItem(PENDING_PKCE_KEY);
  if (!verifier) return "error";

  const res = await postToken(
    new URLSearchParams({
      client_id: getClientId(),
      code,
      code_verifier: verifier,
      grant_type: "authorization_code",
      redirect_uri: window.location.origin + import.meta.env.BASE_URL,
    }),
  );
  if (!res.ok) return "error";
  const tokens = await res.json();
  if (tokens.refresh_token) localStorage.setItem(REFRESH_TOKEN_KEY, tokens.refresh_token);
  await persistAccessToken(tokens);
  return isSignedIn() ? "signed-in" : "error";
}

async function persistAccessToken(tokens: {
  access_token?: string;
  expires_in?: number;
}): Promise<void> {
  if (tokens.access_token) {
    localStorage.setItem(ACCESS_TOKEN_KEY, tokens.access_token);
    localStorage.setItem(
      ACCESS_EXPIRY_KEY,
      String(Date.now() + (tokens.expires_in ?? 3600) * 1000 - 60_000),
    );
  }
}

export class ReauthRequiredError extends Error {
  constructor() {
    super("Google session expired or revoked — sign in again");
    this.name = "ReauthRequiredError";
  }
}

/** Returns a valid access token, refreshing (and persisting rotated tokens) as needed. */
export async function getAccessToken(): Promise<string> {
  const access = localStorage.getItem(ACCESS_TOKEN_KEY);
  const expiry = Number(localStorage.getItem(ACCESS_EXPIRY_KEY) ?? 0);
  if (access && Date.now() < expiry) return access;

  const refresh = localStorage.getItem(REFRESH_TOKEN_KEY);
  if (!refresh) throw new ReauthRequiredError();

  const res = await postToken(
    new URLSearchParams({
      client_id: getClientId(),
      refresh_token: refresh,
      grant_type: "refresh_token",
    }),
  );
  if (!res.ok) {
    const body = await res.text();
    if (body.includes("invalid_grant")) {
      clearSession();
      throw new ReauthRequiredError();
    }
    throw new Error(`Token refresh failed: ${res.status}`);
  }
  const tokens = await res.json();
  // Persist rotated refresh token if Google sent one.
  if (tokens.refresh_token) localStorage.setItem(REFRESH_TOKEN_KEY, tokens.refresh_token);
  await persistAccessToken(tokens);
  if (!tokens.access_token) throw new Error("Token refresh returned no access token");
  return tokens.access_token;
}