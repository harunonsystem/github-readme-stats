/**
 * @jest-environment node
 */
// @ts-check

import { afterEach, describe, expect, it, jest } from "@jest/globals";

const ORIGINAL_ENV = { ...process.env };

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
});

/**
 * Import src/common/envs.js fresh with the given environment variables.
 * The module reads process.env once at evaluation time, so the module
 * registry must be reset for each scenario.
 *
 * @param {Record<string, string>} vars Environment variables to set.
 * @returns {Promise<typeof import("../src/common/envs.js")>} Fresh module.
 */
const importEnvs = async (vars) => {
  jest.resetModules();
  delete process.env.WHITELIST;
  delete process.env.GIST_WHITELIST;
  delete process.env.EXCLUDE_REPO;
  Object.assign(process.env, vars);
  return import("../src/common/envs.js");
};

describe("envs.js CSV parsing", () => {
  it("trims whitespace around commas in WHITELIST", async () => {
    const { whitelist } = await importEnvs({
      WHITELIST: "user1, user2 ,user3",
    });

    expect(whitelist).toEqual(["user1", "user2", "user3"]);
  });

  it("trims whitespace around commas in GIST_WHITELIST", async () => {
    const { gistWhitelist } = await importEnvs({
      GIST_WHITELIST: "id1, id2 ,id3",
    });

    expect(gistWhitelist).toEqual(["id1", "id2", "id3"]);
  });

  it("drops empty entries produced by trailing or repeated commas", async () => {
    const { whitelist, gistWhitelist } = await importEnvs({
      WHITELIST: "user1,,user2,",
      GIST_WHITELIST: ",id1,",
    });

    expect(whitelist).toEqual(["user1", "user2"]);
    expect(gistWhitelist).toEqual(["id1"]);
  });

  it("trims whitespace around commas in EXCLUDE_REPO", async () => {
    const { excludeRepositories } = await importEnvs({
      EXCLUDE_REPO: "repo1, repo2",
    });

    expect(excludeRepositories).toEqual(["repo1", "repo2"]);
  });

  it("keeps whitelist undefined when the env var is unset", async () => {
    const { whitelist, gistWhitelist } = await importEnvs({});

    expect(whitelist).toBeUndefined();
    expect(gistWhitelist).toBeUndefined();
  });
});
