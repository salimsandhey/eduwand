import { useEffect, useState } from "react";
import { View, Text, TextInput, Pressable, StyleSheet, ScrollView, ActivityIndicator, KeyboardAvoidingView, Platform, Switch } from "react-native";
import { NativeStackScreenProps } from "@react-navigation/native-stack";
import { Ionicons } from "@expo/vector-icons";
import { RootStackParamList } from "../../navigation/types";
import { useAuth } from "../../context/AuthContext";
import { useToast } from "../../context/ToastContext";
import { describeError } from "../../utils/errorMessage";
import { useAiGenerating } from "../../context/AiAssistantGlowContext";
import { useTricklingProgress } from "../../hooks/useTricklingProgress";
import { useTheme } from "../../theme/ThemeContext";
import { Screen } from "../../components/Screen";
import { api, AssignmentDraftOptions, QuestionDifficulty, QuestionType } from "../../api/client";
import { capitalizeFirst } from "../../utils/text";

type Props = NativeStackScreenProps<RootStackParamList, "AssignmentAiSetup">;

// 20 is the backend's own hard ceiling (see MAX_QUESTIONS in
// AssignmentDraftReviewScreen.tsx and the generation route's own clamp).
const QUESTION_COUNTS = [3, 5, 8, 10, 12, 15, 20];
// Mirrors backend/src/lib/ai.ts's QUESTION_TYPE_LABELS (kept in sync
// manually, same pattern as the other small duplicated tables in this
// codebase - the mobile app can't import the backend file).
const QUESTION_TYPE_OPTIONS: { key: QuestionType; label: string }[] = [
  { key: "mcq", label: "Multiple choice" },
  { key: "true_false", label: "True / False" },
  { key: "fill_blank", label: "Fill in the blanks" },
  { key: "very_short", label: "Very short / one word" },
  { key: "short_answer", label: "Short answer" },
  { key: "match_following", label: "Match the following" },
  { key: "sequencing", label: "Sequencing / ordering" },
];
const DIFFICULTIES: { key: QuestionDifficulty; label: string }[] = [
  { key: "easy", label: "Easy" },
  { key: "medium", label: "Medium" },
  { key: "hard", label: "Hard" },
];

// Proportionally rescales a difficulty split to a new total, preserving
// whatever easy/medium/hard ratio it implies (rounding drift is absorbed by
// medium). Shared by the mix's initial default and selectQuestionCount, so
// both can never disagree about what "rescaled to N" means.
function scaleMix(prev: Record<QuestionDifficulty, number>, count: number): Record<QuestionDifficulty, number> {
  const total = prev.easy + prev.medium + prev.hard;
  if (total === 0) return { easy: 0, medium: count, hard: 0 };
  const scaled = {
    easy: Math.round((prev.easy / total) * count),
    medium: Math.round((prev.medium / total) * count),
    hard: Math.round((prev.hard / total) * count),
  };
  const drift = count - (scaled.easy + scaled.medium + scaled.hard);
  scaled.medium += drift;
  return scaled;
}

