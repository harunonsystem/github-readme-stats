// @ts-check

/**
 * SSRF protection helpers for outbound upstream hosts.
 */

const IPV4_LITERAL = /^\d{1,3}(\.\d{1,3}){3}$/;
const HOSTNAME_CHARS = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/;

/**
 * Validate a user-supplied WakaTime `api_domain` against an allowlist.
 *
 * Rejects anything that is not a bare hostname: schemes, userinfo, ports,
 * paths, whitespace, IP literals (IPv4 dotted-quad or bracketed IPv6), and
 * any hostname not present in the allowlist.
 *
 * @param {string} apiDomain The raw api_domain value.
 * @param {string[]} [allowedDomains] Allowlisted hostnames (lowercase).
 *   Defaults to `["wakatime.com"]`.
 * @returns {{ ok: true, domain: string } | { ok: false, reason: "malformed" | "not_allowed" }}
 *   Validation result; `domain` is the normalized lowercase hostname.
 */
const validateWakatimeApiDomain = (
  apiDomain,
  allowedDomains = ["wakatime.com"],
) => {
  const normalized = String(apiDomain).trim().toLowerCase();

  if (
    normalized.length === 0 ||
    normalized.length > 253 ||
    normalized.includes("://") ||
    normalized.includes("/") ||
    normalized.includes("@") ||
    normalized.includes(":") ||
    /\s/.test(normalized) ||
    normalized.startsWith("[") ||
    IPV4_LITERAL.test(normalized) ||
    !HOSTNAME_CHARS.test(normalized) ||
    normalized.includes("..")
  ) {
    return { ok: false, reason: "malformed" };
  }

  // SEC-002: reject non-standard numeric/obfuscated IPv4 notations. The
  // WHATWG URL parser normalizes decimal ("2130706433"), hex ("0x7f000001"),
  // shorthand ("127.1") and octal ("0177.0.0.1") IPv4 forms into the dotted
  // quad they really are — check the normalized hostname, not just the raw
  // input. Anything the URL parser rewrites or cannot parse is not a bare
  // hostname either.
  let parsedHostname;
  try {
    parsedHostname = new URL(`https://${normalized}`).hostname;
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (
    parsedHostname !== normalized ||
    IPV4_LITERAL.test(parsedHostname) ||
    parsedHostname.includes(":")
  ) {
    return { ok: false, reason: "malformed" };
  }

  if (!allowedDomains.includes(normalized)) {
    return { ok: false, reason: "not_allowed" };
  }

  return { ok: true, domain: normalized };
};

/**
 * Parse a comma-separated allowlist env var, falling back to the default
 * `["wakatime.com"]` when unset or empty.
 *
 * @param {string|undefined} raw Raw env value.
 * @returns {string[]} Normalized allowlist.
 */
const parseWakatimeAllowedDomains = (raw) => {
  const entries = (raw || "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
  return entries.length > 0 ? entries : ["wakatime.com"];
};

export { validateWakatimeApiDomain, parseWakatimeAllowedDomains };
