import test from "node:test";
import assert from "node:assert/strict";
import { assessmentText, lessonPlanProblems, repairLessonPlan } from "./lessonPlanShape";

const goodPlan = () => ({
  overview: "o",
  durationMinutes: 40,
  objectives: ["[Understand] Explain energy"],
  stages: [{ stage: "Engage", durationMinutes: 8, summary: "s", activities: [] }],
  assessment: "1. Explain what energy is.",
});

test("assessmentText keeps a string as it is", () => {
  assert.equal(assessmentText("  1. A\n2. B "), "1. A\n2. B");
});

test("assessmentText numbers a list of strings and renumbers ones already numbered", () => {
  assert.equal(assessmentText(["Explain energy", "2) Give an example"]), "1. Explain energy\n2. Give an example");
});

test("assessmentText reads question text out of objects and skips empty items", () => {
  assert.equal(assessmentText([{ question: "Why?" }, { task: "Draw it" }, {}, ""]), "1. Why?\n2. Draw it");
});

test("assessmentText is empty for missing or unusable values", () => {
  for (const v of [undefined, null, 5, {}, [], [null, 3]]) assert.equal(assessmentText(v), "");
});

test("lessonPlanProblems accepts a complete plan", () => {
  assert.deepEqual(lessonPlanProblems(goodPlan()), []);
});

test("lessonPlanProblems reports a missing or empty assessment, objectives and stages", () => {
  const { assessment: _a, ...noAssessment } = goodPlan();
  assert.deepEqual(lessonPlanProblems(noAssessment), ["assessment is missing or empty"]);
  assert.deepEqual(lessonPlanProblems({ ...goodPlan(), assessment: "  " }), ["assessment is missing or empty"]);
  assert.equal(lessonPlanProblems({ ...goodPlan(), objectives: [] }).length, 1);
  assert.equal(lessonPlanProblems({ ...goodPlan(), stages: undefined }).length, 1);
  assert.equal(lessonPlanProblems("nope").length, 1);
});

test("a list-style assessment is not a problem because it can be repaired", () => {
  assert.deepEqual(lessonPlanProblems({ ...goodPlan(), assessment: ["Explain energy"] }), []);
});

test("repairLessonPlan turns a list assessment into text and leaves a missing one empty", () => {
  const repaired = repairLessonPlan({ ...goodPlan(), assessment: ["A", "B"] });
  assert.equal(repaired.assessment, "1. A\n2. B");
  const { assessment: _a, ...rest } = goodPlan();
  assert.equal(repairLessonPlan(rest as Record<string, unknown>).assessment, "");
});
