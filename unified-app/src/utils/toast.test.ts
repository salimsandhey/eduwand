import test from "node:test";
import assert from "node:assert/strict";
import { describeError, isNetworkError, NETWORK_MESSAGE } from "./errorMessage";
import { toastDurationMs, toastTitle, withReadingTime } from "./toastRules";

test("describeError uses the server's own short message", () => {
  assert.equal(describeError(new Error("Not enough credits to grade this submission"), "Couldn't grade"), "Not enough credits to grade this submission");
});

test("describeError falls back when the message says nothing or is not for people", () => {
  for (const message of ["Request failed", "Something went wrong", "Internal Server Error", "", "<html>502</html>", '{"error":"x"}', "x".repeat(200)]) {
    assert.equal(describeError(new Error(message), "Couldn't save"), "Couldn't save", message.slice(0, 20));
  }
  assert.equal(describeError("a string", "Couldn't save"), "Couldn't save");
  assert.equal(describeError(undefined, "Couldn't save"), "Couldn't save");
});

test("describeError recognises a lost connection", () => {
  assert.equal(describeError(new TypeError("Network request failed"), "Couldn't save"), NETWORK_MESSAGE);
  assert.equal(describeError(new Error("Request timed out"), "Couldn't save"), NETWORK_MESSAGE);
  assert.equal(isNetworkError(new Error("Invalid code")), false);
  assert.equal(isNetworkError("nope"), false);
});

test("the headline uses the person's first name when there is one", () => {
  assert.equal(toastTitle("success", "  priya sharma "), "All done, Priya");
  assert.equal(toastTitle("error", "Ravi"), "That didn't work, Ravi");
  assert.equal(toastTitle("info", undefined), "Heads up");
  assert.equal(toastTitle("success", "   "), "All done");
});

test("errors stay on screen longest, and a button adds time to press it", () => {
  assert.ok(toastDurationMs("error", false) > toastDurationMs("info", false));
  assert.ok(toastDurationMs("info", false) > toastDurationMs("success", false));
  assert.ok(toastDurationMs("success", true) > toastDurationMs("success", false));
  assert.equal(toastDurationMs("success", false, 1000), 1000);
});

test("long messages get more reading time, up to a cap", () => {
  assert.equal(withReadingTime(2600, "Saved"), 2600);
  assert.ok(withReadingTime(2600, "x".repeat(140)) > 2600);
  assert.equal(withReadingTime(5500, "x".repeat(1000)), 9000);
});
