import type { Prisma } from "@prisma/client";

// Query helpers for GET /students, kept apart from the route so they can be tested.

export type StudentSort = "newest" | "name";

export function parseStudentSort(value: unknown): StudentSort {
  return value === "name" ? "name" : "newest";
}

export function studentOrderBy(sort: StudentSort): Prisma.StudentStubOrderByWithRelationInput[] {
  return sort === "name"
    ? [{ fullName: "asc" }, { admissionDate: "desc" }]
    : [{ admissionDate: "desc" }, { fullName: "asc" }];
}

// Matches the student's name or email, or the guardian's name. Undefined when there is nothing to search for.
export function studentSearchFilter(q: unknown): Prisma.StudentStubWhereInput | undefined {
  const text = typeof q === "string" ? q.trim().slice(0, 80) : "";
  if (!text) return undefined;
  return {
    OR: [
      { fullName: { contains: text, mode: "insensitive" } },
      { guardianName: { contains: text, mode: "insensitive" } },
      { email: { contains: text, mode: "insensitive" } },
    ],
  };
}

export const MAX_BULK_STUDENT_IDS = 200;

// A clean, de-duplicated id list from a request body, or null when it isn't one.
export function parseStudentIds(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_BULK_STUDENT_IDS) return null;
  if (!value.every((v) => typeof v === "string" && v.length > 0 && v.length <= 64)) return null;
  return Array.from(new Set(value as string[]));
}
