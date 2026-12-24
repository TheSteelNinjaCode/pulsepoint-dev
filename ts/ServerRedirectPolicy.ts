export function normalizeServerRedirectTarget(
  target: string | null,
): string | null {
  if (!target) return null;

  try {
    const normalized = new URL(target, window.location.href);
    if (normalized.origin !== window.location.origin) {
      console.warn(
        "Ignoring cross-origin redirect target from server response:",
        target,
      );
      return null;
    }

    return normalized.pathname + normalized.search + normalized.hash;
  } catch (error) {
    console.warn(
      "Ignoring invalid redirect target from server response:",
      target,
      error,
    );
    return null;
  }
}

export function getRedirectUrlFromResponse(response: Response): string | null {
  const custom = response.headers.get("X-PP-Redirect");
  const normalizedCustom = normalizeServerRedirectTarget(custom);
  if (normalizedCustom) return normalizedCustom;

  const location = response.headers.get("Location");
  const status = response.status;

  if (location && status >= 300 && status < 400) {
    return normalizeServerRedirectTarget(location);
  }

  return null;
}
