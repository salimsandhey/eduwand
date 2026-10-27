import { useCallback, useMemo, useState } from "react";
import { View, Text, TextInput, Pressable, StyleSheet, ScrollView, ActivityIndicator, Alert } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useFocusEffect } from "@react-navigation/native";
import { NativeStackScreenProps } from "@react-navigation/native-stack";
import { Ionicons } from "@expo/vector-icons";
import { RootStackParamList } from "../../navigation/types";
import { useAuth } from "../../context/AuthContext";
import { useToast } from "../../context/ToastContext";
import { describeError } from "../../utils/errorMessage";
import { useTheme } from "../../theme/ThemeContext";
import { Screen } from "../../components/Screen";
import { StudentAvatar } from "../../components/StudentAvatar";
import { api, AssignmentDetail, GradeRecord, QuestionGradeDetail, SubmissionRecord } from "../../api/client";
import { useKeyboardOverlap } from "../../hooks/useKeyboardOverlap";
import { capitalizeFirst } from "../../utils/text";
import { FieldError } from "../../components/FieldError";
import { useFormErrors } from "../../hooks/useForm";
import { rules } from "../../utils/validation";

type Props = NativeStackScreenProps<RootStackParamList, "GradingReview">;
type Filter = "all" | "needs_review" | "graded";
type Sort = "newest" | "oldest";

const AVATAR_SIZE = 38;

const formatMarks = (n: number) => String(Math.round(n * 100) / 100);

// "6.5 / 10 marks" when every question carries its marks (grades made before per-question marks don't).
function marksSummary(details: QuestionGradeDetail[] | null): string | null {
  if (!details || details.length === 0 || details.some((d) => d.maxMarks === undefined)) return null;
  const earned = details.reduce((sum, d) => sum + (d.marksAwarded ?? 0), 0);
  const total = details.reduce((sum, d) => sum + (d.maxMarks ?? 0), 0);
  return `${formatMarks(earned)} / ${formatMarks(total)} marks`;
}

// A photo's OCR text is a JSON map of questionId -> text, or (older submissions) one block.
function ocrLines(raw: string, questionIds: string[]): string[] {
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return questionIds.map((id, i) => `${i + 1}. ${String((parsed as Record<string, unknown>)[id] ?? "").trim() || "(nothing read)"}`);
    }
  } catch {
    // Plain text - shown as is.
  }
  return [raw];
}

