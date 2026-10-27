import test from "node:test";
import assert from "node:assert/strict";
import { asAssessment, asNumber, asText, asTextList, normaliseCustomActivity, normaliseFlashcards, normaliseLessonPlan } from "./normalise";
import { parseGenerationContent } from "./content";

const plan = (over: Record<string, unknown> = {}) => ({
  overview: "Overview",
  durationMinutes: 40,
  objectives: ["[Understand] Explain energy"],
  stages: [{ stage: "Engage", durationMinutes: 8, summary: "Hook", activities: [{ title: "Demo", description: ["a", "b"], materials: ["ball"] }] }],
  assessment: "1. Explain energy.",
  ...over,
});

test("asText and asTextList coerce odd values instead of throwing", () => {
  assert.equal(asText(null), "");
  assert.equal(asText(undefined), "");
  assert.equal(asText(5), "5");
  assert.equal(asText(["a", "b"]), "a\nb");
  assert.deepEqual(asTextList("one\ntwo"), ["one", "two"]);
  assert.deepEqual(asTextList(null), []);
  assert.deepEqual(asTextList([1, null, "x", { a: 1 }]), ["1", "x"]);
  assert.equal(asNumber("12"), 12);
  assert.equal(asNumber("abc", 7), 7);
});

test("asAssessment keeps text, numbers a list, reads objects, and is empty when missing", () => {
  assert.equal(asAssessment("1. A\n2. B"), "1. A\n2. B");
  assert.equal(asAssessment(["A", "2) B"]), "1. A\n2. B");
  assert.equal(asAssessment([{ question: "Why?" }, { task: "Draw" }]), "1. Why?\n2. Draw");
  for (const v of [undefined, null, {}, []]) assert.equal(asAssessment(v), "");
});

test("a lesson plan whose assessment is missing parses, with an empty assessment the viewer can handle", () => {
  const { assessment: _a, ...noAssessment } = plan();
  const content = parseGenerationContent("lesson_plan", JSON.stringify(noAssessment));
  assert.ok(content && content.type === "lesson_plan");
  assert.equal(content.assessment, "");
  assert.doesNotThrow(() => content.assessment.split("\n"));
});

test("a lesson plan whose assessment is a list or null parses to a string", () => {
  const asList = parseGenerationContent("lesson_plan", JSON.stringify(plan({ assessment: ["Explain energy", "Give an example"] })));
  assert.ok(asList && asList.type === "lesson_plan");
  assert.equal(asList.assessment, "1. Explain energy\n2. Give an example");
  const asNull = parseGenerationContent("lesson_plan", JSON.stringify(plan({ assessment: null })));
  assert.ok(asNull && asNull.type === "lesson_plan");
  assert.equal(asNull.assessment, "");
});

test("normaliseLessonPlan repairs nested fields the viewers call array methods on", () => {
  const messy = plan({
    objectives: "[Apply] Use it",
    stages: [
      { stage: "Explore", durationMinutes: "10", summary: null, activities: "just a string", sessions: ["1", 2, "x"] },
      "not a stage",
      { activities: [{ title: null, description: undefined, materials: "paper, pens" }, "Loose activity", 5] },
    ],
  });
  const out = normaliseLessonPlan(messy);
  assert.deepEqual(out.objectives, ["[Apply] Use it"]);
  assert.equal(out.stages?.length, 2);
  const [explore, third] = out.stages!;
  assert.equal(explore.durationMinutes, 10);
  assert.equal(explore.summary, "");
  assert.deepEqual(explore.activities, []);
  assert.deepEqual(explore.sessions, [1, 2]);
  assert.equal(third.stage, "Stage");
  assert.equal(third.activities.length, 2);
  assert.equal(third.activities[0].title, "Activity");
  assert.deepEqual(third.activities[0].materials, ["paper, pens"]);
  assert.equal(third.activities[1].title, "Loose activity");
});

test("normaliseLessonPlan keeps a good plan, including fields it doesn't know about", () => {
  const out = normaliseLessonPlan(plan({ media: [{ id: "m1" }], structureType: "5e" }));
  assert.equal(out.overview, "Overview");
  assert.equal(out.stages?.[0].activities[0].description.length, 2);
  assert.deepEqual((out as unknown as { media: unknown }).media, [{ id: "m1" }]);
  assert.equal(out.structureType, "5e");
});

test("parseGenerationContent still rejects things that are not a lesson plan", () => {
  assert.equal(parseGenerationContent("lesson_plan", "not json"), null);
  assert.equal(parseGenerationContent("lesson_plan", JSON.stringify({ overview: "x" })), null);
});

test("normaliseFlashcards drops empty cards and coerces key terms", () => {
  const out = normaliseFlashcards({ cards: [{ front: "Q", back: "A", keyTerms: "a\nb" }, { front: "", back: "" }, null, { front: 3, back: ["x"] }] });
  assert.equal(out.cards.length, 2);
  assert.deepEqual(out.cards[0].keyTerms, ["a", "b"]);
  assert.equal(out.cards[1].front, "3");
});

test("normaliseCustomActivity coerces report format and activities", () => {
  const out = normaliseCustomActivity({ objectives: "Do it", activities: [{ title: "T", description: null, materials: null }, "bad"], reportFormat: ["a", null, "b"] });
  assert.deepEqual(out.objectives, ["Do it"]);
  assert.equal(out.activities.length, 1);
  assert.deepEqual(out.reportFormat, ["a", "b"]);
});
