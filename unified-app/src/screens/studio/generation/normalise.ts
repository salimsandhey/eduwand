// Generated content comes from an AI and from rows saved by older app versions, so a field can be missing,
// null, or a different type than the viewers were written for. Everything the viewers call .map/.split/.join
// on is coerced here once, when the content is parsed - a viewer never has to defend against it.
// Pure functions only (no React Native imports) so they can be unit tested.
import type { LessonPlanContent, LessonPlanStage, CustomActivityContent, FlashcardsContent } from "./content";

export function asText(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (Array.isArray(value)) return value.map(asText).filter(Boolean).join("\n");
  return "";
}

export function asTextList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(asText).filter(Boolean);
  const single = asText(value);
  return single ? single.split("\n").map((l) => l.trim()).filter(Boolean) : [];
}

export function asNumber(value: unknown, fallback = 0): number {
  const n = typeof value === "string" ? Number(value) : value;
  return typeof n === "number" && Number.isFinite(n) ? n : fallback;
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

// "1. ..." per line. A list (or a list of objects) becomes numbered lines, a missing value becomes "".
export function asAssessment(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (Array.isArray(value)) {
    return value
      .map((item) => {
        if (typeof item === "string") return item.trim();
        if (isObject(item)) return asText(item.question ?? item.task ?? item.prompt ?? item.text ?? item.check ?? item.item);
        return asText(item);
      })
      .filter(Boolean)
      .map((line, i) => `${i + 1}. ${line.replace(/^\d+[.)]\s*/, "")}`)
      .join("\n");
  }
  return asText(value);
}

// A step list stays a list (rendered as bullets); anything else becomes one paragraph.
function asDescription(value: unknown): string | string[] {
  return Array.isArray(value) ? asTextList(value) : asText(value);
}

function asActivity(value: unknown): { title: string; description: string | string[]; materials: string[] } | null {
  if (typeof value === "string") return value.trim() ? { title: value.trim(), description: "", materials: [] } : null;
  if (!isObject(value)) return null;
  return { ...value, title: asText(value.title) || "Activity", description: asDescription(value.description), materials: asTextList(value.materials) };
}

function asActivities(value: unknown) {
  return Array.isArray(value) ? value.map(asActivity).filter((a): a is NonNullable<typeof a> => a !== null) : [];
}

function asStage(value: unknown): LessonPlanStage | null {
  if (!isObject(value)) return null;
  const sessions = Array.isArray(value.sessions) ? value.sessions.map((n) => asNumber(n, NaN)).filter((n) => Number.isFinite(n)) : [];
  const { sessions: _drop, ...rest } = value;
  return {
    ...rest,
    stage: asText(value.stage) || "Stage",
    durationMinutes: asNumber(value.durationMinutes),
    summary: asText(value.summary),
    activities: asActivities(value.activities),
    ...(sessions.length > 0 ? { sessions } : {}),
  } as LessonPlanStage;
}

export function normaliseLessonPlan(plan: Record<string, unknown>): Omit<LessonPlanContent, "type"> {
  const stages = Array.isArray(plan.stages) ? plan.stages.map(asStage).filter((s): s is LessonPlanStage => s !== null) : undefined;
  const lessonFlow = Array.isArray(plan.lessonFlow)
    ? plan.lessonFlow.filter(isObject).map((f) => ({ ...f, label: asText(f.label), durationMinutes: asNumber(f.durationMinutes) }))
    : undefined;
  return {
    ...plan,
    overview: asText(plan.overview),
    durationMinutes: asNumber(plan.durationMinutes),
    objectives: asTextList(plan.objectives),
    ...(stages ? { stages } : {}),
    ...(lessonFlow ? { lessonFlow } : {}),
    ...(Array.isArray(plan.activities)
      ? { activities: plan.activities.filter(isObject).map((a) => ({ ...a, title: asText(a.title) || "Activity", description: asDescription(a.description), durationMinutes: asNumber(a.durationMinutes), materials: asTextList(a.materials) })) }
      : {}),
    assessment: asAssessment(plan.assessment),
  } as Omit<LessonPlanContent, "type">;
}

export function normaliseCustomActivity(content: Record<string, unknown>): Omit<CustomActivityContent, "type"> {
  const activities = Array.isArray(content.activities)
    ? content.activities.filter(isObject).map((a) => ({ ...a, title: asText(a.title) || "Activity", description: asDescription(a.description), durationMinutes: asNumber(a.durationMinutes), materials: asTextList(a.materials) }))
    : [];
  return {
    ...content,
    ...(content.objective !== undefined ? { objective: asText(content.objective) } : {}),
    ...(content.objectives !== undefined ? { objectives: asTextList(content.objectives) } : {}),
    activities,
    reportFormat: Array.isArray(content.reportFormat) ? asTextList(content.reportFormat) : asText(content.reportFormat),
  } as Omit<CustomActivityContent, "type">;
}

export function normaliseFlashcards(content: Record<string, unknown>): Omit<FlashcardsContent, "type"> {
  const cards = Array.isArray(content.cards)
    ? content.cards
        .filter(isObject)
        .map((c) => ({ ...c, front: asText(c.front), back: asText(c.back), ...(c.keyTerms !== undefined ? { keyTerms: asTextList(c.keyTerms) } : {}) }))
        .filter((c) => c.front || c.back)
    : [];
  return { ...content, cards } as Omit<FlashcardsContent, "type">;
}