export function GradingReviewScreen({ route }: Props) {
  const { assignmentId } = route.params;
  const { accessToken } = useAuth();
  const toast = useToast();
  const { colors, cardShadow, pressedOpacity } = useTheme();
  // The scroll area sits inside <Screen edges={["bottom"]}>, above the navigation bar.
  const keyboard = useKeyboardOverlap({ bottomInset: useSafeAreaInsets().bottom });

  const [assignment, setAssignment] = useState<AssignmentDetail | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [isReleasing, setIsReleasing] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = useState<Sort>("newest");

  const [overridingSubmissionId, setOverridingSubmissionId] = useState<string | null>(null);
  const [overrideScore, setOverrideScore] = useState("");
  const [overrideFeedback, setOverrideFeedback] = useState("");
  // Marks being edited per question (text, so a half-typed "1." is allowed), and the overall score as it was
  // when editing began - an unchanged overall score means "use the per-question marks".
  const [markEdits, setMarkEdits] = useState<Record<string, string>>({});
  const [overrideInitialScore, setOverrideInitialScore] = useState("");
  const [ocrOpenId, setOcrOpenId] = useState<string | null>(null);
  // Rules mirror backend/src/lib/validation.ts; the score is a 0-100 percentage.
  const overrideV = useFormErrors(
    { finalScore: overrideScore, finalFeedback: overrideFeedback },
    { finalScore: rules.integer("Score", 0, 100, false), finalFeedback: rules.note("Feedback", false, 1000) }
  );

  const load = useCallback(async () => {
    if (!accessToken) return;
    setIsLoading(true);
    setError(null);
    try {
      setAssignment(await api.getAssignment(accessToken, assignmentId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load assignment");
    } finally {
      setIsLoading(false);
    }
  }, [accessToken, assignmentId]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  async function gradeNow(submissionId: string, regrade = false) {
    if (!accessToken) return;
    setBusyId(submissionId);
    setError(null);
    try {
      await api.gradeSubmission(accessToken, submissionId, { regrade });
      toast.success(regrade ? "Graded again" : "Graded");
      load();
    } catch (err) {
      toast.error(describeError(err, "Grading failed"));
    } finally {
      setBusyId(null);
    }
  }

  function confirmRegrade(submissionId: string, hasTeacherEdits: boolean) {
    Alert.alert(
      "Grade again?",
      hasTeacherEdits
        ? "This replaces the current AI grade and any marks you edited, and uses AI credits again."
        : "This replaces the current AI grade and uses AI credits again.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Grade again", onPress: () => gradeNow(submissionId, true) },
      ]
    );
  }

  async function acceptAiGrade(gradeId: string) {
    if (!accessToken) return;
    setBusyId(gradeId);
    setError(null);
    try {
      await api.updateGrade(accessToken, gradeId, {});
      toast.success("Grade accepted");
      load();
    } catch (err) {
      toast.error(describeError(err, "Failed to accept grade"));
    } finally {
      setBusyId(null);
    }
  }

  function startOverride(submissionId: string, grade: GradeRecord) {
    overrideV.clear();
    setOverridingSubmissionId(submissionId);
    const score = grade.finalScore ?? grade.aiScore;
    setOverrideScore(score !== null ? String(score) : "");
    setOverrideInitialScore(score !== null ? String(score) : "");
    setOverrideFeedback(grade.finalFeedback ?? grade.aiFeedback ?? "");
    setMarkEdits(
      Object.fromEntries(
        (grade.questionDetails ?? []).filter((d) => d.maxMarks !== undefined && d.marksAwarded !== null).map((d) => [d.questionId, formatMarks(d.marksAwarded ?? 0)])
      )
    );
  }

  async function confirmOverride(grade: GradeRecord) {
    if (!accessToken) return;
    if (!overrideV.submit()) return;
    // Only questions whose marks actually changed are sent; the server recalculates the total from them.
    const questionOverrides: { questionId: string; marksAwarded: number }[] = [];
    for (const d of grade.questionDetails ?? []) {
      const text = markEdits[d.questionId];
      if (text === undefined || d.maxMarks === undefined) continue;
      const value = Number(text.replace(",", "."));
      if (text.trim() === "" || !Number.isFinite(value) || value < 0 || value > d.maxMarks) {
        setError(`Marks must be a number from 0 to ${formatMarks(d.maxMarks)}.`);
        return;
      }
      if (value !== (d.marksAwarded ?? 0)) questionOverrides.push({ questionId: d.questionId, marksAwarded: value });
    }
    const scoreEdited = overrideScore !== "" && overrideScore !== overrideInitialScore;
    setBusyId(grade.id);
    setError(null);
    try {
      await api.updateGrade(accessToken, grade.id, {
        finalScore: scoreEdited ? Number(overrideScore) : undefined,
        finalFeedback: overrideFeedback || undefined,
        questionOverrides: questionOverrides.length > 0 ? questionOverrides : undefined,
      });
      setOverridingSubmissionId(null);
      toast.success("Grade updated");
      load();
    } catch (err) {
      if (!overrideV.applyServerError(err)) toast.error(describeError(err, "Failed to override grade"));
    } finally {
      setBusyId(null);
    }
  }

  async function releaseGrades() {
    if (!accessToken) return;
    setIsReleasing(true);
    setError(null);
    try {
      const released = await api.releaseGrades(accessToken, assignmentId);
      toast.success(`${released.releasedCount} grade${released.releasedCount === 1 ? "" : "s"} released to students`);
      load();
    } catch (err) {
      toast.error(describeError(err, "Failed to release grades"));
    } finally {
      setIsReleasing(false);
    }
  }

  const visibleSubmissions = useMemo(() => {
    if (!assignment) return [] as SubmissionRecord[];
    let list = assignment.submissions;
    if (filter === "needs_review") list = list.filter((s) => !s.grade || s.grade.status === "pending" || s.grade.flaggedForAttention);
    else if (filter === "graded") list = list.filter((s) => s.grade && s.grade.status !== "pending");
    list = [...list].sort((a, b) => {
      const diff = new Date(a.submittedAt).getTime() - new Date(b.submittedAt).getTime();
      return sort === "newest" ? -diff : diff;
    });
    return list;
  }, [assignment, filter, sort]);

  if (isLoading && !assignment) {
    return (
      <Screen style={styles.centered}>
        <ActivityIndicator color={colors.accent} />
      </Screen>
    );
  }
  if (!assignment) {
    return (
      <Screen style={styles.centered}>
        <Text style={{ color: colors.danger }}>{error ?? "Assignment not found"}</Text>
      </Screen>
    );
  }

  const releasableCount = assignment.submissions.filter((s) => s.grade?.status === "ai_graded").length;
  const gradedCount = assignment.submissions.filter((s) => s.grade && s.grade.status !== "pending").length;
  const aiGradedCount = assignment.submissions.filter((s) => s.grade?.status === "ai_graded").length;
  const needsReviewCount = assignment.submissions.filter((s) => !s.grade || s.grade.status === "pending" || s.grade.flaggedForAttention).length;

  return (
    <Screen edges={["bottom"]}>
      <View
        ref={keyboard.ref}
        onLayout={keyboard.onLayout}
        collapsable={false}
        style={[styles.container, { paddingBottom: keyboard.keyboardVisible ? keyboard.overlap : 0 }]}
      >
      <ScrollView style={styles.container} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.titleSection}>
          <Text style={[styles.title, { color: colors.textPrimary }]}>Grading Review</Text>
          <Text style={[styles.subtitle, { color: colors.textMuted }]}>{assignment.title}</Text>
        </View>

        <View style={[styles.statsCard, { backgroundColor: colors.surface }, cardShadow]}>
          <View style={styles.stat}>
            <Text style={[styles.statValue, { color: colors.textPrimary }]}>
              {gradedCount}/{assignment.submissions.length}
            </Text>
            <Text style={[styles.statLabel, { color: colors.textMuted }]}>Submissions graded</Text>
          </View>
          <View style={[styles.statDivider, { backgroundColor: colors.border }]} />
          <View style={styles.stat}>
            <Text style={[styles.statValue, { color: colors.accent }]}>{aiGradedCount}</Text>
            <Text style={[styles.statLabel, { color: colors.textMuted }]}>AI graded</Text>
          </View>
          <View style={[styles.statDivider, { backgroundColor: colors.border }]} />
          <View style={styles.stat}>
            <Text style={[styles.statValue, { color: colors.warning }]}>{needsReviewCount}</Text>
            <Text style={[styles.statLabel, { color: colors.textMuted }]}>Need review</Text>
          </View>
        </View>

        <View style={styles.filterRow}>
          {(["all", "needs_review", "graded"] as Filter[]).map((item) => {
            const active = filter === item;
            const label = item === "all" ? "All" : item === "needs_review" ? "Needs review" : "Graded";
            return (
              <Pressable
                key={item}
                onPress={() => setFilter(item)}
                style={({ pressed }) => [styles.chip, { backgroundColor: active ? colors.accent : colors.surfaceRaised }, pressed && { opacity: pressedOpacity }]}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
              >
                <Text style={[styles.chipText, { color: active ? colors.accentOn : colors.textSecondary }]}>{label}</Text>
              </Pressable>
            );
          })}
          <Pressable
            onPress={() => setSort((s) => (s === "newest" ? "oldest" : "newest"))}
            style={({ pressed }) => [styles.sortButton, { borderColor: colors.border }, pressed && { opacity: pressedOpacity }]}
            accessibilityRole="button"
          >
            <Ionicons name="swap-vertical-outline" size={13} color={colors.textSecondary} />
            <Text style={[styles.sortButtonText, { color: colors.textSecondary }]}>{sort === "newest" ? "Newest" : "Oldest"}</Text>
          </Pressable>
        </View>

        {error ? <Text style={[styles.error, { color: colors.danger }]}>{error}</Text> : null}

        {visibleSubmissions.length === 0 ? (
          <Text style={[styles.meta, { color: colors.textMuted }]}>
            {assignment.submissions.length === 0 ? "No submissions logged yet." : "No submissions match this filter."}
          </Text>
        ) : (
          visibleSubmissions.map((s) => {
            const grade = s.grade;
            const isBusy = busyId === s.id || busyId === grade?.id;
            const isOverriding = overridingSubmissionId === s.id;
            const studentName = s.studentStub?.fullName ?? "Student";
            const statusLabel = grade?.status === "released" ? "Released" : grade?.status === "ai_graded" ? "AI graded" : grade?.flaggedForAttention ? "Flagged for review" : null;
            return (
              <View key={s.id} style={[styles.card, { backgroundColor: colors.surface, borderWidth: 0 }, cardShadow]}>
                <View style={styles.cardHeader}>
                  <View style={styles.studentIdentity}>
                    <StudentAvatar studentId={s.studentStubId} picture={s.studentStub ?? {}} size={AVATAR_SIZE} />
                    <View>
                      <Text style={[styles.studentName, { color: colors.textPrimary }]}>{capitalizeFirst(studentName)}</Text>
                      <Text style={[styles.submittedMeta, { color: colors.textMuted }]}>Submitted {new Date(s.submittedAt).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}</Text>
                    </View>
                  </View>
                  {statusLabel ? (
                    <View style={[styles.statusPill, { backgroundColor: grade?.flaggedForAttention ? colors.danger + "18" : colors.accentSoft }]}>
                      <Text style={[styles.statusPillText, { color: grade?.flaggedForAttention ? colors.danger : colors.accent }]}>{statusLabel}</Text>
                    </View>
                  ) : null}
                </View>

                {!grade || grade.status === "pending" ? (
                  <Pressable
                    style={({ pressed }) => [styles.gradeButton, { backgroundColor: colors.accent }, (isBusy || pressed) && { opacity: pressedOpacity }]}
                    onPress={() => gradeNow(s.id)}
                    disabled={isBusy}
                    accessibilityRole="button"
                  >
                    {isBusy ? <ActivityIndicator color={colors.accentOn} size="small" /> : <Text style={[styles.gradeButtonText, { color: colors.accentOn }]}>Grade with AI</Text>}
                  </Pressable>
                ) : (
                  <>
                    <Text style={[styles.scoreText, { color: colors.textPrimary }]}>
                      Score: {((grade.aiScore ?? 0) / 10).toFixed(1)} / 10
                      {grade.finalScore !== null && grade.finalScore !== grade.aiScore ? ` → Final: ${(grade.finalScore / 10).toFixed(1)} / 10` : ""}
                    </Text>
                    {marksSummary(grade.questionDetails) ? (
                      <Text style={[styles.marksSummary, { color: colors.textMuted }]}>{marksSummary(grade.questionDetails)}</Text>
                    ) : null}
                    <Text style={[styles.feedbackText, { color: colors.textSecondary }]}>{grade.finalFeedback ?? grade.aiFeedback}</Text>

                    {grade.status !== "released" && (grade.gradingMeta?.unverifiedQuestionIds.length ?? 0) > 0 ? (
                      <View style={[styles.notice, { backgroundColor: colors.warning + "18" }]}>
                        <Ionicons name="alert-circle-outline" size={14} color={colors.warning} style={{ marginTop: 1 }} />
                        <Text style={[styles.noticeText, { color: colors.textSecondary }]}>
                          {grade.gradingMeta?.unverifiedQuestionIds.length} question(s) weren't checked against a teacher-verified answer. Look at those before releasing.
                        </Text>
                      </View>
                    ) : null}
                    {grade.gradingMeta?.model === "heuristic" ? (
                      <View style={[styles.notice, { backgroundColor: colors.danger + "14" }]}>
                        <Ionicons name="warning-outline" size={14} color={colors.danger} style={{ marginTop: 1 }} />
                        <Text style={[styles.noticeText, { color: colors.textSecondary }]}>No AI grader was available, so written answers were not actually marked. Mark them yourself.</Text>
                      </View>
                    ) : null}

                    {s.submissionType === "photo" && s.ocrExtractedText ? (
                      <View style={styles.ocrBox}>
                        <Pressable onPress={() => setOcrOpenId(ocrOpenId === s.id ? null : s.id)} accessibilityRole="button" style={styles.ocrToggle}>
                          <Ionicons name={ocrOpenId === s.id ? "chevron-down" : "chevron-forward"} size={13} color={colors.textMuted} />
                          <Text style={[styles.ocrToggleText, { color: colors.textMuted }]}>What the AI read from the photo</Text>
                        </Pressable>
                        {ocrOpenId === s.id ? (
                          <>
                            {ocrLines(s.ocrExtractedText, assignment.questions.map((q) => q.id)).map((line, idx) => (
                              <Text key={idx} style={[styles.ocrLine, { color: colors.textSecondary }]}>{line}</Text>
                            ))}
                            <Text style={[styles.questionDetailNote, { color: colors.textMuted }]}>
                              Handwriting is read by AI. If a mark looks wrong, check this against the photo - a misread word looks like a wrong answer.
                            </Text>
                          </>
                        ) : null}
                      </View>
                    ) : null}

                    {grade.questionDetails && grade.questionDetails.length > 0 ? (
                      <View style={styles.questionDetailList}>
                        {grade.questionDetails.map((d, i) => {
                          const question = assignment.questions.find((q) => q.id === d.questionId);
                          const hasMarks = d.maxMarks !== undefined;
                          const partial = hasMarks && d.correct === false && (d.marksAwarded ?? 0) > 0;
                          const icon = d.correct === true ? "checkmark-circle" : partial ? "remove-circle" : d.correct === false ? "close-circle" : "help-circle-outline";
                          const iconColor = d.correct === true ? colors.accent : partial ? colors.warning : d.correct === false ? colors.danger : colors.textMuted;
                          const editing = isOverriding && hasMarks && markEdits[d.questionId] !== undefined;
                          return (
                            <View key={d.questionId} style={styles.questionDetailRow}>
                              <Ionicons name={icon} size={14} color={iconColor} style={{ marginTop: 1 }} />
                              <View style={{ flex: 1 }}>
                                <View style={styles.questionTitleRow}>
                                  <Text style={[styles.questionDetailPrompt, { color: colors.textSecondary, flex: 1 }]} numberOfLines={1}>
                                    {i + 1}. {question?.prompt ?? "Question"}
                                  </Text>
                                  {editing ? (
                                    <View style={styles.marksEditRow}>
                                      <TextInput
                                        style={[styles.marksInput, { backgroundColor: colors.surfaceRaised, borderColor: colors.border, color: colors.textPrimary }]}
                                        keyboardType="decimal-pad"
                                        value={markEdits[d.questionId]}
                                        onChangeText={(t) => setMarkEdits((prev) => ({ ...prev, [d.questionId]: t.replace(/[^0-9.,]/g, "").slice(0, 5) }))}
                                        maxLength={5}
                                        accessibilityLabel={`Marks for question ${i + 1}`}
                                      />
                                      <Text style={[styles.marksOutOf, { color: colors.textMuted }]}>/ {formatMarks(d.maxMarks ?? 0)}</Text>
                                    </View>
                                  ) : hasMarks && d.marksAwarded !== null ? (
                                    <Text style={[styles.marksPill, { color: iconColor }]}>
                                      {formatMarks(d.marksAwarded)} / {formatMarks(d.maxMarks ?? 0)}
                                    </Text>
                                  ) : null}
                                </View>
                                <Text style={[styles.questionDetailNote, { color: colors.textMuted }]}>{d.note}</Text>
                                {d.source === "teacher" ? (
                                  <Text style={[styles.questionDetailNote, { color: colors.accent }]}>
                                    Edited by you{d.aiMarksAwarded !== undefined && d.aiMarksAwarded !== null ? ` (AI gave ${formatMarks(d.aiMarksAwarded)})` : ""}
                                    {d.teacherNote ? `: ${d.teacherNote}` : ""}
                                  </Text>
                                ) : d.needsReview ? (
                                  <View style={styles.reviewRow}>
                                    <Ionicons name="alert-circle-outline" size={12} color={colors.warning} style={{ marginTop: 1 }} />
                                    <Text style={[styles.reviewText, { color: colors.warning }]}>{d.reviewReason ?? "Needs your review."}</Text>
                                  </View>
                                ) : null}
                              </View>
                            </View>
                          );
                        })}
                      </View>
                    ) : null}

                    {grade.status === "released" ? (
                      <Text style={[styles.releasedTag, { color: colors.accent }]}>Released to student record</Text>
                    ) : isOverriding ? (
                      <View style={styles.overrideBox}>
                        <Text style={[styles.overrideLabel, { color: colors.textMuted }]}>
                          {Object.keys(markEdits).length > 0 ? "Overall score (0-100) - leave as is to use the per-question marks above" : "Score (0-100)"}
                        </Text>
                        <TextInput
                          style={[styles.scoreInput, { backgroundColor: colors.surfaceRaised, borderColor: overrideV.error("finalScore") ? colors.danger : colors.border, color: colors.textPrimary }]}
                          keyboardType="number-pad"
                          value={overrideScore}
                          onChangeText={(t) => setOverrideScore(t.replace(/\D/g, "").slice(0, 3))}
                          onBlur={() => overrideV.blur("finalScore")}
                          placeholder="Score"
                          placeholderTextColor={colors.textMuted}
                          maxLength={3}
                        />
                        <FieldError message={overrideV.error("finalScore")} />
                        <TextInput
                          style={[styles.feedbackInput, { backgroundColor: colors.surfaceRaised, borderColor: overrideV.error("finalFeedback") ? colors.danger : colors.border, color: colors.textPrimary }]}
                          value={overrideFeedback}
                          onChangeText={setOverrideFeedback}
                          onBlur={() => overrideV.blur("finalFeedback")}
                          placeholder="Feedback"
                          placeholderTextColor={colors.textMuted}
                          maxLength={1000}
                          multiline
                        />
                        <FieldError message={overrideV.error("finalFeedback")} />
                        <View style={styles.actionRow}>
                          <Pressable style={({ pressed }) => [styles.smallButton, { borderColor: colors.border }, pressed && { opacity: pressedOpacity }]} onPress={() => setOverridingSubmissionId(null)} accessibilityRole="button">
                            <Text style={[styles.smallButtonText, { color: colors.textSecondary }]}>Cancel</Text>
                          </Pressable>
                          <Pressable
                            style={({ pressed }) => [styles.smallButtonFilled, { backgroundColor: colors.accent }, (isBusy || pressed) && { opacity: pressedOpacity }]}
                            onPress={() => confirmOverride(grade)}
                            disabled={isBusy}
                            accessibilityRole="button"
                          >
                            <Text style={[styles.smallButtonText, { color: colors.accentOn }]}>Save override</Text>
                          </Pressable>
                        </View>
                      </View>
                    ) : (
                      <View style={styles.actionRow}>
                        <Pressable
                          style={({ pressed }) => [styles.smallButton, { borderColor: colors.border }, (isBusy || pressed) && { opacity: pressedOpacity }]}
                          onPress={() => startOverride(s.id, grade)}
                          disabled={isBusy}
                          accessibilityRole="button"
                        >
                          <Text style={[styles.smallButtonText, { color: colors.textSecondary }]}>Edit marks</Text>
                        </Pressable>
                        <Pressable
                          style={({ pressed }) => [styles.smallButton, { borderColor: colors.border }, (isBusy || pressed) && { opacity: pressedOpacity }]}
                          onPress={() => confirmRegrade(s.id, !!grade.questionDetails?.some((d) => d.source === "teacher") || (grade.finalScore !== null && grade.finalScore !== grade.aiScore))}
                          disabled={isBusy}
                          accessibilityRole="button"
                        >
                          <Text style={[styles.smallButtonText, { color: colors.textSecondary }]}>Grade again</Text>
                        </Pressable>
                        <Pressable
                          style={({ pressed }) => [styles.smallButtonFilled, { backgroundColor: colors.accent }, (isBusy || pressed) && { opacity: pressedOpacity }]}
                          onPress={() => acceptAiGrade(grade.id)}
                          disabled={isBusy}
                          accessibilityRole="button"
                        >
                          {isBusy ? <ActivityIndicator color={colors.accentOn} size="small" /> : <Text style={[styles.smallButtonText, { color: colors.accentOn }]}>Accept AI grade</Text>}
                        </Pressable>
                      </View>
                    )}
                  </>
                )}
              </View>
            );
          })
        )}

        {releasableCount > 0 ? (
          <Pressable
            style={({ pressed }) => [styles.releaseButton, { backgroundColor: colors.accent }, (isReleasing || pressed) && { opacity: pressedOpacity }]}
            onPress={releaseGrades}
            disabled={isReleasing}
            accessibilityRole="button"
          >
            {isReleasing ? <ActivityIndicator color={colors.accentOn} /> : <Text style={[styles.releaseButtonText, { color: colors.accentOn }]}>Release {releasableCount} grade{releasableCount === 1 ? "" : "s"}</Text>}
          </Pressable>
        ) : null}
      </ScrollView>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: 16, paddingBottom: 40 },
  centered: { justifyContent: "center", alignItems: "center" },
  titleSection: { marginBottom: 16 },
  title: { fontSize: 22, fontWeight: "800", letterSpacing: -0.5 },
  subtitle: { fontSize: 13, marginTop: 4, fontWeight: "500" },
  statsCard: { flexDirection: "row", borderRadius: 16, padding: 14, marginBottom: 14 },
  stat: { flex: 1, alignItems: "center" },
  statDivider: { width: 1, marginHorizontal: 4 },
  statValue: { fontSize: 18, fontWeight: "800" },
  statLabel: { marginTop: 4, fontSize: 10, fontWeight: "600", textAlign: "center" },
  filterRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 14, alignItems: "center" },
  chip: { minHeight: 30, borderRadius: 15, paddingHorizontal: 12, alignItems: "center", justifyContent: "center" },
  chipText: { fontSize: 12, fontWeight: "700" },
  sortButton: { flexDirection: "row", alignItems: "center", gap: 5, minHeight: 30, borderWidth: 1, borderRadius: 15, paddingHorizontal: 12 },
  sortButtonText: { fontSize: 12, fontWeight: "700" },
  error: { textAlign: "center", marginBottom: 12 },
  meta: { fontSize: 13, textAlign: "center", marginTop: 20 },
  card: { borderWidth: 1, borderRadius: 14, padding: 14, marginBottom: 12 },
  cardHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 8 },
  studentIdentity: { flexDirection: "row", alignItems: "center", gap: 10, flex: 1 },
  studentName: { fontSize: 14, fontWeight: "700" },
  submittedMeta: { fontSize: 11, marginTop: 2, fontWeight: "500" },
  statusPill: { borderRadius: 10, paddingHorizontal: 9, paddingVertical: 4 },
  statusPillText: { fontSize: 10, fontWeight: "800", textTransform: "uppercase" },
  gradeButton: { borderRadius: 8, height: 38, alignItems: "center", justifyContent: "center", marginTop: 10 },
  gradeButtonText: { fontSize: 13, fontWeight: "700" },
  scoreText: { fontSize: 14, fontWeight: "700", marginTop: 10 },
  feedbackText: { fontSize: 12, marginTop: 4, lineHeight: 17 },
  questionDetailList: { marginTop: 10, gap: 8 },
  questionDetailRow: { flexDirection: "row", gap: 8, alignItems: "flex-start" },
  questionDetailPrompt: { fontSize: 12, fontWeight: "700" },
  questionDetailNote: { fontSize: 11, marginTop: 2, lineHeight: 15 },
  marksSummary: { fontSize: 12, fontWeight: "700", marginTop: 2 },
  notice: { flexDirection: "row", gap: 6, borderRadius: 8, padding: 8, marginTop: 8, alignItems: "flex-start" },
  noticeText: { flex: 1, fontSize: 11, lineHeight: 15 },
  questionTitleRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  marksPill: { fontSize: 11, fontWeight: "800" },
  marksEditRow: { flexDirection: "row", alignItems: "center", gap: 4 },
  marksInput: { borderWidth: 1, borderRadius: 6, height: 30, minWidth: 52, paddingHorizontal: 8, fontSize: 13, textAlign: "center" },
  marksOutOf: { fontSize: 11, fontWeight: "700" },
  reviewRow: { flexDirection: "row", gap: 4, marginTop: 3, alignItems: "flex-start" },
  reviewText: { flex: 1, fontSize: 11, lineHeight: 15, fontWeight: "600" },
  ocrBox: { marginTop: 10, gap: 4 },
  ocrToggle: { flexDirection: "row", alignItems: "center", gap: 4, minHeight: 28 },
  ocrToggleText: { fontSize: 11, fontWeight: "700" },
  ocrLine: { fontSize: 12, lineHeight: 17 },
  releasedTag: { fontSize: 11, fontWeight: "700", marginTop: 10, textTransform: "uppercase" },
  actionRow: { flexDirection: "row", gap: 8, marginTop: 12 },
  smallButton: { flex: 1, borderWidth: 1, borderRadius: 8, height: 38, alignItems: "center", justifyContent: "center" },
  smallButtonFilled: { flex: 1, borderRadius: 8, height: 38, alignItems: "center", justifyContent: "center" },
  smallButtonText: { fontSize: 12, fontWeight: "700" },
  overrideBox: { marginTop: 12, gap: 8 },
  overrideLabel: { fontSize: 11, fontWeight: "700" },
  scoreInput: { borderWidth: 1, borderRadius: 8, height: 38, paddingHorizontal: 10, fontSize: 14, width: 100 },
  feedbackInput: { borderWidth: 1, borderRadius: 8, padding: 10, minHeight: 44, fontSize: 13 },
  releaseButton: { borderRadius: 10, height: 48, alignItems: "center", justifyContent: "center", marginTop: 8 },
  releaseButtonText: { fontSize: 14, fontWeight: "700" },
});
