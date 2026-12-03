#!/usr/bin/env node
// Uptime probe. GETs every target's health URL from a GitHub-hosted runner.
// A target that fails ATTEMPTS times in a row (RETRY_MS apart) fails the run,
// and GitHub's own failed-run email is the alert — no other service involved.
//
// A miss is a non-2xx answer, a timeout or a network error. Response bodies are
// never read into the output.
import { readFile, appendFile } from "node:fs/promises";

export const ATTEMPTS = 3;
export const RETRY_MS = 20_000;
const TIMEOUT_MS = 10_000;

/**
 * @typedef {{ id: string, url: string }} Target
 * @typedef {{ id: string, ok: boolean, detail: string, tries: number }} Result
 */

/** @param {unknown} raw @returns {Target[]} */
export function parseTargets(raw) {
  if (!Array.isArray(raw) || raw.length === 0) throw new Error("targets.json: expected a non-empty array");
  const seen = new Set();
  return raw.map((t, i) => {
    if (!t || typeof t.id !== "string" || typeof t.url !== "string") throw new Error(`targets.json[${i}]: need {id, url}`);
    if (!/^https:\/\/[a-z0-9.-]+\/\S*$/.test(t.url)) throw new Error(`targets.json[${i}]: url must be https`);
    if (seen.has(t.id)) throw new Error(`targets.json: duplicate id ${t.id}`);
    seen.add(t.id);
    return { id: t.id, url: t.url };
  });
}

/** @returns {Promise<{ ok: boolean, detail: string }>} */
export async function probeOnce(url, fetcher = fetch, timeoutMs = TIMEOUT_MS) {
  try {
    const res = await fetcher(url, {
      headers: { "user-agent": "uptime-probe/1 (+https://github.com/dekimuhq/uptime)" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    await res.body?.cancel().catch(() => {});
    return { ok: res.ok, detail: `HTTP ${res.status}` };
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.name : "error" };
  }
}

/** @param {Target} t @returns {Promise<Result>} */
export async function probeTarget(t, { fetcher = fetch, attempts = ATTEMPTS, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), retryMs = RETRY_MS } = {}) {
  let last = { ok: false, detail: "not run" };
  for (let i = 1; i <= attempts; i++) {
    last = await probeOnce(t.url, fetcher);
    if (last.ok) return { id: t.id, ok: true, detail: last.detail, tries: i };
    if (i < attempts) await sleep(retryMs);
  }
  return { id: t.id, ok: false, detail: last.detail, tries: attempts };
}

/** @param {Result[]} results @returns {string} */
export function summary(results) {
  const down = results.filter((r) => !r.ok);
  const head = down.length ? `## ❌ ${down.length} of ${results.length} down` : `## ✅ all ${results.length} up`;
  const rows = results.map((r) => `| ${r.ok ? "✅" : "❌"} | ${r.id} | ${r.detail} | ${r.tries} |`);
  return [head, "", "| | target | last answer | tries |", "|---|---|---|---|", ...rows, ""].join("\n");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const targets = parseTargets(JSON.parse(await readFile(new URL("./targets.json", import.meta.url), "utf8")));
  const results = await Promise.all(targets.map((t) => probeTarget(t)));
  const text = summary(results);
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, text);
  process.exit(results.every((r) => r.ok) ? 0 : 1);
}
