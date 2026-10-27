import test from "node:test";
import assert from "node:assert/strict";
import { MAX_BULK_STUDENT_IDS, parseStudentIds, parseStudentSort, studentOrderBy, studentSearchFilter } from "./studentList";

test("parseStudentSort accepts only known sorts and defaults to newest", () => {
  assert.equal(parseStudentSort("name"), "name");
  assert.equal(parseStudentSort("newest"), "newest");
  for (const v of [undefined, "", "fullName; drop table", 3, null]) assert.equal(parseStudentSort(v), "newest");
});

test("studentOrderBy puts the chosen field first and keeps a stable tiebreak", () => {
  assert.deepEqual(studentOrderBy("name")[0], { fullName: "asc" });
  assert.deepEqual(studentOrderBy("newest")[0], { admissionDate: "desc" });
  assert.equal(studentOrderBy("name").length, 2);
});

test("studentSearchFilter searches name, guardian and email, case-insensitively", () => {
  const filter = studentSearchFilter("  Aarav ");
  assert.ok(filter?.OR);
  assert.equal(filter.OR.length, 3);
  assert.deepEqual(filter.OR[0], { fullName: { contains: "Aarav", mode: "insensitive" } });
});

test("studentSearchFilter is undefined for empty or non-text input and caps the length", () => {
  for (const v of [undefined, "", "   ", 5, null, {}]) assert.equal(studentSearchFilter(v), undefined);
  const long = studentSearchFilter("x".repeat(500));
  const first = long?.OR?.[0] as { fullName: { contains: string } };
  assert.equal(first.fullName.contains.length, 80);
});

test("parseStudentIds de-duplicates and rejects anything that isn't a sensible id list", () => {
  assert.deepEqual(parseStudentIds(["a", "b", "a"]), ["a", "b"]);
  for (const v of [undefined, [], "abc", [1, 2], ["ok", ""], [null], ["x".repeat(65)]]) assert.equal(parseStudentIds(v), null);
  assert.equal(parseStudentIds(Array.from({ length: MAX_BULK_STUDENT_IDS + 1 }, (_, i) => `id${i}`)), null);
  assert.equal(parseStudentIds(Array.from({ length: MAX_BULK_STUDENT_IDS }, (_, i) => `id${i}`))?.length, MAX_BULK_STUDENT_IDS);
});
