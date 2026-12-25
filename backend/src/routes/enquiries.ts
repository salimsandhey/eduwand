import { FastifyInstance, FastifyRequest } from "fastify";
import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { Validator } from "../lib/validation";
import { findPossibleDuplicates, buildActivityFeed, admissionCompletionPercent } from "../lib/enquiries";
import { requireRoles, hasAnyRole } from "../lib/rbac";
import { storage } from "../lib/storage";
import { PLATFORM_ADMIN_ROLE } from "../lib/roles";

const VALID_SOURCES = ["phone", "walk_in", "website", "referral", "event", "social"];
const VALID_NOTE_TYPES = ["lead_note", "admission_note", "system_note"];
const VALID_GUARDIAN_RELATIONS = ["mother", "father", "guardian", "other"];
const ADMISSION_UNLOCKED_STATUSES = new Set(["application", "admitted", "enrolled"]);
// A closed lead never shows up on Today and needs no next follow-up date.
const CLOSED_STATUSES = ["lost", "enrolled"];
const CALL_OUTCOMES = ["no_answer", "call_back", "interested", "visit_booked", "not_joining"];
const INTEREST_LEVELS = ["hot", "warm", "cold"];
// Roles a lead can be assigned to.
const ASSIGNABLE_ROLES = ["front_desk", "counsellor", "admin", "principal"];
const MAX_SIBLINGS = 5;
const DAY_MS = 24 * 60 * 60 * 1000;

// Accepts a full ISO timestamp (the app sends local date+time as ISO). Returns
// undefined for "not sent", null for "explicitly cleared", "invalid" otherwise.
function parseDateTime(raw: unknown): Date | null | undefined | "invalid" {
  if (raw === undefined) return undefined;
  if (raw === null || raw === "") return null;
  if (typeof raw !== "string") return "invalid";
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? "invalid" : parsed;
}

async function isAssignableStaff(schoolId: string, userId: string): Promise<boolean> {
  const user = await prisma.appUser.findFirst({
    where: { id: userId, schoolId, status: "active", role: { in: ASSIGNABLE_ROLES } },
    select: { id: true },
  });
  return !!user;
}

async function stageOrderMap(schoolId: string): Promise<Map<string, number>> {
  const stages = await prisma.pipelineStage.findMany({ where: { schoolId }, select: { key: true, order: true } });
  return new Map(stages.map((s) => [s.key, s.order]));
}

// Moves forward only: returns `target` when it is later than `current` in this
// school's pipeline, otherwise keeps `current`.
function forwardTo(orders: Map<string, number>, current: string, target: string): string {
  const currentOrder = orders.get(current);
  const targetOrder = orders.get(target);
  if (targetOrder === undefined) return current;
  if (currentOrder === undefined || targetOrder > currentOrder) return target;
  return current;
}

async function validStatusKeys(schoolId: string): Promise<Set<string>> {
  const stages = await prisma.pipelineStage.findMany({ where: { schoolId }, select: { key: true } });
  return new Set(stages.map((s) => s.key));
}

// The school's active admission_detail FormDefinition's fields - fetched at
// each call site (kept out of lib/enquiries.ts's pure admissionCompletionPercent
// and the validation helpers below) so those stay easy to unit test.
async function activeFormFields(schoolId: string, purpose: string) {
  const definition = await prisma.formDefinition.findFirst({
    where: { schoolId, purpose, isActive: true },
    include: { fields: true },
  });
  return definition?.fields ?? [];
}

function requiredDynamicFieldsForStage(fields: { key: string; isRequired: boolean; requiredAtStage: string | null }[], stage: string) {
  return fields.filter((f) => f.isRequired && (f.requiredAtStage === null || f.requiredAtStage === stage));
}

// Enforces the plan's Phase 2 verification criterion: "a required-at-stage
// field blocks status progression past that stage until filled (validated
// server-side, not just client-side)". Uses PipelineStage.order (not a
// hardcoded stage-name list) so a school's custom pipeline - e.g. one with an
// extra "interview" stage inserted between "application" and "admitted" - is
// still covered by order comparison rather than needing an exact status-key
// Only enforce once the target stage reaches "application" or later. If this
// school's pipeline has no stage literally keyed "application" (a fully
// custom pipeline), fall back to the same fixed status set the
// admission-tab-unlock logic historically relied on (ADMISSION_UNLOCKED_STATUSES)
// rather than silently skipping validation.
function isAtOrAfterApplicationOrder(
  orderByKey: Map<string, number>,
  targetOrder: number | undefined,
  targetStatus: string
): boolean {
  const applicationOrder = orderByKey.get("application");
  return targetOrder !== undefined && applicationOrder !== undefined
    ? targetOrder >= applicationOrder
    : ADMISSION_UNLOCKED_STATUSES.has(targetStatus);
}

// match. Returns the admission_detail fields that are required-and-missing
// for the given target status; an empty array means either nothing is
// missing or the target status doesn't reach the "application" threshold yet.
async function missingRequiredAdmissionFields(
  schoolId: string,
  targetStatus: string,
  admissionDraft: Record<string, unknown> | null
): Promise<{ key: string; label: string }[]> {
  const [fields, stages] = await Promise.all([
    activeFormFields(schoolId, "admission_detail"),
    prisma.pipelineStage.findMany({ where: { schoolId }, select: { key: true, order: true } }),
  ]);

  const orderByKey = new Map(stages.map((s) => [s.key, s.order]));
  const targetOrder = orderByKey.get(targetStatus);
  if (!isAtOrAfterApplicationOrder(orderByKey, targetOrder, targetStatus)) return [];

  const draft = admissionDraft ?? {};
  const missing: { key: string; label: string }[] = [];
  for (const field of fields) {
    if (!field.isRequired) continue;
    if (field.requiredAtStage !== null) {
      const requiredOrder = orderByKey.get(field.requiredAtStage);
      // Field is gated to a specific stage - skip it if the target status
      // hasn't reached that stage yet. If either order is unknown (stage key
      // renamed/removed), default to enforcing rather than skipping.
      if (requiredOrder !== undefined && targetOrder !== undefined && targetOrder < requiredOrder) {
        continue;
      }
    }
    const value = draft[field.key];
    const filled = typeof value === "string" ? value.trim().length > 0 : value != null;
    if (!filled) missing.push({ key: field.key, label: field.label });
  }
  return missing;
}

// Rejects any key not in the FormField set - shared by every dynamic-field
// entry point (formResponses, admission-draft's dynamic keys).
function validateUnknownKeys(responses: Record<string, unknown>, fields: { key: string }[]): string | null {
  const validKeys = new Set(fields.map((f) => f.key));
  for (const key of Object.keys(responses)) {
    if (!validKeys.has(key)) {
      return `Unknown field "${key}"`;
    }
  }
  return null;
}

// Rejects unknown keys and enforces presence of any field required at the
// given lifecycle stage (Docs/Dev/GrowthEngine_Rebuild_Plan.md Phase 2). Used
// for formResponses (enquiry_intake), where the full response set is
// resubmitted/merged each time - NOT for admission-draft's incremental
// per-field saves, which only need the unknown-key check above.
function validateFormResponses(
  responses: Record<string, unknown>,
  fields: { key: string; isRequired: boolean; requiredAtStage: string | null }[],
  stage: string
): string | null {
  const unknownKeyError = validateUnknownKeys(responses, fields);
  if (unknownKeyError) return unknownKeyError;
  for (const field of requiredDynamicFieldsForStage(fields, stage)) {
    const value = responses[field.key];
    const filled = typeof value === "string" ? value.trim().length > 0 : value != null;
    if (!filled) {
      return `${field.key} is required`;
    }
  }
  return null;
}

interface CreateEnquiryBody {
  contactName: string;
  contactPhone: string;
  contactEmail?: string;
  source: string;
  gradeInterest?: string;
  ownerUserId?: string;
  consentCaptured?: boolean;
  studentName?: string;
  studentDateOfBirth?: string;
  guardianRelation?: string;
  guardianRelationOther?: string;
  formResponses?: Record<string, unknown>;
  academicYearId?: string;
  familyId?: string;
  referredBy?: string;
  nextFollowUpAt?: string;
  // More children from the same family, created as their own leads and linked.
  siblings?: { studentName: string; gradeInterest: string }[];
}

interface CallLogBody {
  outcome: string;
  note?: string;
  nextFollowUpAt?: string;
  visitAt?: string;
  lostReason?: string;
  interestLevel?: string;
}

interface VisitResultBody {
  attended: boolean;
  interestLevel?: string;
  note?: string;
  nextFollowUpAt?: string;
}

