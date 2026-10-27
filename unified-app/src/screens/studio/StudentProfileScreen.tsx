import { useCallback, useState } from "react";
import { View, Text, Pressable, StyleSheet, ScrollView, ActivityIndicator, Alert } from "react-native";
import { useFocusEffect } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { RootStackParamList } from "../../navigation/types";
import { useAuth } from "../../context/AuthContext";
import { useToast } from "../../context/ToastContext";
import { describeError } from "../../utils/errorMessage";
import { useTheme } from "../../theme/ThemeContext";
import { spacing } from "../../theme/tokens";
import { Screen } from "../../components/Screen";
import { StudentAvatar } from "../../components/StudentAvatar";
import { EditStudentSheet, classSectionLabel } from "../../components/EditStudentSheet";
import { api, ClassSection, StudentAnalytics, StudentStub } from "../../api/client";
import { capitalizeFirst } from "../../utils/text";
import { callGuardian, openLink, whatsappGuardian } from "../../utils/studentContact";
import { downloadAndShareFile } from "../../utils/shareFile";

type Props = NativeStackScreenProps<RootStackParamList, "StudentProfile">;

const formatDate = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

export function StudentProfileScreen({ navigation, route }: Props) {
  const { studentId } = route.params;
  const { accessToken } = useAuth();
  const toast = useToast();
  const { colors, cardShadow, pressedOpacity } = useTheme();

  const [student, setStudent] = useState<StudentStub | null>(null);
  const [classSections, setClassSections] = useState<ClassSection[]>([]);
  const [analytics, setAnalytics] = useState<StudentAnalytics | null>(null);
  const [analyticsState, setAnalyticsState] = useState<"loading" | "ready" | "unavailable">("loading");
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);

  const load = useCallback(async () => {
    if (!accessToken) return;
    setError(null);
    try {
      const [s, sections] = await Promise.all([api.getStudent(accessToken, studentId), api.listClassSections(accessToken)]);
      setStudent(s);
      setClassSections(sections);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load this student");
    } finally {
      setIsLoading(false);
    }
    // The results take longer (they include an AI summary), so they fill in after the page shows.
    setAnalyticsState("loading");
    try {
      setAnalytics(await api.getStudentAnalytics(accessToken, studentId));
      setAnalyticsState("ready");
    } catch {
      setAnalyticsState("unavailable");
    }
  }, [accessToken, studentId]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  function confirmRemove() {
    if (!student) return;
    Alert.alert("Remove student?", `${student.fullName} will be removed from your roster. Their past grades and submissions stay on record.`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Remove",
        style: "destructive",
        onPress: async () => {
          if (!accessToken) return;
          try {
            await api.deleteStudent(accessToken, student.id);
            toast.success("Student removed");
            navigation.goBack();
          } catch (err) {
            toast.error(describeError(err, "Failed to remove student"));
          }
        },
      },
    ]);
  }

  async function downloadReport() {
    if (!accessToken || !student) return;
    setIsDownloading(true);
    setError(null);
    try {
      const fileName = `${student.fullName}-performance-report.pdf`.replace(/[^\w.-]+/g, "-");
      await downloadAndShareFile(api.studentPerformancePdfUrl(student.id), accessToken, fileName, "application/pdf", "Share performance report");
    } catch (err) {
      toast.error(describeError(err, "Failed to download the report"));
    } finally {
      setIsDownloading(false);
    }
  }

  async function reachGuardian(action: (phone: string) => Promise<boolean>) {
    if (!student) return;
    if (!(await action(student.guardianContact))) setError("Couldn't open that app on this phone.");
  }

  function emailLoginHelp() {
    if (!student?.email) return;
    const subject = encodeURIComponent("How to sign in to EduWand");
    const body = encodeURIComponent(
      `Hi ${student.fullName},\n\nOpen the EduWand app, tap "Student login", enter this email address (${student.email}) and the 6-digit code we send you.\n`
    );
    openLink(`mailto:${student.email}?subject=${subject}&body=${body}`).then((ok) => {
      if (!ok) setError("Couldn't open your email app.");
    });
  }

  if (isLoading) {
    return (
      <Screen edges={["top", "bottom"]} style={styles.centered}>
        <ActivityIndicator color={colors.accent} />
      </Screen>
    );
  }

  const section = classSections.find((c) => c.id === student?.classSectionId);
  const neverSignedIn = !!student && !student.lastLoginAt;

  return (
    <Screen edges={["top", "bottom"]}>
      <View style={styles.topBar}>
        <Pressable
          onPress={() => navigation.goBack()}
          style={({ pressed }) => [styles.backButton, { backgroundColor: colors.surface, borderColor: colors.border }, pressed && { opacity: pressedOpacity }]}
          accessibilityRole="button"
          accessibilityLabel="Go back"
        >
          <Ionicons name="arrow-back" size={22} color={colors.textPrimary} />
        </Pressable>
        <Text style={[styles.title, { color: colors.textPrimary }]}>Student</Text>
        {student ? (
          <Pressable onPress={() => setEditing(true)} hitSlop={8} style={styles.headerAction} accessibilityRole="button">
            <Text style={{ color: colors.accent, fontWeight: "700" }}>Edit</Text>
          </Pressable>
        ) : null}
      </View>

      {!student ? (
        <Text style={[styles.error, { color: colors.danger, textAlign: "center", marginTop: 40 }]}>{error ?? "Student not found"}</Text>
      ) : (
        <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
          <View style={[styles.card, { backgroundColor: colors.surface }, cardShadow]}>
            <View style={styles.identity}>
              <StudentAvatar studentId={student.id} picture={student} size={64} />
              <View style={{ flex: 1 }}>
                <Text style={[styles.name, { color: colors.textPrimary }]}>{capitalizeFirst(student.fullName)}</Text>
                <Text style={[styles.meta, { color: colors.textMuted }]}>{classSectionLabel(section) || "No class"}</Text>
              </View>
            </View>
          </View>

          {error ? <Text style={[styles.error, { color: colors.danger }]}>{error}</Text> : null}

          <View style={[styles.card, { backgroundColor: colors.surface }, cardShadow]}>
            <Text style={[styles.cardLabel, { color: colors.textMuted }]}>GUARDIAN</Text>
            <Text style={[styles.value, { color: colors.textPrimary }]}>{student.guardianName}</Text>
            <Text style={[styles.meta, { color: colors.textMuted }]}>{student.guardianContact}</Text>
            <View style={styles.actionRow}>
              <ActionButton icon="call-outline" label="Call" onPress={() => reachGuardian(callGuardian)} colors={colors} pressedOpacity={pressedOpacity} />
              <ActionButton icon="logo-whatsapp" label="WhatsApp" onPress={() => reachGuardian(whatsappGuardian)} colors={colors} pressedOpacity={pressedOpacity} />
            </View>
          </View>

          <View style={[styles.card, { backgroundColor: colors.surface }, cardShadow]}>
            <Text style={[styles.cardLabel, { color: colors.textMuted }]}>STUDENT SIGN-IN</Text>
            {student.email ? (
              <>
                <Text style={[styles.value, { color: colors.textPrimary }]}>{student.email}</Text>
                <Text style={[styles.meta, { color: neverSignedIn ? colors.warning : colors.textMuted }]}>
                  {neverSignedIn ? "Hasn't signed in yet" : `Last signed in ${formatDate(student.lastLoginAt as string)}`}
                </Text>
                {neverSignedIn ? (
                  <View style={styles.actionRow}>
                    <ActionButton icon="mail-outline" label="Email sign-in help" onPress={emailLoginHelp} colors={colors} pressedOpacity={pressedOpacity} />
                  </View>
                ) : null}
              </>
            ) : (
              <>
                <Text style={[styles.value, { color: colors.danger }]}>No email on record</Text>
                <Text style={[styles.meta, { color: colors.textMuted }]}>This student can't sign in until you add their email.</Text>
                <View style={styles.actionRow}>
                  <ActionButton icon="create-outline" label="Add email" onPress={() => setEditing(true)} colors={colors} pressedOpacity={pressedOpacity} />
                </View>
              </>
            )}
          </View>

          <View style={[styles.card, { backgroundColor: colors.surface }, cardShadow]}>
            <Text style={[styles.cardLabel, { color: colors.textMuted }]}>PERFORMANCE</Text>
            {analyticsState === "loading" ? (
              <ActivityIndicator color={colors.accent} style={{ marginTop: 12 }} />
            ) : analyticsState === "unavailable" || !analytics ? (
              <Text style={[styles.meta, { color: colors.textMuted, marginTop: 6 }]}>Results couldn't be loaded right now. Pull back to this page to try again.</Text>
            ) : analytics.history.length === 0 ? (
              <Text style={[styles.meta, { color: colors.textMuted, marginTop: 6 }]}>No graded work yet. Results appear here after this student submits an assignment.</Text>
            ) : (
              <>
                <Text style={[styles.average, { color: colors.textPrimary }]}>
                  {analytics.averageScore === null ? "–" : `${Math.round(analytics.averageScore)}%`}
                  <Text style={[styles.meta, { color: colors.textMuted }]}>  average across {analytics.history.length} assignment{analytics.history.length === 1 ? "" : "s"}</Text>
                </Text>
                {analytics.insights.aiSummary ? <Text style={[styles.body, { color: colors.textSecondary }]}>{analytics.insights.aiSummary}</Text> : null}
                {analytics.insights.aiNextStep ? (
                  <Text style={[styles.body, { color: colors.textSecondary }]}>
                    <Text style={{ fontWeight: "700", color: colors.textPrimary }}>Next step: </Text>
                    {analytics.insights.aiNextStep}
                  </Text>
                ) : null}

                {analytics.insights.strongest.length > 0 ? <ChipGroup title="Strongest" items={analytics.insights.strongest} tint={colors.accent} colors={colors} /> : null}
                {analytics.insights.weakest.length > 0 ? <ChipGroup title="Needs work" items={analytics.insights.weakest} tint={colors.warning} colors={colors} /> : null}

                <Text style={[styles.cardLabel, { color: colors.textMuted, marginTop: 16 }]}>RECENT ASSIGNMENTS</Text>
                {analytics.history
                  .slice(-5)
                  .reverse()
                  .map((h, i) => (
                    <View key={`${h.assignmentTitle}-${i}`} style={styles.historyRow}>
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.value, { color: colors.textPrimary }]} numberOfLines={1}>
                          {h.assignmentTitle}
                        </Text>
                        <Text style={[styles.meta, { color: colors.textMuted }]}>{formatDate(h.submittedAt)}</Text>
                      </View>
                      <Text style={[styles.value, { color: colors.textPrimary }]}>{h.score === null ? "–" : `${Math.round(h.score)}%`}</Text>
                    </View>
                  ))}

                <Pressable
                  onPress={downloadReport}
                  disabled={isDownloading}
                  style={({ pressed }) => [styles.reportButton, { borderColor: colors.border }, (isDownloading || pressed) && { opacity: pressedOpacity }]}
                  accessibilityRole="button"
                >
                  {isDownloading ? <ActivityIndicator color={colors.accent} size="small" /> : <Ionicons name="document-text-outline" size={16} color={colors.accent} />}
                  <Text style={{ color: colors.accent, fontWeight: "700", fontSize: 13 }}>Download report (PDF)</Text>
                </Pressable>
              </>
            )}
          </View>

          <Pressable onPress={confirmRemove} style={styles.removeButton} accessibilityRole="button">
            <Ionicons name="trash-outline" size={16} color={colors.danger} />
            <Text style={{ color: colors.danger, fontWeight: "700", fontSize: 13 }}>Remove from roster</Text>
          </Pressable>
        </ScrollView>
      )}

      <EditStudentSheet
        student={editing ? student : null}
        classSections={classSections}
        onClose={() => setEditing(false)}
        onSaved={(updated) => {
          setStudent((prev) => (prev ? { ...prev, ...updated } : updated));
          setEditing(false);
          load();
        }}
      />
    </Screen>
  );
}