export function AssignmentAiSetupScreen({ route, navigation }: Props) {
  const { topicId } = route.params;
  const { accessToken } = useAuth();
  const toast = useToast();
  const { colors, cardShadow, pressedOpacity } = useTheme();

  const [options, setOptions] = useState<AssignmentDraftOptions | null>(null);
  const [isLoadingOptions, setIsLoadingOptions] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [questionCount, setQuestionCount] = useState(5);
  // Must always sum to questionCount from the very first render - a mix that
  // starts mismatched (e.g. the old hardcoded {1,1,1} summing to 3 against a
  // default questionCount of 5) is exactly the "already wrong by default"
  // bug this screen must never show a teacher.
  const [mix, setMix] = useState<Record<QuestionDifficulty, number>>(() => scaleMix({ easy: 1, medium: 1, hard: 1 }, 5));
  // Empty = the AI may use any format.
  const [questionTypes, setQuestionTypes] = useState<QuestionType[]>([]);
  const [selectedObjectives, setSelectedObjectives] = useState<string[]>([]);
  const [focusPrompt, setFocusPrompt] = useState("");
  const [personalisationEnabled, setPersonalisationEnabled] = useState(false);

  const [isGenerating, setIsGenerating] = useState(false);
  const generateProgress = useTricklingProgress(isGenerating, "Writing your assignment questions…");
  useAiGenerating(isGenerating, undefined, generateProgress);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!accessToken) return;
    api
      .getAssignmentDraftOptions(accessToken, topicId)
      .then(setOptions)
      .catch((err) => setLoadError(err instanceof Error ? err.message : "Failed to load topic"))
      .finally(() => setIsLoadingOptions(false));
  }, [accessToken, topicId]);

  // "+" is a no-op once the split already accounts for every question - the
  // stepper itself must never let the total exceed questionCount, not just
  // flag it after the fact (see mixMatches/the disabled Generate button).
  function adjustMix(key: QuestionDifficulty, delta: number) {
    setMix((prev) => {
      if (delta > 0 && prev.easy + prev.medium + prev.hard >= questionCount) return prev;
      return { ...prev, [key]: Math.max(0, prev[key] + delta) };
    });
  }

  // Keeps the split honest: it's a breakdown OF the total, not a separate
  // number a teacher can leave mismatched (see backend's matching check on
  // POST /topics/:id/assignment-draft). Picking a new count rescales
  // whatever ratio the current mix implies, proportionally, so a teacher's
  // relative easy/medium/hard preference survives switching counts.
  function selectQuestionCount(count: number) {
    setQuestionCount(count);
    setMix((prev) => scaleMix(prev, count));
  }

  const mixTotal = mix.easy + mix.medium + mix.hard;
  const mixMatches = mixTotal === questionCount;

  function toggleObjective(objective: string) {
    setSelectedObjectives((prev) => (prev.includes(objective) ? prev.filter((o) => o !== objective) : [...prev, objective]));
  }

  function toggleQuestionType(key: QuestionType) {
    setQuestionTypes((prev) => (prev.includes(key) ? prev.filter((t) => t !== key) : [...prev, key]));
  }

  async function generate() {
    if (!accessToken) return;
    setIsGenerating(true);
    setError(null);
    try {
      const assignment = await api.createAssignmentDraft(accessToken, topicId, {
        questionCount,
        difficultyMix: mix,
        objectives: selectedObjectives,
        questionTypes,
        focusPrompt: focusPrompt.trim() || undefined,
        personalisationEnabled,
      });
      toast.success("Draft ready - review the questions");
      navigation.replace("AssignmentDraftReview", { assignmentId: assignment.id });
    } catch (err) {
      toast.error(describeError(err, "Generation failed"));
    } finally {
      setIsGenerating(false);
    }
  }

  if (isLoadingOptions) {
    return (
      <Screen style={styles.centered}>
        <ActivityIndicator color={colors.accent} />
      </Screen>
    );
  }

  const blocked = !loadError && options && !options.hasGenerations && !options.hasContextSources;

  return (
    <Screen edges={["top", "bottom"]}>
      <View style={styles.topBar}>
        <Pressable
          style={({ pressed }) => [styles.backButton, { backgroundColor: colors.surface, borderColor: colors.border }, pressed && { opacity: pressedOpacity }]}
          onPress={() => navigation.goBack()}
          accessibilityRole="button"
          accessibilityLabel="Go back"
        >
          <Ionicons name="arrow-back" size={22} color={colors.textPrimary} />
        </Pressable>
        <View style={styles.topCopy}>
          <Text style={[styles.topTitle, { color: colors.textPrimary }]}>Generate assignment</Text>
          {options ? (
            <Text style={[styles.topSubtitle, { color: colors.textMuted }]} numberOfLines={1}>
              {capitalizeFirst(options.classSection.className)} {capitalizeFirst(options.classSection.sectionName)}
            </Text>
          ) : null}
        </View>
      </View>

      {loadError || blocked ? (
        <View style={styles.centered}>
          <Ionicons name="sparkles-outline" size={32} color={colors.textMuted} />
          <Text style={[styles.blockedTitle, { color: colors.textPrimary }]}>
            {loadError ? "Couldn't load this topic" : "Nothing to ground the AI on yet"}
          </Text>
          <Text style={[styles.blockedText, { color: colors.textMuted }]}>
            {loadError ?? "Generate a lesson for this topic (or add context sources) first, so the AI knows what was taught."}
          </Text>
          {!loadError ? (
            <Pressable
              style={({ pressed }) => [styles.primaryButton, { backgroundColor: colors.accent }, pressed && { opacity: pressedOpacity }]}
              onPress={() => navigation.replace("GenerationSetup", { topicId })}
              accessibilityRole="button"
            >
              <Text style={[styles.primaryButtonText, { color: colors.accentOn }]}>Generate a lesson first</Text>
            </Pressable>
          ) : null}
          <Pressable
            style={({ pressed }) => [styles.linkButton, pressed && { opacity: pressedOpacity }]}
            onPress={() => navigation.replace("CreateAssignment", { topicId })}
            accessibilityRole="button"
          >
            <Text style={[styles.linkButtonText, { color: colors.accent }]}>Prefer to write your own? →</Text>
          </Pressable>
        </View>
      ) : (
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
          <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
            <View style={[styles.card, { backgroundColor: colors.surface, borderWidth: 0 }, cardShadow]}>
              <Text style={[styles.label, { color: colors.textSecondary }]}>How many questions?</Text>
              <View style={styles.chipRow}>
                {QUESTION_COUNTS.map((count) => {
                  const active = questionCount === count;
                  return (
                    <Pressable
                      key={count}
                      style={({ pressed }) => [
                        styles.chip,
                        { backgroundColor: active ? colors.accent : colors.surfaceRaised, borderColor: active ? colors.accent : colors.border },
                        pressed && { opacity: pressedOpacity },
                      ]}
                      onPress={() => selectQuestionCount(count)}
                      accessibilityRole="button"
                    >
                      <Text style={[styles.chipText, { color: active ? colors.accentOn : colors.textSecondary }]}>{count}</Text>
                    </Pressable>
                  );
                })}
              </View>

              <View style={styles.mixHeadingRow}>
                <Text style={[styles.label, { color: colors.textSecondary, marginTop: 0, marginBottom: 0 }]}>Difficulty mix</Text>
                <Text style={[styles.mixTotalText, { color: mixMatches ? colors.textMuted : colors.danger }]}>
                  {mixTotal} of {questionCount} assigned
                </Text>
              </View>
              <View style={styles.mixRow}>
                {DIFFICULTIES.map(({ key, label }) => (
                  <View key={key} style={[styles.mixStepper, { borderColor: colors.border, backgroundColor: colors.surfaceRaised }]}>
                    <Text style={[styles.mixLabel, { color: colors.textSecondary }]}>{label}</Text>
                    <View style={styles.mixControls}>
                      <Pressable onPress={() => adjustMix(key, -1)} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Fewer ${label}`}>
                        <Ionicons name="remove-circle-outline" size={20} color={colors.accent} />
                      </Pressable>
                      <Text style={[styles.mixValue, { color: colors.textPrimary }]}>{mix[key]}</Text>
                      <Pressable onPress={() => adjustMix(key, 1)} disabled={mixTotal >= questionCount} hitSlop={8} accessibilityRole="button" accessibilityLabel={`More ${label}`}>
                        <Ionicons name="add-circle-outline" size={20} color={mixTotal >= questionCount ? colors.textMuted : colors.accent} />
                      </Pressable>
                    </View>
                  </View>
                ))}
              </View>

              <Text style={[styles.label, { color: colors.textSecondary }]}>Question format</Text>
              <Text style={[styles.meta, { color: colors.textMuted, marginBottom: 8 }]}>
                Pick one or more. Leave all unselected to let the AI choose.
              </Text>
              <View style={styles.chipRow}>
                {QUESTION_TYPE_OPTIONS.map(({ key, label }) => {
                  const active = questionTypes.includes(key);
                  return (
                    <Pressable
                      key={key}
                      style={({ pressed }) => [
                        styles.chip,
                        { backgroundColor: active ? colors.accent : colors.surfaceRaised, borderColor: active ? colors.accent : colors.border },
                        pressed && { opacity: pressedOpacity },
                      ]}
                      onPress={() => toggleQuestionType(key)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                    >
                      <Text style={[styles.chipText, { color: active ? colors.accentOn : colors.textSecondary }]}>{label}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            {options && options.objectives.length > 0 ? (
              <View style={[styles.card, { backgroundColor: colors.surface, borderWidth: 0 }, cardShadow]}>
                <Text style={[styles.label, { color: colors.textSecondary, marginTop: 0 }]}>
                  Learning objectives to assess (optional)
                </Text>
                <Text style={[styles.meta, { color: colors.textMuted, marginBottom: 8 }]}>
                  Pulled from what you've already generated for this topic. Leave all unselected to let the AI decide.
                </Text>
                <View style={styles.objectiveList}>
                  {options.objectives.map((objective) => {
                    const active = selectedObjectives.includes(objective);
                    return (
                      <Pressable
                        key={objective}
                        style={({ pressed }) => [
                          styles.objectiveRow,
                          { backgroundColor: active ? colors.accentSoft : colors.surfaceRaised, borderColor: active ? colors.accent : colors.border },
                          pressed && { opacity: pressedOpacity },
                        ]}
                        onPress={() => toggleObjective(objective)}
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked: active }}
                      >
                        <Ionicons
                          name={active ? "checkbox" : "square-outline"}
                          size={19}
                          color={active ? colors.accent : colors.textMuted}
                        />
                        <Text style={[styles.objectiveRowText, { color: colors.textPrimary }]}>{objective}</Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            ) : null}

            <View style={[styles.card, { backgroundColor: colors.surface, borderWidth: 0 }, cardShadow]}>
              <Text style={[styles.label, { color: colors.textSecondary, marginTop: 0 }]}>Anything specific to include? (optional)</Text>
              <TextInput
                style={[styles.focusInput, { backgroundColor: colors.surfaceRaised, borderColor: colors.border, color: colors.textPrimary }]}
                value={focusPrompt}
                onChangeText={setFocusPrompt}
                maxLength={500}
                placeholder="e.g. focus on real-world examples, keep language simple..."
                placeholderTextColor={colors.textMuted}
                multiline
                textAlignVertical="top"
              />
            </View>

            <View style={[styles.card, { backgroundColor: colors.surface, borderWidth: 0 }, cardShadow]}>
              <View style={styles.toggleRow}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.label, { color: colors.textSecondary, marginTop: 0 }]}>Personalise for each student</Text>
                  <Text style={[styles.meta, { color: colors.textMuted, marginBottom: 0 }]}>
                    Every student gets all of these questions, unchanged. On publish, this also generates an extra,
                    difficulty-matched section for students with enough grading history to calibrate it - you review and
                    approve each one before it's added.
                  </Text>
                </View>
                <Switch value={personalisationEnabled} onValueChange={setPersonalisationEnabled} trackColor={{ true: colors.accent }} />
              </View>
            </View>

            {error ? <Text style={[styles.error, { color: colors.danger }]}>{error}</Text> : null}

            <Pressable
              style={({ pressed }) => [
                styles.primaryButton,
                { backgroundColor: colors.accent },
                (isGenerating || !mixMatches || pressed) && { opacity: pressedOpacity },
              ]}
              onPress={generate}
              disabled={isGenerating || !mixMatches}
              accessibilityRole="button"
            >
              {/* No spinner while generating - the AI generating overlay covers the screen. */}
              <Ionicons name="sparkles" size={18} color={colors.accentOn} />
              <Text style={[styles.primaryButtonText, { color: colors.accentOn }]}>Generate questions</Text>
            </Pressable>
            <Pressable
              style={({ pressed }) => [styles.linkButton, pressed && { opacity: pressedOpacity }]}
              onPress={() => navigation.replace("CreateAssignment", { topicId })}
              accessibilityRole="button"
            >
              <Text style={[styles.linkButtonText, { color: colors.accent }]}>Prefer to write your own? →</Text>
            </Pressable>
          </ScrollView>
        </KeyboardAvoidingView>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  centered: { flex: 1, alignItems: "center", justifyContent: "center", padding: 32, gap: 14 },
  topBar: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingTop: 6, minHeight: 48 },
  backButton: { width: 40, height: 40, borderRadius: 20, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  topCopy: { flex: 1, marginLeft: 14 },
  topTitle: { fontSize: 19, fontWeight: "800", letterSpacing: -0.4 },
  topSubtitle: { marginTop: 1, fontSize: 12, fontWeight: "500" },
  content: { padding: 16, paddingBottom: 40 },
  card: { borderWidth: 1, borderRadius: 16, padding: 16, marginBottom: 16 },
  label: { fontSize: 12, fontWeight: "700", marginBottom: 8, marginTop: 14 },
  meta: { fontSize: 12, lineHeight: 16 },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { borderWidth: 1, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 8 },
  chipText: { fontSize: 13, fontWeight: "700" },
  // A vertical list of full-width rows, not wrapped chips - objective text is
  // full sentences of very uneven length, which made a chip grid (sized to
  // its own content) look ragged: tiny one-word chips next to near-full-row
  // ones in the same wrapped line. A row can wrap its own text cleanly since
  // it's never fighting neighbors for width.
  objectiveList: { gap: 8 },
  objectiveRow: { flexDirection: "row", alignItems: "flex-start", gap: 10, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10 },
  objectiveRowText: { flex: 1, fontSize: 13, lineHeight: 18, fontWeight: "600" },
  mixHeadingRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 14, marginBottom: 8 },
  mixTotalText: { fontSize: 11, fontWeight: "700" },
  mixRow: { flexDirection: "row", gap: 8 },
  mixStepper: { flex: 1, borderWidth: 1, borderRadius: 12, padding: 10, alignItems: "center", gap: 6 },
  mixLabel: { fontSize: 11, fontWeight: "700" },
  mixControls: { flexDirection: "row", alignItems: "center", gap: 8 },
  mixValue: { fontSize: 16, fontWeight: "800", minWidth: 18, textAlign: "center" },
  focusInput: { minHeight: 80, borderWidth: 1, borderRadius: 10, padding: 12, fontSize: 14 },
  toggleRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  error: { textAlign: "center", marginBottom: 12 },
  primaryButton: { flexDirection: "row", gap: 8, borderRadius: 12, height: 52, alignItems: "center", justifyContent: "center" },
  primaryButtonText: { fontSize: 15, fontWeight: "800" },
  linkButton: { alignItems: "center", justifyContent: "center", marginTop: 14, padding: 8 },
  linkButtonText: { fontSize: 13, fontWeight: "700" },
  blockedTitle: { fontSize: 16, fontWeight: "800", textAlign: "center" },
  blockedText: { fontSize: 13, textAlign: "center", lineHeight: 19 },
});