interface TodayQuery {
  dayStart?: string;
  dayEnd?: string;
  scope?: string;
}

interface UpdateEnquiryBody {
  contactName?: string;
  contactPhone?: string;
  contactEmail?: string;
  source?: string;
  gradeInterest?: string;
  ownerUserId?: string;
  consentCaptured?: boolean;
  status?: string;
  lostReason?: string;
  studentName?: string;
  studentDateOfBirth?: string;
  guardianRelation?: string;
  guardianRelationOther?: string;
  formResponses?: Record<string, unknown>;
  feePlanId?: string | null;
  referredBy?: string;
  nextFollowUpAt?: string | null;
  visitAt?: string | null;
  interestLevel?: string | null;
}

interface CreateNoteBody {
  body: string;
  type?: string;
}

interface AdmissionDraftBody {
  fullName?: string;
  dateOfBirth?: string;
  classSectionId?: string;
  guardianName?: string;
  guardianContact?: string;
  admissionDate?: string;
}

const ADMISSION_DRAFT_FIXED_KEYS = new Set<string>([
  "fullName",
  "dateOfBirth",
  "classSectionId",
  "guardianName",
  "guardianContact",
  "admissionDate",
]);

interface ListQuery {
  /** Narrow to follow-ups that are late, due today or coming up (needs dayStart and dayEnd). */
  due?: "late" | "today" | "upcoming";
  /** The caller's local day, as ISO timestamps. */
  dayStart?: string;
  dayEnd?: string;
  gradeInterest?: string;
  /** "due" puts the soonest follow-up first; the default is newest first. */
  sort?: "due";
  status?: string;
  source?: string;
  ownerUserId?: string;
  academicYearId?: string;
  q?: string;
  page?: string;
  pageSize?: string;
}

interface MergeBody {
  sourceEnquiryId: string;
}

interface LinkFamilyBody {
  familyId?: string;
  sourceEnquiryId?: string;
}

interface ConfirmAdmissionBody {
  fullName?: string;
  dateOfBirth?: string;
  classSectionId: string;
  guardianName?: string;
  guardianContact?: string;
  email?: string;
  admissionDate: string;
}

const scoped = (app: FastifyInstance) => [
  app.authenticate,
  app.requireSchoolScope,
  requireRoles("front_desk", "admin", "principal", "counsellor", "teacher", "leadership", PLATFORM_ADMIN_ROLE),
];

// counsellor/teacher see only their own leads unless a UserRoleGrant also gives
// them admin/front_desk/principal-level access (grants are additive - see
// hasAnyRole in lib/rbac.ts and D-5 in the Growth Engine plan).
async function isOwnershipRestricted(user: FastifyRequest["user"]): Promise<boolean> {
  const isCounsellorOrTeacher = await hasAnyRole(user, "counsellor", "teacher");
  if (!isCounsellorOrTeacher) return false;
  const hasBroaderAccess = await hasAnyRole(user, "admin", "front_desk", "principal");
  return !hasBroaderAccess;
}

async function canChangeEnquiryStatus(user: FastifyRequest["user"], ownerUserId: string | null): Promise<boolean> {
  return (
    ownerUserId === user.sub ||
    hasAnyRole(user, "admin", "principal", "front_desk", "leadership", PLATFORM_ADMIN_ROLE)
  );
}

async function resolveAcademicYearId(schoolId: string, requestedId?: string): Promise<string | null> {
  if (requestedId) {
    const year = await prisma.academicYear.findFirst({ where: { id: requestedId, schoolId }, select: { id: true } });
    return year?.id ?? null;
  }
  const currentYear = await prisma.academicYear.findFirst({
    where: { schoolId, isCurrent: true },
    orderBy: { updatedAt: "desc" },
    select: { id: true },
  });
  return currentYear?.id ?? null;
}

