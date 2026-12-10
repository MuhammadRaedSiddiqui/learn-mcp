// Client-provided metadata cannot add arbitrary callback destinations.
export function isAllowedRedirectUri(value: unknown): value is string {
  if (typeof value !== "string" || /[\s\\]/.test(value)) return false;
  try {
    const url = new URL(value);
    if (url.username || url.password || url.hash || value.includes("#")) return false;
    if (url.protocol === "https:") {
      // Match the original string as well as the parsed URL: no normalized
      // dot segments, encoded separators, extra ports, queries or subdomains.
      return value === "https://claude.ai/api/mcp/auth_callback" ||
        /^https:\/\/chatgpt\.com\/(?:connector\/oauth\/[A-Za-z0-9_-]+|connector_platform_oauth_redirect)$/.test(value);
    }
    return url.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) &&
      /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::[0-9]+)?(?:[/?]|$)/.test(value);
  } catch { return false; }
}
