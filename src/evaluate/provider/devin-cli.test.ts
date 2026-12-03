import { test } from "node:test";
import assert from "node:assert/strict";
import { devinCliFailureReason } from "./devin-cli.js";

test("devinCliFailureReason: timeout kill reports elapsed seconds and signal", () => {
  const reason = devinCliFailureReason({ killed: true, signal: "SIGTERM" }, 300_000);
  assert.equal(reason, "timed out after 300s (signal SIGTERM)");
});

test("devinCliFailureReason: killed without a recorded signal still reads clearly", () => {
  const reason = devinCliFailureReason({ killed: true }, 120_000);
  assert.equal(reason, "timed out after 120s (signal ?)");
});

test("devinCliFailureReason: non-zero exit keeps the stderr tail", () => {
  const reason = devinCliFailureReason(
    { code: 1, stderr: "  boom: rate limited  " },
    300_000,
  );
  assert.equal(reason, "exit 1 — boom: rate limited");
});

test("devinCliFailureReason: non-zero exit without stderr reports just the code", () => {
  const reason = devinCliFailureReason({ code: 3, stderr: "" }, 300_000);
  assert.equal(reason, "exit 3");
});

test("devinCliFailureReason: stderr is trimmed to a tail so the log stays compact", () => {
  const reason = devinCliFailureReason({ code: 1, stderr: "x".repeat(1000) }, 300_000);
  assert.ok(reason.length <= "exit 1 — ".length + 400);
});
