// @ts-check

/**
 * Parse a comma-separated list env var into trimmed non-empty entries.
 * Whitespace around commas is insignificant: "id1, id2" parses to the same
 * entries as "id1,id2" everywhere (Workers entrypoint and Node/Vercel path).
 *
 * @param {string} raw Raw env value.
 * @returns {string[]} Parsed entries.
 */
const parseCsvList = (raw) => {
  return raw
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
};

const whitelist = process.env.WHITELIST
  ? parseCsvList(process.env.WHITELIST)
  : undefined;

const gistWhitelist = process.env.GIST_WHITELIST
  ? parseCsvList(process.env.GIST_WHITELIST)
  : undefined;

const excludeRepositories = process.env.EXCLUDE_REPO
  ? parseCsvList(process.env.EXCLUDE_REPO)
  : [];

export { whitelist, gistWhitelist, excludeRepositories };
