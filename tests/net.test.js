/**
 * @jest-environment node
 */
// @ts-check

import { describe, expect, it } from "@jest/globals";
import {
  parseWakatimeAllowedDomains,
  validateWakatimeApiDomain,
} from "../src/common/net.js";

describe("validateWakatimeApiDomain", () => {
  it.each([
    // Decimal, hex, shorthand and octal IPv4 forms all normalize to
    // loopback (127.0.0.1) under WHATWG URL parsing.
    "2130706433",
    "0x7f000001",
    "127.1",
    "0177.0.0.1",
    // Plain dotted-quad and bracketed IPv6 were already rejected.
    "127.0.0.1",
    "169.254.169.254",
    "[::1]",
  ])("rejects obfuscated/IP literal host '%s' as malformed", (host) => {
    const result = validateWakatimeApiDomain(host, [host, "wakatime.com"]);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("malformed");
    }
  });

  it("accepts a normal allowlisted hostname", () => {
    const result = validateWakatimeApiDomain("wakatime.com");

    expect(result).toEqual({ ok: true, domain: "wakatime.com" });
  });

  it("rejects allowlisted-looking hosts not in the allowlist", () => {
    const result = validateWakatimeApiDomain("evil.example", ["wakatime.com"]);

    expect(result).toEqual({ ok: false, reason: "not_allowed" });
  });
});

describe("parseWakatimeAllowedDomains", () => {
  it("falls back to wakatime.com when unset or empty", () => {
    expect(parseWakatimeAllowedDomains(undefined)).toEqual(["wakatime.com"]);
    expect(parseWakatimeAllowedDomains("")).toEqual(["wakatime.com"]);
    expect(parseWakatimeAllowedDomains("  , ")).toEqual(["wakatime.com"]);
  });

  it("trims and lowercases entries", () => {
    expect(
      parseWakatimeAllowedDomains("Waka.Example.com, other.example"),
    ).toEqual(["waka.example.com", "other.example"]);
  });
});
