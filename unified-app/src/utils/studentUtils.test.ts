import test from "node:test";
import assert from "node:assert/strict";
import { distinctPhones, phoneDigits, whatsappNumber } from "./phoneNumbers";
import { csvCell, csvRow } from "./csv";

test("phoneDigits strips everything but digits", () => {
  assert.equal(phoneDigits("+91 98765-43210"), "919876543210");
  assert.equal(phoneDigits("(0) 98765 43210"), "09876543210");
});

test("whatsappNumber adds the Indian country code to a bare mobile number and leaves international numbers alone", () => {
  assert.equal(whatsappNumber("98765 43210"), "919876543210");
  assert.equal(whatsappNumber("098765 43210"), "919876543210");
  assert.equal(whatsappNumber("+91 98765 43210"), "919876543210");
  assert.equal(whatsappNumber("+44 7700 900123"), "447700900123");
});

test("distinctPhones removes duplicates and numbers too short to be real", () => {
  assert.deepEqual(distinctPhones(["98765 43210", "9876543210", "123", ""]), ["9876543210"]);
});

test("csvCell quotes cells with commas, quotes and line breaks", () => {
  assert.equal(csvCell("Rao, Aarav"), '"Rao, Aarav"');
  assert.equal(csvCell('He said "hi"'), '"He said ""hi"""');
  assert.equal(csvCell("two\nlines"), '"two\nlines"');
  assert.equal(csvCell("plain"), "plain");
  assert.equal(csvCell(null), "");
});

test("csvCell defuses cells a spreadsheet would run as a formula", () => {
  assert.equal(csvCell("=HYPERLINK(\"x\")"), '"\'=HYPERLINK(""x"")"');
  assert.equal(csvCell("+91 98765"), "'+91 98765");
  assert.equal(csvCell("@cmd"), "'@cmd");
  assert.equal(csvCell("-1"), "'-1");
});

test("csvRow joins escaped cells", () => {
  assert.equal(csvRow(["A", "B, C", null]), 'A,"B, C",');
});
