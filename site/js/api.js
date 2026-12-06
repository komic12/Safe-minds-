const localHostname = ["localhost", "127.0.0.1"].includes(window.location.hostname);
const apiOrigin = localHostname && !["3000", "3001"].includes(window.location.port)
  ? `${window.location.protocol}//${window.location.hostname}:3000`
  : window.location.origin;

export const apiBaseUrl = `${apiOrigin}/api`;
export const socketOrigin = apiOrigin;

let csrfTokenPromise;
let csrfToken;

export class ApiError extends Error {
  constructor(status, code, message) {
    super(message || "The request could not be completed.");
    this.name = "ApiError";
    this.status = status;
    this.code = code || "request_failed";
  }
}

async function fetchCsrfToken() {
  const response = await fetch(`${apiBaseUrl}/auth/csrf`, {
    credentials: "include",
    headers: { Accept: "application/json" }
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || typeof result.csrfToken !== "string") {
    throw new ApiError(
      response.status,
      result.error?.code,
      result.error?.message || "Could not initialize a secure session."
    );
  }
  csrfToken = result.csrfToken;
  return csrfToken;
}

async function getCsrfToken() {
  if (!csrfToken) {
    csrfTokenPromise ||= fetchCsrfToken().finally(() => {
      csrfTokenPromise = undefined;
    });
    await csrfTokenPromise;
  }
  return csrfToken;
}

export async function apiRequest(
  path,
  { method = "GET", body, headers = {}, signal } = {},
  retryAfterRefresh = true
) {
  const requestHeaders = new Headers(headers);
  requestHeaders.set("Accept", "application/json");
  if (body !== undefined) requestHeaders.set("Content-Type", "application/json");

  if (!["GET", "HEAD", "OPTIONS"].includes(method.toUpperCase())) {
    requestHeaders.set("X-CSRF-Token", await getCsrfToken());
  }

  const response = await fetch(`${apiBaseUrl}${path}`, {
    method,
    credentials: "include",
    headers: requestHeaders,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal
  });
  if (
    response.status === 401 &&
    retryAfterRefresh &&
    !path.startsWith("/auth/")
  ) {
    await apiRequest("/auth/refresh", { method: "POST" }, false);
    return apiRequest(path, { method, body, headers, signal }, false);
  }
  if (response.status === 204) return null;

  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new ApiError(
      response.status,
      result.error?.code,
      result.error?.message || "The request could not be completed."
    );
  }
  return result;
}

export async function getCurrentUser() {
  try {
    return (await apiRequest("/auth/me")).user;
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 401) throw error;
  }

  await apiRequest("/auth/refresh", { method: "POST" });
  return (await apiRequest("/auth/me")).user;
}

export async function signOut() {
  await apiRequest("/auth/logout", { method: "POST" });
  csrfToken = undefined;
  csrfTokenPromise = undefined;
}

export function getSafeErrorMessage(error) {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error && error.name === "Error") return error.message;
  return "A network error occurred. Check your connection and try again.";
}
