import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseTargets, probeOnce, probeTarget, summary } from "./probe.mjs";

const fetchSeq = (...answers) => {
  let i = 0;
  return async () => {
    const a = answers[Math.min(i++, answers.length - 1)];
    if (typeof a === "string") { const e = new Error("x https://leak.test"); e.name = a; throw e; }
    return new Response("{\"secret\":\"body\"}", { status: a });
  };
};
const noSleep = async () => {};

test("targets.json parses: unique ids, https health URLs", () => {
  const t = parseTargets(JSON.parse(readFileSync(new URL("./targets.json", import.meta.url), "utf8")));
  assert.ok(t.length > 0);
  for (const x of t) assert.match(x.url, /^https:\/\/[a-z0-9.-]+\/api\/health$/);
});

test("parseTargets refuses duplicates, http and junk (negative controls)", () => {
  assert.throws(() => parseTargets([{ id: "a", url: "https://a.test/" }, { id: "a", url: "https://b.test/" }]), /duplicate/);
  assert.throws(() => parseTargets([{ id: "a", url: "http://a.test/" }]), /https/);
  assert.throws(() => parseTargets([]), /non-empty/);
  assert.throws(() => parseTargets([{ id: 1 }]), /need/);
});

test("probeOnce: 200 ok, 503 miss, timeout miss; detail never carries a body or URL", async () => {
  assert.deepEqual(await probeOnce("https://a.test", fetchSeq(200)), { ok: true, detail: "HTTP 200" });
  assert.deepEqual(await probeOnce("https://a.test", fetchSeq(503)), { ok: false, detail: "HTTP 503" });
  assert.deepEqual(await probeOnce("https://a.test", fetchSeq("TimeoutError")), { ok: false, detail: "TimeoutError" });
});

test("a blip that recovers within the attempts passes", async () => {
  const r = await probeTarget({ id: "a", url: "https://a.test" }, { fetcher: fetchSeq(503, 200), sleep: noSleep });
  assert.deepEqual(r, { id: "a", ok: true, detail: "HTTP 200", tries: 2 });
});

test("three misses in a row fail the target with the last answer", async () => {
  const r = await probeTarget({ id: "a", url: "https://a.test" }, { fetcher: fetchSeq(503, "TimeoutError", 404), sleep: noSleep });
  assert.deepEqual(r, { id: "a", ok: false, detail: "HTTP 404", tries: 3 });
});

test("summary heads with the down count", () => {
  assert.match(summary([{ id: "a", ok: false, detail: "HTTP 503", tries: 3 }, { id: "b", ok: true, detail: "HTTP 200", tries: 1 }]), /1 of 2 down/);
  assert.match(summary([{ id: "b", ok: true, detail: "HTTP 200", tries: 1 }]), /all 1 up/);
});

test("end to end: `node probe.mjs` exits 1 when a target is down (the entry point really runs)", () => {
  const dir = mkdtempSync(join(tmpdir(), "uptime-"));
  const file = join(dir, "targets.json");
  writeFileSync(file, JSON.stringify([{ id: "nowhere", url: "https://nowhere.invalid/api/health" }]));
  const r = spawnSync(process.execPath, [new URL("./probe.mjs", import.meta.url).pathname], {
    env: { ...process.env, UPTIME_TARGETS_FILE: file, UPTIME_RETRY_MS: "0", GITHUB_STEP_SUMMARY: "" },
    encoding: "utf8",
    timeout: 60_000,
  });
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stdout, /1 of 1 down/);
  assert.doesNotMatch(r.stdout, /nowhere\.invalid/, "the summary names the id, never the URL");
});
