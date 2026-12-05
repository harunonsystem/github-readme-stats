// @ts-check

import axios from "axios";
import { CustomError, MissingParamError } from "../common/error.js";
import {
  parseWakatimeAllowedDomains,
  validateWakatimeApiDomain,
} from "../common/net.js";

/**
 * Resolve and validate the upstream WakaTime host. SEC-002: defense in depth
 * so neither the Workers entrypoint nor the Vercel/Node path can be turned
 * into an SSRF oracle through a crafted `api_domain`.
 *
 * @param {string} [api_domain] Requested api_domain override.
 * @returns {string} The validated hostname.
 */
const resolveApiDomain = (api_domain) => {
  if (!api_domain || !String(api_domain).trim()) {
    return "wakatime.com";
  }
  const allowed = parseWakatimeAllowedDomains(
    process.env.WAKATIME_ALLOWED_DOMAINS,
  );
  const result = validateWakatimeApiDomain(api_domain, allowed);
  if (!result.ok) {
    throw new CustomError(
      "The requested api_domain is not allowed",
      "WAKATIME_API_DOMAIN_REJECTED",
    );
  }
  return result.domain;
};

/**
 * WakaTime data fetcher.
 *
 * @param {{username: string, api_domain: string }} props Fetcher props.
 * @returns {Promise<import("./types").WakaTimeData>} WakaTime data response.
 */
const fetchWakatimeStats = async ({ username, api_domain }) => {
  if (!username) {
    throw new MissingParamError(["username"]);
  }

  const domain = resolveApiDomain(api_domain);

  try {
    const { data } = await axios.get(
      `https://${domain}/api/v1/users/${username}/stats?is_including_today=true`,
      {
        // SEC-002: never follow upstream redirects — a redirect target is
        // not subject to the host allowlist and would re-open SSRF.
        maxRedirects: 0,
        // The Workers `fetch` adapter forwards `fetchOptions` into the
        // underlying Request init; `manual`/`error` both stop redirect
        // following and the 3xx response then fails axios validateStatus.
        fetchOptions: { redirect: "manual" },
      },
    );

    return data.data;
  } catch (err) {
    if (err.response.status < 200 || err.response.status > 299) {
      throw new CustomError(
        `Could not resolve to a User with the login of '${username}'`,
        "WAKATIME_USER_NOT_FOUND",
      );
    }
    throw err;
  }
};

export { fetchWakatimeStats };
export default fetchWakatimeStats;