type Colors = ReturnType<typeof useTheme>["colors"];

function ActionButton({ icon, label, onPress, colors, pressedOpacity }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; colors: Colors; pressedOpacity: number }) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.actionButton, { backgroundColor: colors.accentSoft }, pressed && { opacity: pressedOpacity }]}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <Ionicons name={icon} size={16} color={colors.accent} />
      <Text style={{ color: colors.accent, fontWeight: "700", fontSize: 13 }}>{label}</Text>
    </Pressable>
  );
}

function ChipGroup({ title, items, tint, colors }: { title: string; items: { label: string; averagePercent: number }[]; tint: string; colors: Colors }) {
  return (
    <View style={{ marginTop: 14 }}>
      <Text style={[styles.cardLabel, { color: colors.textMuted }]}>{title.toUpperCase()}</Text>
      <View style={styles.chipRow}>
        {items.slice(0, 4).map((item, i) => (
          <View key={`${item.label}-${i}`} style={[styles.chip, { backgroundColor: tint + "1F" }]}>
            <Text style={{ color: colors.textPrimary, fontSize: 12, fontWeight: "600" }} numberOfLines={1}>
              {item.label} · {Math.round(item.averagePercent)}%
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  centered: { justifyContent: "center", alignItems: "center" },
  topBar: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingHorizontal: spacing.lg, paddingTop: spacing.md },
  backButton: { width: 40, height: 40, borderRadius: 20, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  title: { fontSize: 20, fontWeight: "800", flex: 1 },
  headerAction: { paddingHorizontal: 4, paddingVertical: 8 },
  content: { padding: spacing.lg, gap: 12, paddingBottom: 40 },
  card: { borderRadius: 16, padding: 16 },
  identity: { flexDirection: "row", alignItems: "center", gap: 14 },
  name: { fontSize: 18, fontWeight: "800" },
  meta: { fontSize: 12, marginTop: 2 },
  cardLabel: { fontSize: 11, fontWeight: "800", letterSpacing: 0.6 },
  value: { fontSize: 14, fontWeight: "700", marginTop: 4 },
  body: { fontSize: 13, lineHeight: 19, marginTop: 10 },
  average: { fontSize: 26, fontWeight: "800", marginTop: 6 },
  error: { fontSize: 13 },
  actionRow: { flexDirection: "row", gap: 8, marginTop: 12, flexWrap: "wrap" },
  actionButton: { flexDirection: "row", alignItems: "center", gap: 6, borderRadius: 10, paddingHorizontal: 14, minHeight: 40 },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 6 },
  chip: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6, maxWidth: "100%" },
  historyRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 8 },
  reportButton: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, borderWidth: 1, borderRadius: 10, height: 42, marginTop: 14 },
  removeButton: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, minHeight: 44, marginTop: 8 },
});
