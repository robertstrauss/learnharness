import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { get } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { test, type TestContext } from "node:test";

async function fixture(t: TestContext, mode = "idle") {
 const dir = mkdtempSync(join(tmpdir(), "lh-shutdown-test-"));
 const saved = join(dir, "saved.txt");
 const child = spawn(process.execPath, ["--import", "tsx", "tests/fixtures/shutdown/server.mjs", mode, saved], { stdio: ["ignore", "pipe", "pipe"] });
 const exited = once(child, "exit");
 let output = "";
 child.stdout.on("data", data => { output += data; });
 child.stderr.on("data", data => { output += data; });
 t.after(async () => {
  if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  await exited;
  rmSync(dir, { recursive: true, force: true });
 });
 for (let i = 0; !/PORT \d+/.test(output) && i < 100; i++) {
  assert.equal(child.exitCode, null, output);
  await delay(30);
 }
 const port = Number(output.match(/PORT (\d+)/)?.[1]);
 assert.ok(port, output);
 async function stream() {
  const req = get(`http://127.0.0.1:${port}/events`);
  t.after(() => req.destroy());
  const [res] = await once(req, "response");
  await once(res, "data");
  res.resume();
  res.on("error", () => {});
  return req;
 }
 return { child, exited, saved, stream, output: () => output };
}

test("one Ctrl+C exits an idle production lifetime normally", { timeout: 15000, skip: process.platform === "win32" }, async t => {
 const f = await fixture(t);
 f.child.kill("SIGINT");
 assert.deepEqual(await f.exited, [130, null]);
 assert.match(f.output(), /CLEAN/);
});

test("open browser stream warns, ignores duplicate forwarding, and closes on second Ctrl+C", { timeout: 15000, skip: process.platform === "win32" }, async t => {
 const f = await fixture(t);
 await f.stream();
 f.child.kill("SIGINT");
 await delay(70);
 assert.match(f.output(), /Press Ctrl\+C again/);
 f.child.kill("SIGINT");
 await delay(80);
 assert.equal(f.child.exitCode, null);
 assert.doesNotMatch(f.output(), /Cancelling work/);
 await delay(200);
 f.child.kill("SIGINT");
 assert.deepEqual(await f.exited, [130, null]);
 assert.match(f.output(), /CLEAN/);
 assert.doesNotMatch(f.output(), /deadline reached/);
});

test("second Ctrl+C waits for detached turn partial persistence before exiting", { timeout: 15000, skip: process.platform === "win32" }, async t => {
 const f = await fixture(t, "work");
 f.child.kill("SIGINT");
 await delay(300);
 assert.equal(f.child.exitCode, null, "no HTTP clients does not mean work is saved");
 assert.doesNotMatch(f.output(), /ABORT/);
 f.child.kill("SIGINT");
 assert.deepEqual(await f.exited, [130, null]);
 assert.equal(readFileSync(f.saved, "utf8"), "partial saved");
});

test("SIGTERM closes browser streams and waits for cancellation saves without a second signal", { timeout: 15000, skip: process.platform === "win32" }, async t => {
 const f = await fixture(t, "work");
 await f.stream();
 f.child.kill("SIGTERM");
 assert.deepEqual(await f.exited, [143, null]);
 assert.equal(readFileSync(f.saved, "utf8"), "partial saved");
});

test("unresponsive work cannot prevent the bounded shutdown deadline", { timeout: 15000, skip: process.platform === "win32" }, async t => {
 const f = await fixture(t, "hung");
 await f.stream();
 f.child.kill("SIGTERM");
 assert.deepEqual(await f.exited, [143, null]);
 assert.match(f.output(), /deadline reached/);
});


test("a hung framework cleanup cannot disable the shutdown deadline", { timeout: 15000, skip: process.platform === "win32" }, async t => {
 const f = await fixture(t, "close-hung");
 f.child.kill("SIGTERM");
 assert.deepEqual(await f.exited, [143, null]);
 assert.match(f.output(), /deadline reached/);
});