export async function enquiryRoutes(app: FastifyInstance) {
  // The counsellor's day: calls that are late, calls due today, visits today.
  // dayStart/dayEnd come from the phone so "today" is the user's own day.
  app.get<{ Querystring: TodayQuery }>(
    "/enquiries/today",
    { onRequest: scoped(app) },
    async (request, reply) => {
      const dayStart = parseDateTime(request.query.dayStart);
      const dayEnd = parseDateTime(request.query.dayEnd);
      if (!(dayStart instanceof Date) || !(dayEnd instanceof Date) || dayEnd <= dayStart) {
        return reply.code(400).send({
          data: null,
          error: { code: "validation_error", message: "dayStart and dayEnd must be valid times, dayStart first" },
        });
      }

      const restricted = await isOwnershipRestricted(request.user);
      const scopeAll = !restricted && request.query.scope === "all";
      // "Mine" for front desk/admin also includes unassigned leads (e.g. from
      // the website), so nobody's lead falls through the cracks.
      const ownerFilter: Prisma.EnquiryWhereInput = restricted
        ? { ownerUserId: request.user.sub }
        : scopeAll
          ? {}
          : { OR: [{ ownerUserId: request.user.sub }, { ownerUserId: null }] };

      const base: Prisma.EnquiryWhereInput = {
        schoolId: request.schoolId,
        duplicateOfEnquiryId: null,
        erasedAt: null,
        status: { notIn: CLOSED_STATUSES },
        ...ownerFilter,
      };
      const select = {
        id: true,
        avatarKey: true,
        studentName: true,
        contactName: true,
        contactPhone: true,
        gradeInterest: true,
        status: true,
        source: true,
        nextFollowUpAt: true,
        visitAt: true,
        visitedAt: true,
        interestLevel: true,
        lastContactedAt: true,
        ownerUserId: true,
        owner: { select: { fullName: true } },
        callLogs: { orderBy: { createdAt: "desc" as const }, take: 1, select: { outcome: true, createdAt: true } },
      };

      const [visits, late, today] = await Promise.all([
        prisma.enquiry.findMany({
          where: { ...base, visitAt: { gte: dayStart, lt: dayEnd }, visitedAt: null },
          orderBy: { visitAt: "asc" },
          take: 100,
          select,
        }),
        prisma.enquiry.findMany({
          where: { ...base, nextFollowUpAt: { lt: dayStart } },
          orderBy: { nextFollowUpAt: "asc" },
          take: 100,
          select,
        }),
        prisma.enquiry.findMany({
          where: { ...base, nextFollowUpAt: { gte: dayStart, lt: dayEnd } },
          orderBy: { nextFollowUpAt: "asc" },
          take: 100,
          select,
        }),
      ]);

      // A visit today already shows under Visits - don't list it twice as a call.
      const visitIds = new Set(visits.map((v) => v.id));
      const lateCalls = late.filter((e) => !visitIds.has(e.id));
      const todayCalls = today.filter((e) => !visitIds.has(e.id));

      // Progress for the "well done" card: what this person got done.
      const scopeWhere: Prisma.EnquiryWhereInput = { schoolId: request.schoolId, duplicateOfEnquiryId: null, ...ownerFilter };
      const streakFrom = new Date(dayStart.getTime() - 30 * DAY_MS);
      const [callsToday, visitsDoneToday, newToday, joinedLast30Days, recentCalls] = await Promise.all([
        prisma.enquiryCallLog.count({ where: { userId: request.user.sub, createdAt: { gte: dayStart, lt: dayEnd } } }),
        prisma.enquiry.count({ where: { ...scopeWhere, visitedAt: { gte: dayStart, lt: dayEnd } } }),
        prisma.enquiry.count({ where: { ...scopeWhere, createdAt: { gte: dayStart, lt: dayEnd } } }),
        prisma.enquiry.count({ where: { ...scopeWhere, status: "enrolled", admissionCompletedAt: { gte: new Date(Date.now() - 30 * DAY_MS) } } }),
        prisma.enquiryCallLog.findMany({ where: { userId: request.user.sub, createdAt: { gte: streakFrom, lt: dayEnd } }, select: { createdAt: true } }),
      ]);
      // Streak = days in a row (ending today, or yesterday if nothing yet today) with at least one call.
      const callDays = new Set(recentCalls.map((c) => Math.floor((c.createdAt.getTime() - dayStart.getTime()) / DAY_MS)));
      let streakDays = 0;
      for (let day = callDays.has(0) ? 0 : -1; callDays.has(day); day--) streakDays++;

      return {
        data: { late: lateCalls, today: todayCalls, visits },
        meta: {
          counts: { late: lateCalls.length, today: todayCalls.length, visits: visits.length },
          progress: { callsToday, visitsDoneToday, newToday, joinedLast30Days, streakDays },
          scope: scopeAll ? "all" : "mine",
        },
      };
    }
  );

  // Live duplicate check while the phone number is typed on the new-enquiry form.
  app.get<{ Querystring: { phone?: string } }>(
    "/enquiries/lookup",
    { onRequest: scoped(app) },
    async (request, reply) => {
      const v = new Validator();
      const phone = v.phone("phone", request.query.phone, true, "Phone number");
      if (v.hasErrors || !phone) return v.reject(reply);
      const matches = await prisma.enquiry.findMany({
        where: { schoolId: request.schoolId, contactPhone: phone, duplicateOfEnquiryId: null, erasedAt: null },
        orderBy: { createdAt: "desc" },
        take: 5,
        select: {
          id: true,
          studentName: true,
          contactName: true,
          gradeInterest: true,
          status: true,
          familyId: true,
          ownerUserId: true,
          createdAt: true,
        },
      });
      const restricted = await isOwnershipRestricted(request.user);
      return {
        data: matches.map((m) => ({ ...m, canOpen: !restricted || m.ownerUserId === request.user.sub })),
        meta: {},
      };
    }
  );

  // Staff a lead can be assigned to - for the "Assigned to" picker.
  app.get("/enquiries/assignees", { onRequest: scoped(app) }, async (request) => {
    const users = await prisma.appUser.findMany({
      where: { schoolId: request.schoolId, status: "active", role: { in: ASSIGNABLE_ROLES } },
      orderBy: { fullName: "asc" },
      select: { id: true, fullName: true, role: true },
    });
    return { data: users, meta: {} };
  });

  app.get<{ Querystring: ListQuery }>(
    "/enquiries",
    { onRequest: scoped(app) },
    async (request, reply) => {
      const { status, source, ownerUserId, academicYearId } = request.query;
      const page = Math.max(1, Number(request.query.page) || 1);
      const pageSize = Math.min(100, Math.max(1, Number(request.query.pageSize) || 20));

      if (status) {
        const validStatuses = await validStatusKeys(request.schoolId);
        if (!validStatuses.has(status)) {
          return reply.code(400).send({
            data: null,
            error: { code: "validation_error", message: `status must be one of ${[...validStatuses].join(", ")}` },
          });
        }
      }
      if (source && !VALID_SOURCES.includes(source)) {
        return reply.code(400).send({
          data: null,
          error: { code: "validation_error", message: `source must be one of ${VALID_SOURCES.join(", ")}` },
        });
      }
      if (academicYearId) {
        const year = await prisma.academicYear.findFirst({ where: { id: academicYearId, schoolId: request.schoolId } });
        if (!year) {
          return reply.code(400).send({
            data: null,
            error: { code: "validation_error", message: "academicYearId must belong to this school" },
          });
        }
      }

      const search = request.query.q?.trim().slice(0, 80);
      const searchDigits = search?.replace(/\D/g, "") ?? "";
      const baseWhere: Prisma.EnquiryWhereInput = {
        schoolId: request.schoolId,
        duplicateOfEnquiryId: null,
        ...(source ? { source } : {}),
        ...(ownerUserId ? { ownerUserId } : {}),
        ...(academicYearId ? { academicYearId } : {}),
        ...(request.query.gradeInterest
          ? { gradeInterest: { equals: request.query.gradeInterest.trim().slice(0, 60), mode: "insensitive" as const } }
          : {}),
        ...(search
          ? {
              OR: [
                { contactName: { contains: search, mode: "insensitive" as const } },
                { studentName: { contains: search, mode: "insensitive" as const } },
                ...(searchDigits.length >= 3 ? [{ contactPhone: { contains: searchDigits } }] : []),
              ],
            }
          : {}),
      };

      if (await isOwnershipRestricted(request.user)) {
        // Own leads only - overrides any ownerUserId the caller tried to pass.
        baseWhere.ownerUserId = request.user.sub;
      }
      const stageWhere: Prisma.EnquiryWhereInput = { ...baseWhere, ...(status ? { status } : {}) };

      const dayStart = new Date(request.query.dayStart ?? "");
      const dayEnd = new Date(request.query.dayEnd ?? "");
      const hasDay = !Number.isNaN(dayStart.getTime()) && !Number.isNaN(dayEnd.getTime());
      const dueWhere: Record<string, Prisma.EnquiryWhereInput> = hasDay
        ? {
            late: { nextFollowUpAt: { lt: dayStart } },
            today: { nextFollowUpAt: { gte: dayStart, lt: dayEnd } },
            upcoming: { nextFollowUpAt: { gte: dayEnd } },
          }
        : {};
      const due = request.query.due;
      const where: Prisma.EnquiryWhereInput = due && dueWhere[due] ? { ...stageWhere, ...dueWhere[due] } : stageWhere;
      // How many of this stage sit in each due bucket, for the filter tabs.
      const dueCounts = hasDay
        ? Object.fromEntries(
            await Promise.all(
              Object.entries(dueWhere).map(async ([key, extra]) => [key, await prisma.enquiry.count({ where: { ...stageWhere, ...extra } })])
            )
          )
        : undefined;

      const [items, totalCount, grouped] = await Promise.all([
        prisma.enquiry.findMany({
          where,
          orderBy:
            request.query.sort === "due"
              ? [{ nextFollowUpAt: { sort: "asc", nulls: "last" } }, { id: "asc" }]
              : [{ createdAt: "desc" }, { id: "asc" }],
          skip: (page - 1) * pageSize,
          take: pageSize,
          include: { owner: { select: { id: true, fullName: true } } },
        }),
        prisma.enquiry.count({ where }),
        // Counts per stage for the filter chips, ignoring the stage filter itself.
        prisma.enquiry.groupBy({ by: ["status"], where: baseWhere, _count: { _all: true } }),
      ]);
      const stageCounts: Record<string, number> = {};
      for (const row of grouped) stageCounts[row.status] = row._count._all;

      return {
        data: items,
        meta: { page, pageSize, totalCount, stageCounts, dueCounts },
      };
    }
  );

  app.post<{ Body: CreateEnquiryBody }>(
    "/enquiries",
    { onRequest: scoped(app) },
    async (request, reply) => {
      const body = request.body ?? ({} as CreateEnquiryBody);

      const v = new Validator();
      const contactName = v.personName("contactName", body.contactName, "Contact name");
      const contactPhone = v.phone("contactPhone", body.contactPhone, true, "Contact phone number");
      const contactEmail = v.email("contactEmail", body.contactEmail, false, "Contact email");
      const studentName = v.personName("studentName", body.studentName, "Child's name", true);
      const studentDateOfBirth = v.dateOfBirth("studentDateOfBirth", body.studentDateOfBirth, "Date of birth", 0, false);
      const gradeInterest = v.label("gradeInterest", body.gradeInterest, "Class", true, 60);
      const referredBy = body.source === "referral" ? v.label("referredBy", body.referredBy, "Referred by", false, 80) : undefined;
      if (!body.source) v.fail("source", "Choose how they reached you");
      else if (!VALID_SOURCES.includes(body.source)) v.fail("source", `Source must be one of ${VALID_SOURCES.join(", ")}`);
      const nextFollowUpParsed = parseDateTime(body.nextFollowUpAt);
      if (nextFollowUpParsed === "invalid") v.fail("nextFollowUpAt", "Next call date is not valid");
      const siblingsInput = Array.isArray(body.siblings) ? body.siblings : [];
      if (siblingsInput.length > MAX_SIBLINGS) v.fail("siblings", `Add at most ${MAX_SIBLINGS} more children at once`);
      const siblings: { studentName: string; gradeInterest: string }[] = [];
      siblingsInput.slice(0, MAX_SIBLINGS).forEach((sibling, index) => {
        const name = v.personName(`siblings.${index}.studentName`, sibling?.studentName, "Child's name", true);
        const grade = v.label(`siblings.${index}.gradeInterest`, sibling?.gradeInterest, "Class", true, 60);
        if (name && grade) siblings.push({ studentName: name, gradeInterest: grade });
      });
      if (v.hasErrors || !contactName || !contactPhone || !studentName) return v.reject(reply);

      const ownerUserId = body.ownerUserId ?? request.user.sub;
      if (body.ownerUserId && !(await isAssignableStaff(request.schoolId, body.ownerUserId))) {
        return reply.code(400).send({
          data: null,
          error: { code: "validation_error", message: "Choose someone from your admissions team" },
        });
      }

      const academicYearId = await resolveAcademicYearId(request.schoolId, body.academicYearId);
      if (!academicYearId) {
        return reply.code(400).send({
          data: null,
          error: {
            code: "academic_year_required",
            message: body.academicYearId
              ? "The selected academic year does not belong to this school"
              : "Set a current academic year before creating enquiries",
          },
        });
      }

      if (body.familyId) {
        const family = await prisma.family.findFirst({ where: { id: body.familyId, schoolId: request.schoolId } });
        if (!family) {
          return reply.code(400).send({
            data: null,
            error: { code: "validation_error", message: "familyId must belong to this school" },
          });
        }
      }

      if (body.guardianRelationOther !== undefined && body.guardianRelationOther.trim().length > 60) {
        return reply.code(400).send({
          data: null,
          error: { code: "validation_error", message: "Relationship must be 60 characters or fewer" },
        });
      }

      if (body.guardianRelation && !VALID_GUARDIAN_RELATIONS.includes(body.guardianRelation)) {
        return reply.code(400).send({
          data: null,
          error: { code: "validation_error", message: `guardianRelation must be one of ${VALID_GUARDIAN_RELATIONS.join(", ")}` },
        });
      }

      if (body.formResponses) {
        const intakeFields = await activeFormFields(request.schoolId, "enquiry_intake");
        const validationError = validateFormResponses(body.formResponses, intakeFields, "new");
        if (validationError) {
          return reply.code(400).send({ data: null, error: { code: "validation_error", message: validationError } });
        }
      }

      const nextFollowUpAt = nextFollowUpParsed instanceof Date ? nextFollowUpParsed : new Date();
      const shared = {
        schoolId: request.schoolId,
        academicYearId,
        contactName,
        contactPhone,
        contactEmail,
        source: body.source,
        referredBy: referredBy ?? null,
        ownerUserId,
        consentCaptured: body.consentCaptured ?? false,
        guardianRelation: body.guardianRelation,
        guardianRelationOther: body.guardianRelation === "other" ? body.guardianRelationOther?.trim() || null : null,
        nextFollowUpAt,
        status: "new",
      };

      const { enquiry, siblingIds } = await prisma.$transaction(async (tx) => {
        // Several children in one go are one family.
        let familyId = body.familyId ?? null;
        if (!familyId && siblings.length > 0) {
          const family = await tx.family.create({
            data: { schoolId: request.schoolId, primaryContactName: contactName, primaryContactPhone: contactPhone },
          });
          familyId = family.id;
        }

        const main = await tx.enquiry.create({
          data: {
            ...shared,
            familyId,
            gradeInterest,
            studentName,
            studentDateOfBirth,
            formResponses: body.formResponses as Prisma.InputJsonValue | undefined,
          },
        });
        await tx.enquiryStageHistory.create({
          data: { enquiryId: main.id, fromStatus: null, toStatus: "new", changedByUserId: request.user.sub },
        });

        const ids: string[] = [];
        for (const sibling of siblings) {
          const created = await tx.enquiry.create({
            data: { ...shared, familyId, gradeInterest: sibling.gradeInterest, studentName: sibling.studentName },
          });
          await tx.enquiryStageHistory.create({
            data: { enquiryId: created.id, fromStatus: null, toStatus: "new", changedByUserId: request.user.sub },
          });
          ids.push(created.id);
        }
        return { enquiry: main, siblingIds: ids };
      });

      const possibleDuplicates = (await findPossibleDuplicates(request.schoolId, enquiry.contactPhone, enquiry.id)).filter(
        (d) => !siblingIds.includes(d.id)
      );

      return reply.code(201).send({ data: enquiry, meta: { possibleDuplicates, siblingIds } });
    }
  );

  app.post<{ Body: { rows: CreateEnquiryBody[] } }>(
    "/enquiries/bulk",
    { onRequest: scoped(app) },
    async (request, reply) => {
      const rows = request.body?.rows;
      if (!Array.isArray(rows) || rows.length === 0) {
        return reply.code(400).send({
          data: null,
          error: { code: "validation_error", message: "rows must be a non-empty array" },
        });
      }
      if (rows.length > 500) {
        return reply.code(400).send({
          data: null,
          error: { code: "validation_error", message: "A single bulk upload is capped at 500 rows" },
        });
      }

      const errors: { row: number; message: string }[] = [];
      let createdCount = 0;
      const defaultAcademicYearId = await resolveAcademicYearId(request.schoolId);
      if (!defaultAcademicYearId) {
        return reply.code(400).send({
          data: null,
          error: { code: "academic_year_required", message: "Set a current academic year before importing enquiries" },
        });
      }

      for (let i = 0; i < rows.length; i++) {
        const row = rows[i] ?? ({} as CreateEnquiryBody);
        const rowNumber = i + 1;

        const rv = new Validator();
        const rowName = rv.personName("contactName", row.contactName, "Contact name");
        const rowPhone = rv.phone("contactPhone", row.contactPhone, true, "Contact phone number");
        const rowEmail = rv.email("contactEmail", row.contactEmail, false, "Contact email");
        const rowGrade = rv.label("gradeInterest", row.gradeInterest, "Grade of interest", true, 60);
        if (!row.source) rv.fail("source", "Source is required");
        else if (!VALID_SOURCES.includes(row.source)) rv.fail("source", `Source must be one of ${VALID_SOURCES.join(", ")}`);
        if (rv.hasErrors || !rowName || !rowPhone) {
          errors.push({ row: rowNumber, message: Object.values(rv.errors).join("; ") });
          continue;
        }
        const academicYearId = row.academicYearId
          ? await resolveAcademicYearId(request.schoolId, row.academicYearId)
          : defaultAcademicYearId;
        if (!academicYearId) {
          errors.push({ row: rowNumber, message: "academicYearId must belong to this school" });
          continue;
        }

        const enquiry = await prisma.enquiry.create({
          data: {
            schoolId: request.schoolId,
            academicYearId,
            contactName: rowName,
            contactPhone: rowPhone,
            contactEmail: rowEmail,
            source: row.source,
            gradeInterest: rowGrade,
            ownerUserId: row.ownerUserId ?? request.user.sub,
            consentCaptured: row.consentCaptured ?? false,
            nextFollowUpAt: new Date(),
            status: "new",
          },
        });
        await prisma.enquiryStageHistory.create({
          data: { enquiryId: enquiry.id, fromStatus: null, toStatus: "new", changedByUserId: request.user.sub },
        });
        createdCount += 1;
      }

      return reply.code(201).send({ data: { createdCount, errors }, meta: {} });
    }
  );

  app.get<{ Params: { id: string } }>(
    "/enquiries/:id",
    { onRequest: scoped(app) },
    async (request, reply) => {
      const enquiry = await prisma.enquiry.findFirst({
        where: { id: request.params.id, schoolId: request.schoolId },
        include: {
          stageHistory: { orderBy: { changedAt: "asc" }, include: { changedBy: { select: { fullName: true } } } },
          notes: { orderBy: { createdAt: "desc" }, include: { author: { select: { fullName: true } } } },
          followUpTasks: { orderBy: { createdAt: "asc" }, include: { assignedTo: { select: { fullName: true } } } },
          callLogs: { orderBy: { createdAt: "desc" }, include: { user: { select: { fullName: true } } } },
          studentStub: { select: { id: true } },
          owner: { select: { id: true, fullName: true } },
          family: { include: { enquiries: { where: { duplicateOfEnquiryId: null }, select: { id: true, studentName: true, gradeInterest: true, status: true } } } },
        },
      });

      if (!enquiry) {
        return reply.code(404).send({
          data: null,
          error: { code: "not_found", message: "Enquiry not found" },
        });
      }

      // 404 (not 403) for a lead a counsellor/teacher doesn't own, so existence
      // isn't leaked to someone who shouldn't see it at all.
      if ((await isOwnershipRestricted(request.user)) && enquiry.ownerUserId !== request.user.sub) {
        return reply.code(404).send({
          data: null,
          error: { code: "not_found", message: "Enquiry not found" },
        });
      }

      const possibleDuplicates = enquiry.duplicateOfEnquiryId
        ? []
        : await findPossibleDuplicates(request.schoolId, enquiry.contactPhone, enquiry.id);

      const activity = buildActivityFeed(enquiry);

      const currentStage = await prisma.pipelineStage.findFirst({
        where: { schoolId: request.schoolId, key: enquiry.status },
        select: { key: true, label: true, order: true, isTerminal: true, isConverted: true },
      });

      const pipeline = {
        status: enquiry.status,
        stage: currentStage ?? null,
      };

      const followUpSummary = {
        total: enquiry.followUpTasks.length,
        pending: enquiry.followUpTasks.filter((t) => t.status === "pending").length,
        sent: enquiry.followUpTasks.filter((t) => t.status === "sent").length,
        overdue: enquiry.followUpTasks.filter((t) => t.status === "pending" && t.dueAt < new Date()).length,
      };

      const admissionDetailFields = await activeFormFields(request.schoolId, "admission_detail");
      const admissionSummary = {
        // Always unlocked: admission-detail prep is meant to happen
        // progressively from the first walk-in, not gated behind reaching
        // Application - the actual stage-progression gate is the
        // missingRequiredAdmissionFields check on the status PATCH itself.
        // Gating this screen behind ADMISSION_UNLOCKED_STATUSES would create
        // a deadlock: you couldn't fill the fields needed to reach
        // Application without first being at Application.
        unlocked: true,
        confirmed: enquiry.studentStub !== null,
        studentStubId: enquiry.studentStub?.id ?? null,
        startedAt: enquiry.admissionStartedAt,
        completedAt: enquiry.admissionCompletedAt,
        completionPercent: admissionCompletionPercent(
          enquiry.admissionDraft as Record<string, unknown> | null,
          admissionDetailFields.filter((f) => f.isRequired)
        ),
      };

      return { data: { ...enquiry, activity, pipeline, followUpSummary, admissionSummary }, meta: { possibleDuplicates } };
    }
  );

  app.patch<{ Params: { id: string }; Body: UpdateEnquiryBody }>(
    "/enquiries/:id",
    { onRequest: scoped(app) },
    async (request, reply) => {
      const existing = await prisma.enquiry.findFirst({
        where: { id: request.params.id, schoolId: request.schoolId },
        include: { studentStub: { select: { id: true } } },
      });

      if (!existing || ((await isOwnershipRestricted(request.user)) && existing.ownerUserId !== request.user.sub)) {
        return reply.code(404).send({
          data: null,
          error: { code: "not_found", message: "Enquiry not found" },
        });
      }

      const body = request.body ?? {};

      const nextFollowUpParsed = parseDateTime(body.nextFollowUpAt);
      const visitAtParsed = parseDateTime(body.visitAt);
      if (nextFollowUpParsed === "invalid" || visitAtParsed === "invalid") {
        return reply.code(400).send({ data: null, error: { code: "validation_error", message: "Date is not valid" } });
      }
      if (body.interestLevel != null && !INTEREST_LEVELS.includes(body.interestLevel)) {
        return reply.code(400).send({ data: null, error: { code: "validation_error", message: `interestLevel must be one of ${INTEREST_LEVELS.join(", ")}` } });
      }
      if (body.ownerUserId !== undefined && body.ownerUserId !== existing.ownerUserId) {
        if (!(await canChangeEnquiryStatus(request.user, existing.ownerUserId))) {
          return reply.code(403).send({ data: null, error: { code: "forbidden", message: "Only the assigned owner or an admissions administrator can reassign this lead" } });
        }
        if (!(await isAssignableStaff(request.schoolId, body.ownerUserId))) {
          return reply.code(400).send({ data: null, error: { code: "validation_error", message: "Choose someone from your admissions team" } });
        }
      }

      const v = new Validator();
      const patchName = body.contactName !== undefined ? v.personName("contactName", body.contactName, "Contact name") : undefined;
      const patchPhone = body.contactPhone !== undefined ? v.phone("contactPhone", body.contactPhone, true, "Contact phone number") : undefined;
      // Clearing the email (empty string) is allowed; anything else must be valid.
      const patchEmail = body.contactEmail !== undefined ? (v.email("contactEmail", body.contactEmail, false, "Contact email") ?? null) : undefined;
      const patchStudentName = body.studentName !== undefined ? v.personName("studentName", body.studentName, "Student name", false) : undefined;
      const patchStudentDob = body.studentDateOfBirth ? v.dateOfBirth("studentDateOfBirth", body.studentDateOfBirth, "Date of birth", 0, false) : undefined;
      const patchGrade = body.gradeInterest !== undefined ? v.label("gradeInterest", body.gradeInterest, "Grade of interest", true, 60) : undefined;
      if (body.lostReason !== undefined) v.note("lostReason", body.lostReason, "Lost reason", { max: 500 });
      if (v.hasErrors) return v.reject(reply);

      if (body.status !== undefined) {
        const validStatuses = await validStatusKeys(request.schoolId);
        if (!validStatuses.has(body.status)) {
          return reply.code(400).send({
            data: null,
            error: { code: "validation_error", message: `status must be one of ${[...validStatuses].join(", ")}` },
          });
        }
      }

      const statusChanged = body.status !== undefined && body.status !== existing.status;
      if (statusChanged && !(await canChangeEnquiryStatus(request.user, existing.ownerUserId))) {
        return reply.code(403).send({
          data: null,
          error: { code: "forbidden", message: "Only the assigned owner or an admissions administrator can change this lead's stage" },
        });
      }

      if (body.status === "lost" && !body.lostReason && !existing.lostReason) {
        return reply.code(400).send({
          data: null,
          error: { code: "validation_error", message: "lostReason is required when status is lost" },
        });
      }

      // Stage guards. Moves are otherwise free (forward, back, reopen), but the
      // two "done" stages have one way in each.
      if (statusChanged && existing.status === "enrolled") {
        return reply.code(400).send({ data: null, error: { code: "validation_error", message: "This child has already joined the school" } });
      }
      if (statusChanged && body.status === "enrolled") {
        return reply.code(400).send({ data: null, error: { code: "validation_error", message: "Use \"Confirm joining\" to finish the admission" } });
      }
      if (statusChanged && body.status === "admitted" && existing.status !== "application") {
        return reply.code(400).send({ data: null, error: { code: "validation_error", message: "Submit the application before offering a seat" } });
      }

      if (body.feePlanId !== undefined && body.feePlanId !== null) {
        const feePlan = await prisma.feePlan.findFirst({ where: { id: body.feePlanId, schoolId: request.schoolId, academicYearId: existing.academicYearId, isActive: true } });
        if (!feePlan) return reply.code(400).send({ data: null, error: { code: "validation_error", message: "feePlanId must be an active plan for this enquiry's academic year" } });
      }

      // PATCH doesn't accept admissionDraft fields (only /admission-draft
      // does - see UpdateEnquiryBody), so no merge is needed here: check
      // against the draft as already persisted.
      if (body.status !== undefined) {
        const missingFields = await missingRequiredAdmissionFields(
          request.schoolId,
          body.status,
          existing.admissionDraft as Record<string, unknown> | null
        );
        if (missingFields.length > 0) {
          return reply.code(400).send({
            data: null,
            error: {
              code: "validation_error",
              message: `Cannot move to this stage - required admission fields are missing: ${missingFields.map((f) => f.label).join(", ")}`,
            },
          });
        }
      }

      if (body.guardianRelationOther !== undefined && body.guardianRelationOther.trim().length > 60) {
        return reply.code(400).send({
          data: null,
          error: { code: "validation_error", message: "Relationship must be 60 characters or fewer" },
        });
      }

      if (body.guardianRelation && !VALID_GUARDIAN_RELATIONS.includes(body.guardianRelation)) {
        return reply.code(400).send({
          data: null,
          error: { code: "validation_error", message: `guardianRelation must be one of ${VALID_GUARDIAN_RELATIONS.join(", ")}` },
        });
      }

      let mergedFormResponses: Record<string, unknown> | undefined;
      if (body.formResponses) {
        const intakeFields = await activeFormFields(request.schoolId, "enquiry_intake");
        const validationError = validateFormResponses(body.formResponses, intakeFields, "new");
        if (validationError) {
          return reply.code(400).send({ data: null, error: { code: "validation_error", message: validationError } });
        }
        const existingResponses = (existing.formResponses as Record<string, unknown> | null) ?? {};
        mergedFormResponses = { ...existingResponses, ...body.formResponses };
      }

      // Keep the next-call date consistent with the stage: closed leads have
      // none, a lead coming back from Lost needs one straight away.
      let nextFollowUpAt: Date | null | undefined = nextFollowUpParsed as Date | null | undefined;
      let lostReasonPatch: string | null | undefined = body.lostReason;
      if (statusChanged && body.status && CLOSED_STATUSES.includes(body.status)) {
        nextFollowUpAt = null;
      } else if (statusChanged && existing.status === "lost") {
        nextFollowUpAt = nextFollowUpAt ?? new Date();
        lostReasonPatch = null;
      } else if (statusChanged && nextFollowUpAt === undefined && !existing.nextFollowUpAt) {
        nextFollowUpAt = new Date();
      }
      const referredByPatch = body.referredBy !== undefined ? body.referredBy.trim().slice(0, 80) || null : undefined;

      const updated = await prisma.enquiry.update({
        where: { id: existing.id },
        data: {
          nextFollowUpAt,
          visitAt: visitAtParsed as Date | null | undefined,
          interestLevel: body.interestLevel,
          referredBy: referredByPatch,
          contactName: patchName,
          contactPhone: patchPhone,
          contactEmail: patchEmail,
          source: body.source,
          gradeInterest: patchGrade,
          ownerUserId: body.ownerUserId,
          consentCaptured: body.consentCaptured,
          status: body.status,
          lostReason: lostReasonPatch,
          studentName: patchStudentName,
          studentDateOfBirth: patchStudentDob,
          guardianRelation: body.guardianRelation,
          guardianRelationOther:
            body.guardianRelation === undefined && body.guardianRelationOther === undefined
              ? undefined
              : body.guardianRelation && body.guardianRelation !== "other"
                ? null
                : body.guardianRelationOther?.trim() || null,
          feePlanId: body.feePlanId,
          formResponses: mergedFormResponses as Prisma.InputJsonValue | undefined,
        },
      });

      if (statusChanged) {
        await prisma.enquiryStageHistory.create({
          data: {
            enquiryId: existing.id,
            fromStatus: existing.status,
            toStatus: updated.status,
            changedByUserId: request.user.sub,
          },
        });
      }

      return { data: updated, meta: {} };
    }
  );

  app.post<{ Params: { id: string }; Body: CreateNoteBody }>(
    "/enquiries/:id/notes",
    { onRequest: scoped(app) },
    async (request, reply) => {
      const nv = new Validator();
      const body = nv.note("body", request.body?.body, "Note", { required: true, max: 2000 });
      const type = request.body?.type ?? "lead_note";
      if (nv.hasErrors || !body) return nv.reject(reply);

      if (!VALID_NOTE_TYPES.includes(type)) {
        return reply.code(400).send({
          data: null,
          error: { code: "validation_error", message: `type must be one of ${VALID_NOTE_TYPES.join(", ")}` },
        });
      }

      const enquiry = await prisma.enquiry.findFirst({
        where: { id: request.params.id, schoolId: request.schoolId },
      });

      if (!enquiry) {
        return reply.code(404).send({
          data: null,
          error: { code: "not_found", message: "Enquiry not found" },
        });
      }

      const note = await prisma.enquiryNote.create({
        data: {
          enquiryId: enquiry.id,
          authorUserId: request.user.sub,
          body,
          type,
        },
        include: { author: { select: { fullName: true } } },
      });

      return reply.code(201).send({ data: note, meta: {} });
    }
  );

  // "Log a call" - the main action. The outcome moves the stage and sets the
  // next call date, so staff never pick a stage by hand.
  app.post<{ Params: { id: string }; Body: CallLogBody }>(
    "/enquiries/:id/calls",
    { onRequest: scoped(app) },
    async (request, reply) => {
      const body = request.body ?? ({} as CallLogBody);
      const v = new Validator();
      if (!CALL_OUTCOMES.includes(body.outcome)) v.fail("outcome", "Choose how the call went");
      const note = v.note("note", body.note, "Note", { max: 1000 });
      const nextParsed = parseDateTime(body.nextFollowUpAt);
      const visitParsed = parseDateTime(body.visitAt);
      if (nextParsed === "invalid") v.fail("nextFollowUpAt", "Next call date is not valid");
      if (visitParsed === "invalid") v.fail("visitAt", "Visit time is not valid");
      if (body.interestLevel != null && !INTEREST_LEVELS.includes(body.interestLevel)) v.fail("interestLevel", "Choose hot, warm or cold");
      const needsNext = body.outcome === "call_back" || body.outcome === "interested";
      if (needsNext && !(nextParsed instanceof Date)) v.fail("nextFollowUpAt", "Choose when to call next");
      if (body.outcome === "visit_booked" && !(visitParsed instanceof Date)) v.fail("visitAt", "Choose the visit date and time");
      const lostReason = body.outcome === "not_joining" ? v.note("lostReason", body.lostReason, "Reason", { required: true, max: 500 }) : undefined;
      if (v.hasErrors) return v.reject(reply);

      const enquiry = await prisma.enquiry.findFirst({ where: { id: request.params.id, schoolId: request.schoolId } });
      if (!enquiry || ((await isOwnershipRestricted(request.user)) && enquiry.ownerUserId !== request.user.sub)) {
        return reply.code(404).send({ data: null, error: { code: "not_found", message: "Enquiry not found" } });
      }
      if (!(await canChangeEnquiryStatus(request.user, enquiry.ownerUserId))) {
        return reply.code(403).send({ data: null, error: { code: "forbidden", message: "Only the assigned owner or an admissions administrator can update this lead" } });
      }
      if (CLOSED_STATUSES.includes(enquiry.status)) {
        return reply.code(400).send({ data: null, error: { code: "validation_error", message: enquiry.status === "lost" ? "Reopen this enquiry first" : "This child has already joined" } });
      }

      const orders = await stageOrderMap(request.schoolId);
      const now = new Date();
      let status = enquiry.status;
      let nextFollowUpAt: Date | null;
      const extra: Prisma.EnquiryUpdateInput = {};
      switch (body.outcome) {
        case "no_answer":
          nextFollowUpAt = nextParsed instanceof Date ? nextParsed : new Date(now.getTime() + DAY_MS);
          break;
        case "call_back":
        case "interested":
          status = forwardTo(orders, status, "contacted");
          nextFollowUpAt = nextParsed as Date;
          break;
        case "visit_booked":
          status = forwardTo(orders, status, "visit_scheduled");
          nextFollowUpAt = visitParsed as Date;
          extra.visitAt = visitParsed as Date;
          extra.visitedAt = null;
          break;
        default: // not_joining
          status = "lost";
          nextFollowUpAt = null;
          extra.lostReason = lostReason;
      }

      const updated = await prisma.$transaction(async (tx) => {
        await tx.enquiryCallLog.create({
          data: { enquiryId: enquiry.id, userId: request.user.sub, outcome: body.outcome, note: note ?? null, nextFollowUpAt },
        });
        if (status !== enquiry.status) {
          await tx.enquiryStageHistory.create({
            data: { enquiryId: enquiry.id, fromStatus: enquiry.status, toStatus: status, changedByUserId: request.user.sub },
          });
        }
        return tx.enquiry.update({
          where: { id: enquiry.id },
          data: {
            ...extra,
            status,
            nextFollowUpAt,
            ...(body.interestLevel ? { interestLevel: body.interestLevel } : {}),
            ...(body.outcome !== "no_answer" ? { lastContactedAt: now } : {}),
          },
        });
      });

      return reply.code(201).send({ data: updated, meta: {} });
    }
  );

  // After the visit day: did the family come?
  app.post<{ Params: { id: string }; Body: VisitResultBody }>(
    "/enquiries/:id/visit-result",
    { onRequest: scoped(app) },
    async (request, reply) => {
      const body = request.body ?? ({} as VisitResultBody);
      const v = new Validator();
      if (typeof body.attended !== "boolean") v.fail("attended", "Say whether the family came");
      if (body.interestLevel != null && !INTEREST_LEVELS.includes(body.interestLevel)) v.fail("interestLevel", "Choose hot, warm or cold");
      const note = v.note("note", body.note, "Note", { max: 1000 });
      const nextParsed = parseDateTime(body.nextFollowUpAt);
      if (nextParsed === "invalid") v.fail("nextFollowUpAt", "Next call date is not valid");
      if (v.hasErrors) return v.reject(reply);

      const enquiry = await prisma.enquiry.findFirst({ where: { id: request.params.id, schoolId: request.schoolId } });
      if (!enquiry || ((await isOwnershipRestricted(request.user)) && enquiry.ownerUserId !== request.user.sub)) {
        return reply.code(404).send({ data: null, error: { code: "not_found", message: "Enquiry not found" } });
      }
      if (!(await canChangeEnquiryStatus(request.user, enquiry.ownerUserId))) {
        return reply.code(403).send({ data: null, error: { code: "forbidden", message: "Only the assigned owner or an admissions administrator can update this lead" } });
      }
      if (CLOSED_STATUSES.includes(enquiry.status)) {
        return reply.code(400).send({ data: null, error: { code: "validation_error", message: "This enquiry is closed" } });
      }

      const orders = await stageOrderMap(request.schoolId);
      const now = new Date();
      const status = forwardTo(orders, enquiry.status, "visit_scheduled");
      const noteBody = body.attended
        ? `Visited the school.${note ? ` ${note}` : ""}`
        : `Didn't come for the visit.${note ? ` ${note}` : ""}`;

      const updated = await prisma.$transaction(async (tx) => {
        await tx.enquiryNote.create({ data: { enquiryId: enquiry.id, authorUserId: request.user.sub, body: noteBody, type: "lead_note" } });
        if (status !== enquiry.status) {
          await tx.enquiryStageHistory.create({
            data: { enquiryId: enquiry.id, fromStatus: enquiry.status, toStatus: status, changedByUserId: request.user.sub },
          });
        }
        return tx.enquiry.update({
          where: { id: enquiry.id },
          data: body.attended
            ? {
                status,
                visitedAt: now,
                lastContactedAt: now,
                nextFollowUpAt: nextParsed instanceof Date ? nextParsed : new Date(now.getTime() + DAY_MS),
                ...(body.interestLevel ? { interestLevel: body.interestLevel } : {}),
              }
            : // No-show: clear the visit and put a call to rebook on today's list.
              { status, visitAt: null, nextFollowUpAt: nextParsed instanceof Date ? nextParsed : now },
        });
      });

      return { data: updated, meta: {} };
    }
  );

  app.post<{ Params: { id: string }; Body: MergeBody }>(
    "/enquiries/:id/merge",
    { onRequest: scoped(app) },
    async (request, reply) => {
      const sourceEnquiryId = request.body?.sourceEnquiryId;

      if (!sourceEnquiryId) {
        return reply.code(400).send({
          data: null,
          error: { code: "validation_error", message: "sourceEnquiryId is required" },
        });
      }

      if (sourceEnquiryId === request.params.id) {
        return reply.code(400).send({
          data: null,
          error: { code: "validation_error", message: "An enquiry cannot be merged into itself" },
        });
      }

      const [target, source] = await Promise.all([
        prisma.enquiry.findFirst({ where: { id: request.params.id, schoolId: request.schoolId } }),
        prisma.enquiry.findFirst({ where: { id: sourceEnquiryId, schoolId: request.schoolId } }),
      ]);

      if (!target || !source) {
        return reply.code(404).send({
          data: null,
          error: { code: "not_found", message: "Enquiry not found" },
        });
      }

      if (target.duplicateOfEnquiryId) {
        return reply.code(400).send({
          data: null,
          error: { code: "validation_error", message: "Cannot merge into an enquiry that is itself already merged" },
        });
      }

      if (source.duplicateOfEnquiryId) {
        return reply.code(400).send({
          data: null,
          error: { code: "validation_error", message: "Source enquiry is already merged" },
        });
      }

      const updatedSource = await prisma.enquiry.update({
        where: { id: source.id },
        data: { duplicateOfEnquiryId: target.id },
      });

      return { data: updatedSource, meta: {} };
    }
  );

  app.post<{ Params: { id: string }; Body: LinkFamilyBody }>(
    "/enquiries/:id/link-family",
    { onRequest: scoped(app) },
    async (request, reply) => {
      const { familyId, sourceEnquiryId } = request.body ?? {};
      if ((familyId ? 1 : 0) + (sourceEnquiryId ? 1 : 0) !== 1) {
        return reply.code(400).send({
          data: null,
          error: { code: "validation_error", message: "Provide exactly one of familyId or sourceEnquiryId" },
        });
      }

      if (sourceEnquiryId === request.params.id) {
        return reply.code(400).send({
          data: null,
          error: { code: "validation_error", message: "An enquiry cannot be linked to itself as family" },
        });
      }

      const target = await prisma.enquiry.findFirst({ where: { id: request.params.id, schoolId: request.schoolId } });
      if (!target) {
        return reply.code(404).send({ data: null, error: { code: "not_found", message: "Enquiry not found" } });
      }

      let resolvedFamilyId = familyId;
      if (sourceEnquiryId) {
        const source = await prisma.enquiry.findFirst({ where: { id: sourceEnquiryId, schoolId: request.schoolId } });
        if (!source) {
          return reply.code(404).send({ data: null, error: { code: "not_found", message: "Source enquiry not found" } });
        }
        if (source.duplicateOfEnquiryId || target.duplicateOfEnquiryId) {
          return reply.code(400).send({
            data: null,
            error: { code: "validation_error", message: "Merged enquiries cannot be linked as a family" },
          });
        }
        const updatedTarget = await prisma.$transaction(async (tx) => {
          const family = source.familyId
            ? await tx.family.findFirst({ where: { id: source.familyId, schoolId: request.schoolId } })
            : await tx.family.create({
                data: {
                  schoolId: request.schoolId,
                  primaryContactName: source.contactName,
                  primaryContactPhone: source.contactPhone,
                },
              });
          if (!family) throw new Error("Family not found");
          resolvedFamilyId = family.id;
          await tx.enquiry.update({ where: { id: source.id }, data: { familyId: family.id } });
          return tx.enquiry.update({ where: { id: target.id }, data: { familyId: family.id } });
        });
        return { data: updatedTarget, meta: {} };
      }

      const family = await prisma.family.findFirst({ where: { id: resolvedFamilyId, schoolId: request.schoolId } });
      if (!family) {
        return reply.code(404).send({ data: null, error: { code: "not_found", message: "Family not found" } });
      }
      const updated = await prisma.enquiry.update({ where: { id: target.id }, data: { familyId: family.id } });
      return { data: updated, meta: {} };
    }
  );

  app.post<{ Params: { id: string } }>(
    "/enquiries/:id/erase",
    { onRequest: [...scoped(app), requireRoles("admin", "leadership")] },
    async (request, reply) => {
      const enquiry = await prisma.enquiry.findFirst({
        where: { id: request.params.id, schoolId: request.schoolId },
        include: { documents: true, studentStub: true },
      });
      if (!enquiry) {
        return reply.code(404).send({ data: null, error: { code: "not_found", message: "Enquiry not found" } });
      }
      if (enquiry.erasedAt) {
        return reply.code(400).send({
          data: null,
          error: { code: "validation_error", message: "This enquiry has already been erased" },
        });
      }

      for (const doc of enquiry.documents) {
        await storage.remove(doc.fileLocation);
      }
      await prisma.document.deleteMany({ where: { enquiryId: enquiry.id } });
      await prisma.enquiryNote.updateMany({ where: { enquiryId: enquiry.id }, data: { body: "[redacted]" } });

      if (enquiry.studentStub) {
        await prisma.studentStub.update({
          where: { id: enquiry.studentStub.id },
          data: { fullName: "Redacted", guardianName: "Redacted", guardianContact: "REDACTED" },
        });
      }

      const updated = await prisma.enquiry.update({
        where: { id: enquiry.id },
        data: {
          contactName: "Redacted",
          contactPhone: "REDACTED",
          contactEmail: null,
          erasedAt: new Date(),
        },
      });

      return { data: updated, meta: {} };
    }
  );

  app.get<{ Params: { id: string } }>(
    "/enquiries/:id/admission",
    { onRequest: scoped(app) },
    async (request, reply) => {
      const enquiry = await prisma.enquiry.findFirst({
        where: { id: request.params.id, schoolId: request.schoolId },
        include: { studentStub: true },
      });

      if (!enquiry) {
        return reply.code(404).send({ data: null, error: { code: "not_found", message: "Enquiry not found" } });
      }

      const draft = enquiry.admissionDraft as Record<string, unknown> | null;
      const admissionDetailFields = await activeFormFields(request.schoolId, "admission_detail");

      return {
        data: {
          // See the matching comment on GET /enquiries/:id's admissionSummary
          // - always unlocked, prep can start any time.
          unlocked: true,
          confirmed: enquiry.studentStub !== null,
          draft,
          studentStub: enquiry.studentStub,
          startedAt: enquiry.admissionStartedAt,
          completedAt: enquiry.admissionCompletedAt,
          completionPercent: admissionCompletionPercent(draft, admissionDetailFields.filter((f) => f.isRequired)),
          fields: admissionDetailFields,
        },
        meta: {},
      };
    }
  );

  app.patch<{ Params: { id: string }; Body: AdmissionDraftBody & { [key: string]: unknown } }>(
    "/enquiries/:id/admission-draft",
    { onRequest: scoped(app) },
    async (request, reply) => {
      const enquiry = await prisma.enquiry.findFirst({
        where: { id: request.params.id, schoolId: request.schoolId },
        include: { studentStub: { select: { id: true } } },
      });

      if (!enquiry) {
        return reply.code(404).send({ data: null, error: { code: "not_found", message: "Enquiry not found" } });
      }

      if (enquiry.studentStub) {
        return reply.code(400).send({
          data: null,
          error: { code: "validation_error", message: "Admission is already confirmed for this enquiry" },
        });
      }

      const body = request.body ?? ({} as AdmissionDraftBody & { [key: string]: unknown });
      const admissionDetailFields = await activeFormFields(request.schoolId, "admission_detail");

      // Only the NEW dynamic keys (anything beyond the fixed AdmissionDraftBody
      // fields) are validated against the FormField set - the fixed fields stay
      // accepted as before.
      const dynamicKeys = Object.keys(body).filter((k) => !ADMISSION_DRAFT_FIXED_KEYS.has(k));
      const dynamicResponses: Record<string, unknown> = {};
      for (const key of dynamicKeys) dynamicResponses[key] = body[key];

      const validationError = validateUnknownKeys(dynamicResponses, admissionDetailFields);
      if (validationError) {
        return reply.code(400).send({ data: null, error: { code: "validation_error", message: validationError } });
      }

      const existingDraft = (enquiry.admissionDraft as Record<string, unknown> | null) ?? {};
      const mergedDraft = { ...existingDraft, ...body };

      const updated = await prisma.enquiry.update({
        where: { id: enquiry.id },
        data: {
          admissionDraft: mergedDraft as Prisma.InputJsonValue,
          admissionStartedAt: enquiry.admissionStartedAt ?? new Date(),
        },
      });

      return {
        data: {
          draft: updated.admissionDraft,
          startedAt: updated.admissionStartedAt,
          completionPercent: admissionCompletionPercent(
            updated.admissionDraft as Record<string, unknown> | null,
            admissionDetailFields.filter((f) => f.isRequired)
          ),
        },
        meta: {},
      };
    }
  );

  app.delete<{ Params: { id: string } }>(
    "/enquiries/:id",
    { onRequest: [...scoped(app), requireRoles("admin", "leadership")] },
    async (request, reply) => {
      const enquiry = await prisma.enquiry.findFirst({
        where: { id: request.params.id, schoolId: request.schoolId },
        include: { studentStub: { select: { id: true } }, documents: true, duplicates: { select: { id: true } } },
      });

      if (!enquiry) {
        return reply.code(404).send({ data: null, error: { code: "not_found", message: "Enquiry not found" } });
      }

      if (enquiry.studentStub) {
        return reply.code(400).send({
          data: null,
          error: { code: "validation_error", message: "Cannot delete an enquiry that has already been admitted" },
        });
      }

      if (enquiry.duplicates.length > 0) {
        return reply.code(400).send({
          data: null,
          error: { code: "validation_error", message: "Cannot delete a lead that other enquiries were merged into" },
        });
      }

      for (const doc of enquiry.documents) {
        await storage.remove(doc.fileLocation);
      }
      if (enquiry.photoLocation) {
        await storage.remove(enquiry.photoLocation);
      }

      await prisma.$transaction([
        prisma.document.deleteMany({ where: { enquiryId: enquiry.id } }),
        prisma.enquiryNote.deleteMany({ where: { enquiryId: enquiry.id } }),
        prisma.followUpTask.deleteMany({ where: { enquiryId: enquiry.id } }),
        prisma.enquiryCallLog.deleteMany({ where: { enquiryId: enquiry.id } }),
        prisma.interviewRecord.deleteMany({ where: { enquiryId: enquiry.id } }),
        prisma.enquiryApproval.deleteMany({ where: { enquiryId: enquiry.id } }),
        prisma.enquiryStageHistory.deleteMany({ where: { enquiryId: enquiry.id } }),
        prisma.enquiry.delete({ where: { id: enquiry.id } }),
      ]);

      return { data: { id: enquiry.id }, meta: {} };
    }
  );

  app.post<{ Params: { id: string }; Body: ConfirmAdmissionBody }>(
    "/enquiries/:id/confirm-admission",
    { onRequest: scoped(app) },
    async (request, reply) => {
      const body = request.body ?? ({} as ConfirmAdmissionBody);

      const enquiry = await prisma.enquiry.findFirst({
        where: { id: request.params.id, schoolId: request.schoolId },
        include: { studentStub: true },
      });

      const dobInput = body.dateOfBirth ?? (enquiry?.studentDateOfBirth ? enquiry.studentDateOfBirth.toISOString().slice(0, 10) : undefined);

      // fullName / guardian fields fall back to the enquiry's own values below,
      // so they are only validated when the caller sends them.
      const cv = new Validator();
      const confirmName = body.fullName ? cv.personName("fullName", body.fullName, "Student name") : undefined;
      const confirmDob = cv.dateOfBirth("dateOfBirth", dobInput, "Date of birth", 0);
      const confirmGuardian = body.guardianName ? cv.personName("guardianName", body.guardianName, "Guardian name") : undefined;
      const confirmContact = body.guardianContact ? cv.phone("guardianContact", body.guardianContact, true, "Guardian phone number") : undefined;
      const confirmEmail = body.email ? cv.email("email", body.email, false, "Student email") : undefined;
      const confirmAdmissionDate = cv.date("admissionDate", body.admissionDate, "Admission date");
      cv.dateNotBefore("admissionDate", confirmAdmissionDate, confirmDob, "Admission date", "the date of birth");
      if (!body.classSectionId) cv.fail("classSectionId", "Choose a class");
      if (cv.hasErrors || !confirmDob || !body.classSectionId || !confirmAdmissionDate) return cv.reject(reply);

      if (!enquiry) {
        return reply.code(404).send({ data: null, error: { code: "not_found", message: "Enquiry not found" } });
      }

      if (enquiry.duplicateOfEnquiryId) {
        return reply.code(400).send({
          data: null,
          error: { code: "validation_error", message: "Cannot confirm admission for a merged/duplicate enquiry" },
        });
      }

      if (!(await canChangeEnquiryStatus(request.user, enquiry.ownerUserId))) {
        return reply.code(403).send({
          data: null,
          error: { code: "forbidden", message: "Only the assigned owner or an admissions administrator can confirm admission" },
        });
      }

      if (enquiry.studentStub) {
        return reply.code(400).send({
          data: null,
          error: { code: "validation_error", message: "This enquiry has already been admitted" },
        });
      }

      // The client's flow treats Application as a real, distinct CRM stage
      // ("the move happens as and when the application status is updated,
      // same as in any CRM tool") - confirm-admission must not be usable to
      // jump an enquiry straight from an earlier status (e.g. New) to
      // Admitted, skipping Contacted/Visit/Application entirely.
      // Joining needs a submitted application (Applied) or a seat offer (Offered).
      if (enquiry.status !== "application" && enquiry.status !== "admitted") {
        return reply.code(400).send({
          data: null,
          error: { code: "validation_error", message: "Submit the application before confirming joining" },
        });
      }

      // Belt-and-braces: also re-check required admission fields here, since
      // this is what actually creates the StudentStub (Docs/Dev/GrowthEngine_Rebuild_Plan.md
      // Phase 2), even though the PATCH /enquiries/:id status-change check
      // above should already have enforced this on the way to Application.
      const missingFields = await missingRequiredAdmissionFields(
        request.schoolId,
        "admitted",
        enquiry.admissionDraft as Record<string, unknown> | null
      );
      if (missingFields.length > 0) {
        return reply.code(400).send({
          data: null,
          error: {
            code: "validation_error",
            message: `Cannot confirm admission - required admission fields are missing: ${missingFields.map((f) => f.label).join(", ")}`,
          },
        });
      }

      const classSection = await prisma.classSection.findFirst({
        where: { id: body.classSectionId, academicYear: { schoolId: request.schoolId } },
      });

      if (!classSection) {
        return reply.code(404).send({ data: null, error: { code: "not_found", message: "Class section not found" } });
      }

      const [studentStub] = await prisma.$transaction([
        prisma.studentStub.create({
          data: {
            schoolId: request.schoolId,
            sourceEnquiryId: enquiry.id,
            fullName: confirmName ?? enquiry.studentName ?? enquiry.contactName,
            dateOfBirth: confirmDob,
            classSectionId: classSection.id,
            guardianName: confirmGuardian ?? enquiry.contactName,
            guardianContact: confirmContact ?? enquiry.contactPhone,
            // The student's own sign-in email; optional at admission, the
            // school can add it later from the student's record.
            email: confirmEmail ?? null,
            admissionDate: confirmAdmissionDate,
          },
        }),
        prisma.enquiry.update({
          where: { id: enquiry.id },
          data: {
            admissionStartedAt: enquiry.admissionStartedAt ?? new Date(),
            admissionCompletedAt: new Date(),
            status: "enrolled",
            nextFollowUpAt: null,
          },
        }),
        prisma.enquiryStageHistory.create({
          data: { enquiryId: enquiry.id, fromStatus: enquiry.status, toStatus: "enrolled", changedByUserId: request.user.sub },
        }),
      ]);

      return reply.code(201).send({ data: studentStub, meta: {} });
    }
  );
}
