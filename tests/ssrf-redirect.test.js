/**
 * @jest-environment node
 */
// @ts-check

/**
 * Regression test for SEC-002 using the real axios `fetch` adapter — no
 * axios-mock-adapter involved. Mocked transport cannot prove redirect
 * behavior because the mock never performs real redirect handling; this
 * test exercises actual undici/fetch semantics against local HTTP servers.
 */

import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import axios from "axios";
import http from "node:http";
import { once } from "node:events";

/** @type {http.Server} */
let redirector;
/** @type {http.Server} */
let target;
let redirectorHits = 0;
let targetHits = 0;
let redirectorPort = 0;

beforeAll(async () => {
  target = http.createServer((req, res) => {
    targetHits += 1;
    res.end("SSRF target reached");
  });
  target.listen(0, "127.0.0.1");
  await once(target, "listening");
  const targetPort = /** @type {import("node:net").AddressInfo} */ (
    target.address()
  ).port;

  redirector = http.createServer((req, res) => {
    redirectorHits += 1;
    res.writeHead(302, {
      Location: `http://127.0.0.1:${targetPort}/stolen`,
    });
    res.end();
  });
  redirector.listen(0, "127.0.0.1");
  await once(redirector, "listening");
  redirectorPort = /** @type {import("node:net").AddressInfo} */ (
    redirector.address()
  ).port;
});

afterAll(async () => {
  redirector.close();
  target.close();
  await Promise.all([once(redirector, "close"), once(target, "close")]);
});

describe("axios fetch adapter redirect handling (SEC-002)", () => {
  it("never follows the redirect to the upstream target", async () => {
    // Mirror the exact request configuration used by fetchWakatimeStats.
    await expect(
      axios.get(`http://127.0.0.1:${redirectorPort}/api`, {
        adapter: "fetch",
        maxRedirects: 0,
        fetchOptions: { redirect: "manual" },
      }),
    ).rejects.toThrow();

    expect(redirectorHits).toBe(1);
    // The redirect target must never be requested.
    expect(targetHits).toBe(0);
  });

  it("receives the 3xx response instead of following it", async () => {
    const res = await axios
      .get(`http://127.0.0.1:${redirectorPort}/api`, {
        adapter: "fetch",
        maxRedirects: 0,
        fetchOptions: { redirect: "manual" },
        validateStatus: () => true,
      })
      .catch((err) => err.response);

    expect(res.status).toBe(302);
    expect(targetHits).toBe(0);
  });
});
