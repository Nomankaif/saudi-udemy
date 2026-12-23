import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";

const source = readFileSync(new URL("../lib/admin-service.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});
const context = { exports: {}, AbortSignal };
vm.runInNewContext(outputText, context);
const { waitForAdminService } = context.exports;

test("warms a temporarily unavailable admin service with GET requests", async () => {
  const paths = [];
  const delays = [];
  const statuses = [503, 502, 200];
  const ready = await waitForAdminService(
    "https://backend.example/api",
    async (url, options) => {
      paths.push([url, options.cache]);
      return { ok: statuses[0] === 200, status: statuses.shift() };
    },
    async (ms) => { delays.push(ms); },
  );
  assert.equal(ready, true);
  assert.deepEqual(paths, Array(3).fill(["https://backend.example/api/health", "no-store"]));
  assert.deepEqual(delays, [1000, 1000]);
});

test("stops after a non-transient health response", async () => {
  let calls = 0;
  const ready = await waitForAdminService("https://backend.example/api", async () => {
    calls++;
    return { ok: false, status: 401 };
  });
  assert.equal(ready, false);
  assert.equal(calls, 1);
});
