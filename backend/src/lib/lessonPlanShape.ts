// The lesson plan prompt asks for one JSON object, but the model sometimes returns `assessment` as a list,
// leaves it out when the reply is cut off (jsonrepair quietly closes the JSON), or nests things oddly.
// The app shows what it is given, so the shape is checked here, before anything is saved.

const ASSESSMENT_ITEM_KEYS = ["question", "task", "prompt", "text", "check", "item"];

function itemText(item: unknown): string {
  if (typeof item === "string") return item.trim();
  if (item && typeof item === "object") {
    for (const key of ASSESSMENT_ITEM_KEYS) {
      const v = (item as Record<string, unknown>)[key];
      if (typeof v === "string" && v.trim()) return v.trim();
    }
  }
  return "";
}

// "1. ..." per line, whichever way the model wrote it (one string, or a list of strings/objects).
export function assessmentText(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (Array.isArray(value)) {
    return value
      .map(itemText)
      .filter(Boolean)
      .map((line, i) => `${i + 1}. ${line.replace(/^\d+[.)]\s*/, "")}`)
      .join("\n");
  }
  return "";
}

export function lessonPlanProblems(plan: unknown): string[] {
  if (!plan || typeof plan !== "object" || Array.isArray(plan)) return ["the reply is not a lesson plan object"];
  const p = plan as Record<string, unknown>;
  const problems: string[] = [];
  if (!Array.isArray(p.objectives) || p.objectives.length === 0) problems.push("objectives is missing or empty");
  if (!Array.isArray(p.stages) || p.stages.length === 0) problems.push("stages is missing or empty");
  if (!assessmentText(p.assessment)) problems.push("assessment is missing or empty");
  return problems;
}

// Fixes what can be fixed without asking the model again.
export function repairLessonPlan<T>(plan: T): T {
  if (!plan || typeof plan !== "object" || Array.isArray(plan)) return plan;
  const p = plan as Record<string, unknown>;
  p.assessment = assessmentText(p.assessment);
  return plan;
}
