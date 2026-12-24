import { ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import {
  View,
  Text,
  TextInput,
  Pressable,
  StyleSheet,
  ActivityIndicator,
  Share,
  Image,
  ScrollView,
  Linking,
} from "react-native";
import { useFocusEffect } from "@react-navigation/native";
import { NativeStackScreenProps } from "@react-navigation/native-stack";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { RootStackParamList } from "../../navigation/types";
import { useAuth } from "../../context/AuthContext";
import { useToast } from "../../context/ToastContext";
import { describeError } from "../../utils/errorMessage";
import { useTheme } from "../../theme/ThemeContext";
import { useKeyboardOverlap } from "../../hooks/useKeyboardOverlap";
import { Screen } from "../../components/Screen";
import { SheetModal } from "../../components/SheetModal";
import { DatePicker } from "../../components/DatePicker";
import { DynamicFormFields } from "../../components/DynamicFormFields";
import { ConfirmModal } from "../../components/ConfirmModal";
import { requiredDocumentCompletion, ChecklistItem, FALLBACK_DOCUMENT_CHECKLIST } from "../../components/DocumentChecklist";
import { getStatusColor } from "../../theme/statusColors";
import { usePipelineStages } from "../../hooks/usePipelineStages";
import { resolveEnquiryImageSource } from "../../theme/avatars";
import {
  api,
  ApiError,
  EnquiryDetail,
  EnquiryStatus,
  PipelineStage,
  PossibleDuplicate,
  MessageTemplate,
  MessageChannel,
  FollowUpTask,
  ActivityItem,
  EnquiryDocument,
  FormField,
  InterviewRecord,
} from "../../api/client";
import { capitalizeFirst } from "../../utils/text";
import { FieldError } from "../../components/FieldError";
import { useFormErrors } from "../../hooks/useForm";
import { rules } from "../../utils/validation";

/*
 * Enquiry detail - designed around ONE question: "what do I do next?"
 *
 *   1. Who is this?            -> header with labelled Call / Edit / Share
 *   2. What do I do next?      -> a single "Next step" card with ONE big button
 *   3. Everything else         -> plainly named rows that stay closed until tapped
 *
 * No tabs, no paging between steps, no stat tiles. The pipeline's stage keys are
 * configurable per school, so every stage-specific line below falls back to the
 * stage's own label when the key isn't one of the defaults.
 */

type SectionKey = "reminders" | "notes" | "documents" | "details";

// Plain-language title + one-line instruction for each default stage. The
// button text always says what *happens* when pressed ("Family visited"), not
// the internal status name ("Mark visit done").
const STAGE_GUIDE: Record<string, { title: string; hint: string }> = {
  new: { title: "Contact the family", hint: "Call or message the family, then tap the button below." },
  contacted: { title: "Book a school visit", hint: "Pick the day the family will visit the school." },
  visit_scheduled: { title: "Wait for the visit", hint: "After the family has visited, tap the button below." },
  visit_done: { title: "Start the application", hint: "Note how the visit went, then start the application." },
  application: { title: "Fill in the admission form", hint: "Complete the form. When your school approves it, this moves on by itself." },
  admitted: { title: "Confirm the admission", hint: "This creates the student's record in the school." },
  enrolled: { title: "All done", hint: "This child is enrolled." },
};

function formatStageLabel(value: string) {
  return value.replace(/_/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
}

function activityLabel(item: ActivityItem): string {
  switch (item.type) {
    case "stage_change":
      return `Moved to ${formatStageLabel(String(item.payload.toStatus))}`;
    case "note_added":
      return `Note added${item.actorName ? ` by ${item.actorName}` : ""}`;
    case "task_created":
      return `Reminder scheduled (${String(item.payload.channel) === "sms" ? "text" : "email"})${item.actorName ? ` · ${item.actorName}` : ""}`;
    case "task_sent":
      return `Reminder sent by ${String(item.payload.channel) === "sms" ? "text" : "email"}`;
    default:
      return "Activity";
  }
}

function shortDate(value: string) {
  return new Date(value).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

type Colors = ReturnType<typeof useTheme>["colors"];

/** A collapsible row. Only one is open at a time, so the page stays short. */
function Section({
  title,
  summary,
  open,
  onToggle,
  colors,
  children,
}: {
  title: string;
  summary?: string;
  open: boolean;
  onToggle: () => void;
  colors: Colors;
  children: ReactNode;
}) {
  return (
    <View>
      <Pressable
        onPress={onToggle}
        style={({ pressed }) => [styles.sectionRow, pressed && { opacity: 0.7 }]}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
      >
        <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>{title}</Text>
        {summary ? <Text style={[styles.sectionSummary, { color: colors.textMuted }]}>{summary}</Text> : null}
        <Ionicons name={open ? "chevron-up" : "chevron-down"} size={18} color={colors.textMuted} />
      </Pressable>
      {open ? <View style={styles.sectionBody}>{children}</View> : null}
    </View>
  );
}

type Props = NativeStackScreenProps<RootStackParamList, "EnquiryDetail">;

export function EnquiryDetailScreen({ route, navigation }: Props) {
  const { enquiryId } = route.params;
  const { accessToken, user } = useAuth();
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardOverlap({ bottomInset: insets.bottom });
  const { colors, mode, cardShadow, pressedOpacity } = useTheme();
  const { stages } = usePipelineStages();

  const [enquiry, setEnquiry] = useState<EnquiryDetail | null>(null);
  const [duplicates, setDuplicates] = useState<PossibleDuplicate[]>([]);
  const [tasks, setTasks] = useState<FollowUpTask[]>([]);
  const [templates, setTemplates] = useState<MessageTemplate[]>([]);
  const [documents, setDocuments] = useState<EnquiryDocument[]>([]);
  const [checklist, setChecklist] = useState<ChecklistItem[]>(FALLBACK_DOCUMENT_CHECKLIST);
  const [intakeFields, setIntakeFields] = useState<FormField[]>([]);
  const [intakeResponses, setIntakeResponses] = useState<Record<string, unknown>>({});
  const [interviews, setInterviews] = useState<InterviewRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [openSection, setOpenSection] = useState<SectionKey | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [showOtherOptions, setShowOtherOptions] = useState(false);

  // Next-step card state
  const [isUpdatingStage, setIsUpdatingStage] = useState(false);
  // Set only when the backend refuses a move because required admission-form
  // fields are empty - shown as its own callout with a link to the form.
  const [admissionBlockedMessage, setAdmissionBlockedMessage] = useState<string | null>(null);
  const [visitDateInput, setVisitDateInput] = useState("");
  const [isSchedulingVisit, setIsSchedulingVisit] = useState(false);
  const [showReschedule, setShowReschedule] = useState(false);
  const [visitNote, setVisitNote] = useState("");
  const [showInterviewForm, setShowInterviewForm] = useState(false);
  const [interviewDateInput, setInterviewDateInput] = useState("");
  const [interviewScoreInput, setInterviewScoreInput] = useState("");
  const [interviewMaxScoreInput, setInterviewMaxScoreInput] = useState("");
  const [interviewNotesInput, setInterviewNotesInput] = useState("");
  const [isSavingInterview, setIsSavingInterview] = useState(false);
  const [lostReasonInput, setLostReasonInput] = useState("");
  const [showLostReasonFor, setShowLostReasonFor] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<{ title: string; message: string; onConfirm: () => void } | null>(null);

  // Notes / details
  const [noteBody, setNoteBody] = useState("");
  const [isAddingNote, setIsAddingNote] = useState(false);
  const [isSavingIntake, setIsSavingIntake] = useState(false);

  // Reminder (follow-up task) sheet
  const [showAddTask, setShowAddTask] = useState(false);
  const [taskChannel, setTaskChannel] = useState<MessageChannel>("sms");
  const [taskTemplateId, setTaskTemplateId] = useState<string | null>(null);
  const [taskDueAt, setTaskDueAt] = useState("");
  const [isCreatingTask, setIsCreatingTask] = useState(false);

  // Rules mirror backend/src/lib/validation.ts.
  const lostV = useFormErrors({ lostReason: lostReasonInput }, { lostReason: rules.note("Reason", true, 500) });
  const interviewV = useFormErrors(
    { score: interviewScoreInput, maxScore: interviewMaxScoreInput },
    {
      maxScore: rules.number("Maximum score", 1, 10000, false),
      score: (value) => {
        const basic = rules.number("Score", 0, 10000, false)(value);
        if (basic) return basic;
        const max = Number(interviewMaxScoreInput);
        if (value.trim() && interviewMaxScoreInput.trim() && Number.isFinite(max) && Number(value) > max) return "Score cannot be more than the maximum";
        return null;
      },
    }
  );

  const load = useCallback(async () => {
    if (!accessToken) return;
    setIsLoading(true);
    setError(null);
    try {
      const [detailRes, enquiryTasks, allTemplates, docs, checklistResult, intakeResult, interviewRecords] = await Promise.all([
        api.getEnquiry(accessToken, enquiryId),
        api.listFollowUpTasks(accessToken, { enquiryId }),
        api.listMessageTemplates(accessToken),
        api.listDocuments(accessToken, enquiryId),
        api.getFormDefinition(accessToken, "document_checklist").catch(() => null),
        api.getFormDefinition(accessToken, "enquiry_intake").catch(() => null),
        api.listInterviews(accessToken, enquiryId).catch(() => []),
      ]);
      setEnquiry(detailRes.data);
      setIntakeResponses(detailRes.data?.formResponses ?? {});
      setDuplicates((detailRes.meta?.possibleDuplicates as PossibleDuplicate[]) ?? []);
      setTasks(enquiryTasks);
      setTemplates(allTemplates);
      setDocuments(docs);
      setInterviews(interviewRecords);
      if (checklistResult && checklistResult.fields.length > 0) {
        setChecklist(checklistResult.fields.map((f) => ({ key: f.key, label: f.label, required: f.isRequired })));
      }
      setIntakeFields(intakeResult?.fields ?? []);
      setTaskTemplateId((current) => current ?? allTemplates[0]?.id ?? null);
    } catch (err) {
      setError(describeError(err, "Couldn't load this enquiry"));
    } finally {
      setIsLoading(false);
    }
  }, [accessToken, enquiryId]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  // Closing the "add" sheets/forms that belong to a stage the lead has left.
  useEffect(() => {
    setShowReschedule(false);
    setShowInterviewForm(false);
    setShowOtherOptions(false);
    setShowLostReasonFor(false);
    setAdmissionBlockedMessage(null);
  }, [enquiry?.status]);

  const hasRealPhoto = !!(enquiry?.photoMimeType && accessToken);
  const avatarSource = useMemo(
    () =>
      resolveEnquiryImageSource({
        id: enquiry?.id ?? enquiryId,
        contactName: enquiry?.contactName ?? "",
        avatarKey: enquiry?.avatarKey,
        photoUrl: hasRealPhoto ? api.enquiryPhotoUrl(accessToken as string, enquiryId) : null,
      }),
    [enquiry?.id, enquiry?.contactName, enquiry?.avatarKey, hasRealPhoto, enquiryId, accessToken]
  );

  const openTasksCount = tasks.filter((t) => t.status === "pending").length;
  const overdueTasksCount = tasks.filter((t) => t.status === "pending" && new Date(t.dueAt).getTime() < Date.now()).length;
  const docCompletion = useMemo(() => requiredDocumentCompletion(documents, checklist), [documents, checklist]);
  const channelTemplates = templates.filter((template) => template.channel === taskChannel);
  const admissionPct = enquiry?.admissionSummary.completionPercent ?? 0;
  const admissionConfirmed = !!enquiry?.admissionSummary.confirmed;

  // "Lost" is an outcome laid over the journey, not a step in it.
  const journeyStages = useMemo(() => stages.filter((stage) => !stage.isTerminal), [stages]);
  const currentJourneyIndex = enquiry ? journeyStages.findIndex((stage) => stage.key === enquiry.status) : -1;
  const currentStage: PipelineStage | null = currentJourneyIndex >= 0 ? journeyStages[currentJourneyIndex] : null;
  const previousStage: PipelineStage | null = currentJourneyIndex > 0 ? journeyStages[currentJourneyIndex - 1] : null;

  // Mirrors the backend's canChangeEnquiryStatus (enquiries.ts).
  const canEditStage =
    !!enquiry &&
    !!user &&
    (user.id === enquiry.ownerUserId || ["admin", "principal", "front_desk", "leadership", "platform_admin"].includes(user.role));

  function latestVisitScheduleNote(): string | null {
    if (!enquiry) return null;
    const matches = enquiry.notes
      .filter((n) => n.type === "lead_note" && /visit (scheduled|rescheduled)/i.test(n.body))
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return matches[0]?.body ?? null;
  }

  function formatVisitDate(dateInput: string): string {
    return new Date(`${dateInput}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  }

  function describeStageError(err: unknown): { message: string; isAdmissionBlocked: boolean } {
    if (err instanceof ApiError && /admission fields are missing/i.test(err.message)) {
      return { message: err.message, isAdmissionBlocked: true };
    }
    if (err instanceof ApiError && err.code === "forbidden") {
      return { message: "Only this enquiry's owner or an admissions admin can change its step.", isAdmissionBlocked: false };
    }
    return { message: describeError(err, "Couldn't update the step"), isAdmissionBlocked: false };
  }

  // Moves the lead to `status`. `before` runs first (e.g. saving a note) so a
  // single tap can do "write the note and move on".
  async function applyStatusChange(status: EnquiryStatus, successMessage = "Step updated", before?: () => Promise<void>) {
    if (!accessToken || isUpdatingStage) return;
    setIsUpdatingStage(true);
    setAdmissionBlockedMessage(null);
    try {
      if (before) await before();
      await api.updateEnquiry(accessToken, enquiryId, { status });
      toast.success(successMessage);
      await load();
    } catch (err) {
      const { message, isAdmissionBlocked } = describeStageError(err);
      if (isAdmissionBlocked) setAdmissionBlockedMessage(message);
      else toast.error(message);
    } finally {
      setIsUpdatingStage(false);
    }
  }

  // Runs `action` straight away, or after an explicit "are you sure" when
  // `condition` says something worth a second look is missing.
  function confirmThen(condition: boolean, title: string, message: string, action: () => void) {
    if (condition) setPendingConfirm({ title, message, onConfirm: action });
    else action();
  }

  function goBackOneStep() {
    if (!previousStage) return;
    setPendingConfirm({
      title: `Go back to "${previousStage.label}"?`,
      message: "Use this if you moved forward by mistake. Nothing you've recorded is deleted.",
      onConfirm: () => applyStatusChange(previousStage.key, "Moved back"),
    });
  }

  function reopenLead() {
    if (journeyStages.length === 0) return;
    applyStatusChange(journeyStages[0].key, "Enquiry reopened");
  }

  async function confirmLostReason() {
    if (!accessToken) return;
    if (!lostV.submit()) return;
    try {
      await api.updateEnquiry(accessToken, enquiryId, { status: "lost", lostReason: lostReasonInput.trim() });
      toast.success("Enquiry closed");
      setShowLostReasonFor(false);
      setLostReasonInput("");
      await load();
    } catch (err) {
      toast.error(describeError(err, "Couldn't close this enquiry"));
    }
  }

  function openAdmissionForm() {
    navigation.navigate("AdmissionConfirmation", { enquiryId });
  }

  function openReminderSheet() {
    setOpenSection("reminders");
    setShowAddTask(true);
  }

  // Leaving "Contacted" needs a visit date. It's saved as a note (no dedicated
  // schema field), which also puts it on the History and lets us read it back.
  async function bookVisit() {
    if (!visitDateInput) return;
    const date = visitDateInput;
    await applyStatusChange("visit_scheduled", "Visit booked", async () => {
      await api.addEnquiryNote(accessToken as string, enquiryId, `Visit scheduled for ${formatVisitDate(date)}.`, "lead_note");
    });
    setVisitDateInput("");
  }

  async function rescheduleVisit() {
    if (!accessToken || !visitDateInput) return;
    setIsSchedulingVisit(true);
    try {
      await api.addEnquiryNote(accessToken, enquiryId, `Visit rescheduled to ${formatVisitDate(visitDateInput)}.`, "lead_note");
      toast.success("Visit date changed");
      setVisitDateInput("");
      setShowReschedule(false);
      await load();
    } catch (err) {
      toast.error(describeError(err, "Couldn't change the visit date"));
    } finally {
      setIsSchedulingVisit(false);
    }
  }

  // The visit note and the move to "Application" happen in one tap.
  function startApplication() {
    const note = visitNote.trim();
    confirmThen(
      !note && interviews.length === 0,
      "Nothing written about the visit",
      "You haven't noted how the visit went. Start the application anyway?",
      async () => {
        await applyStatusChange("application", "Application started", async () => {
          if (note) await api.addEnquiryNote(accessToken as string, enquiryId, note, "lead_note");
        });
        setVisitNote("");
      }
    );
  }

  async function saveInterview() {
    if (!accessToken || !interviewDateInput || !interviewNotesInput.trim()) return;
    if (!interviewV.submit()) return;
    setIsSavingInterview(true);
    try {
      await api.createInterview(accessToken, enquiryId, {
        interviewDate: interviewDateInput,
        score: interviewScoreInput.trim() ? Number(interviewScoreInput) : undefined,
        maxScore: interviewMaxScoreInput.trim() ? Number(interviewMaxScoreInput) : undefined,
        notes: interviewNotesInput.trim(),
      });
      toast.success("Interview saved");
      setInterviewDateInput("");
      setInterviewScoreInput("");
      setInterviewMaxScoreInput("");
      setInterviewNotesInput("");
      interviewV.clear();
      setShowInterviewForm(false);
      await load();
    } catch (err) {
      toast.error(describeError(err, "Couldn't save the interview"));
    } finally {
      setIsSavingInterview(false);
    }
  }

  async function addNote() {
    if (!accessToken || !noteBody.trim()) return;
    setIsAddingNote(true);
    try {
      await api.addEnquiryNote(accessToken, enquiryId, noteBody.trim(), "admission_note");
      toast.success("Note added");
      setNoteBody("");
      await load();
    } catch (err) {
      toast.error(describeError(err, "Couldn't add the note"));
    } finally {
      setIsAddingNote(false);
    }
  }

  async function mergeDuplicate(sourceId: string) {
    if (!accessToken) return;
    try {
      await api.mergeEnquiry(accessToken, enquiryId, sourceId);
      toast.success("Merged into one enquiry");
      await load();
    } catch (err) {
      toast.error(describeError(err, "Couldn't merge"));
    }
  }

  async function linkDuplicateAsFamily(sourceId: string) {
    if (!accessToken) return;
    try {
      await api.linkEnquiryFamily(accessToken, enquiryId, { sourceEnquiryId: sourceId });
      toast.success("Linked as the same family");
      await load();
    } catch (err) {
      toast.error(describeError(err, "Couldn't link the family"));
    }
  }

  async function saveIntakeResponses() {
    if (!accessToken) return;
    setIsSavingIntake(true);
    try {
      await api.updateEnquiry(accessToken, enquiryId, { formResponses: intakeResponses });
      toast.success("Details saved");
      await load();
    } catch (err) {
      toast.error(describeError(err, "Couldn't save the details"));
    } finally {
      setIsSavingIntake(false);
    }
  }

  async function addFollowUpTask() {
    if (!accessToken || !taskTemplateId || !taskDueAt || isCreatingTask) return;
    setIsCreatingTask(true);
    try {
      await api.createFollowUpTask(accessToken, {
        enquiryId,
        channel: taskChannel,
        templateId: taskTemplateId,
        dueAt: new Date(`${taskDueAt}T00:00:00`).toISOString(),
      });
      toast.success("Reminder scheduled");
      setShowAddTask(false);
      setTaskDueAt("");
      await load();
    } catch (err) {
      toast.error(describeError(err, "Couldn't schedule the reminder"));
    } finally {
      setIsCreatingTask(false);
    }
  }

  async function sendTask(taskId: string) {
    if (!accessToken) return;
    try {
      await api.sendFollowUpTask(accessToken, taskId);
      toast.success("Message sent");
      await load();
    } catch (err) {
      toast.error(describeError(err, "Couldn't send the message"));
    }
  }

  async function handleShare() {
    if (!enquiry) return;
    try {
      await Share.share({
        message: `Enquiry\nName: ${enquiry.contactName}\nPhone: ${enquiry.contactPhone}\nEmail: ${enquiry.contactEmail || "N/A"}\nStep: ${currentStage?.label ?? formatStageLabel(enquiry.status)}`,
      });
    } catch {
      // The user dismissed the share sheet - nothing to report.
    }
  }

  function toggleSection(key: SectionKey) {
    setOpenSection((current) => (current === key ? null : key));
  }

  if (isLoading && !enquiry) {
    return (
      <Screen edges={["bottom"]} style={styles.centered}>
        <ActivityIndicator color={colors.accent} />
      </Screen>
    );
  }

  if (!enquiry) {
    return (
      <Screen edges={["bottom"]} style={styles.centered}>
        <Text style={[styles.error, { color: colors.danger }]}>{error ?? "Enquiry not found"}</Text>
        <Pressable onPress={load} style={({ pressed }) => [styles.retryButton, { borderColor: colors.accent }, pressed && { opacity: pressedOpacity }]}>
          <Text style={[styles.retryText, { color: colors.accent }]}>Try again</Text>
        </Pressable>
      </Screen>
    );
  }

  const statusColor = getStatusColor(enquiry.status, mode);
  const statusLabel = stages.find((s) => s.key === enquiry.status)?.label ?? formatStageLabel(enquiry.status);
  const locked = !canEditStage;
  const busy = locked || isUpdatingStage;
  const guide = currentStage ? STAGE_GUIDE[currentStage.key] ?? { title: currentStage.label, hint: "" } : null;
  const childName = enquiry.studentName || enquiry.contactName;

  function PrimaryButton({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) {
    const off = !!disabled || busy;
    return (
      <Pressable
        onPress={onPress}
        disabled={off}
        accessibilityRole="button"
        style={({ pressed }) => [styles.primaryButton, { backgroundColor: colors.accent }, (pressed || off) && { opacity: off ? 0.45 : pressedOpacity }]}
      >
        {isUpdatingStage ? <ActivityIndicator color={colors.accentOn} size="small" /> : null}
        <Text style={[styles.primaryButtonText, { color: colors.accentOn }]}>{isUpdatingStage ? "Please wait…" : label}</Text>
      </Pressable>
    );
  }

  function LinkButton({ label, onPress, muted }: { label: string; onPress: () => void; muted?: boolean }) {
    return (
      <Pressable onPress={onPress} hitSlop={6} style={({ pressed }) => [pressed && { opacity: pressedOpacity }]} accessibilityRole="button">
        <Text style={[styles.linkText, { color: muted ? colors.textMuted : colors.accent }]}>{label}</Text>
      </Pressable>
    );
  }

  function Callout({ icon, text, children }: { icon: keyof typeof Ionicons.glyphMap; text: string; children?: ReactNode }) {
    return (
      <View style={[styles.callout, { backgroundColor: colors.accentSoft }]}>
        <Ionicons name={icon} size={16} color={colors.accent} />
        <View style={{ flex: 1, gap: 6 }}>
          <Text style={[styles.calloutText, { color: colors.textPrimary }]}>{text}</Text>
          {children}
        </View>
      </View>
    );
  }

  // The action area of the Next step card, per stage.
  function renderStageAction(stage: PipelineStage) {
    switch (stage.key) {
      case "new":
        return (
          <>
            {!enquiry!.consentCaptured ? (
              <Callout icon="information-circle-outline" text="We don't have permission to send this family messages yet.">
                <LinkButton label="Add permission" onPress={() => navigation.navigate("EditEnquiry", { enquiryId })} />
              </Callout>
            ) : null}
            <PrimaryButton
              label="I've contacted the family"
              onPress={() =>
                confirmThen(
                  !enquiry!.consentCaptured,
                  "No permission to message yet",
                  "You haven't recorded the family's permission to receive messages. Continue anyway?",
                  () => applyStatusChange("contacted", "Marked as contacted")
                )
              }
            />
          </>
        );

      case "contacted":
        return (
          <>
            <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Visit date</Text>
            <DatePicker value={visitDateInput} onChange={setVisitDateInput} placeholder="Choose a date" minimumDate={new Date()} />
            <PrimaryButton label="Book the visit" onPress={bookVisit} disabled={!visitDateInput} />
            {!visitDateInput ? <Text style={[styles.helper, { color: colors.textMuted }]}>Choose a date to continue.</Text> : null}
          </>
        );

      case "visit_scheduled":
        return (
          <>
            <View style={[styles.infoRow, { backgroundColor: colors.surfaceRaised }]}>
              <Ionicons name="calendar-outline" size={18} color={colors.accent} />
              <Text style={[styles.infoRowText, { color: colors.textPrimary }]}>
                {latestVisitScheduleNote()?.replace(/^Visit (scheduled for|rescheduled to)/i, "Visit on").replace(/\.$/, "") ?? "No visit date saved"}
              </Text>
            </View>
            <PrimaryButton label="The family has visited" onPress={() => applyStatusChange("visit_done", "Visit recorded")} />
            <View style={styles.linkRow}>
              <LinkButton label={showReschedule ? "Cancel" : "Change the date"} onPress={() => setShowReschedule((v) => !v)} />
              <LinkButton label="Send a reminder" onPress={openReminderSheet} />
            </View>
            {showReschedule ? (
              <View style={styles.stack}>
                <DatePicker value={visitDateInput} onChange={setVisitDateInput} placeholder="New visit date" minimumDate={new Date()} />
                <Pressable
                  onPress={rescheduleVisit}
                  disabled={locked || !visitDateInput || isSchedulingVisit}
                  style={({ pressed }) => [
                    styles.secondaryButton,
                    { borderColor: colors.accent },
                    (pressed || locked || !visitDateInput || isSchedulingVisit) && { opacity: 0.5 },
                  ]}
                >
                  <Text style={[styles.secondaryButtonText, { color: colors.accent }]}>{isSchedulingVisit ? "Saving…" : "Save new date"}</Text>
                </Pressable>
              </View>
            ) : null}
          </>
        );

      case "visit_done":
        return (
          <>
            <TextInput
              style={[styles.noteInput, { backgroundColor: colors.surfaceRaised, color: colors.textPrimary }]}
              value={visitNote}
              onChangeText={setVisitNote}
              placeholder="How did the visit go? (optional)"
              placeholderTextColor={colors.textMuted}
              maxLength={2000}
              multiline
              editable={!locked}
            />
            {admissionBlockedMessage ? (
              <Callout icon="alert-circle-outline" text={admissionBlockedMessage}>
                <LinkButton label="Open the admission form" onPress={openAdmissionForm} />
              </Callout>
            ) : null}
            <PrimaryButton label="Start the application" onPress={startApplication} />
            {interviews.length > 0 ? (
              <View style={styles.stack}>
                {interviews.map((record) => (
                  <Text key={record.id} style={[styles.helper, { color: colors.textSecondary }]}>
                    Interview {shortDate(record.interviewDate)}
                    {record.score != null ? ` · scored ${record.score}${record.maxScore != null ? `/${record.maxScore}` : ""}` : ""}
                  </Text>
                ))}
              </View>
            ) : null}
            {showInterviewForm ? (
              <View style={[styles.subForm, { backgroundColor: colors.surfaceRaised }]}>
                <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Interview date</Text>
                <DatePicker value={interviewDateInput} onChange={setInterviewDateInput} placeholder="Choose a date" />
                <View style={{ flexDirection: "row", gap: 8 }}>
                  <TextInput
                    style={[styles.input, { flex: 1, backgroundColor: colors.surface, color: colors.textPrimary }]}
                    value={interviewScoreInput}
                    onChangeText={(t) => setInterviewScoreInput(t.replace(/[^0-9.]/g, "").slice(0, 7))}
                    onBlur={() => interviewV.blur("score")}
                    placeholder="Score"
                    placeholderTextColor={colors.textMuted}
                    keyboardType="decimal-pad"
                    maxLength={7}
                  />
                  <TextInput
                    style={[styles.input, { flex: 1, backgroundColor: colors.surface, color: colors.textPrimary }]}
                    value={interviewMaxScoreInput}
                    onChangeText={(t) => setInterviewMaxScoreInput(t.replace(/[^0-9.]/g, "").slice(0, 7))}
                    onBlur={() => interviewV.blur("maxScore")}
                    placeholder="Out of"
                    placeholderTextColor={colors.textMuted}
                    keyboardType="decimal-pad"
                    maxLength={7}
                  />
                </View>
                <FieldError message={interviewV.error("score") ?? interviewV.error("maxScore")} />
                <TextInput
                  style={[styles.noteInput, { backgroundColor: colors.surface, color: colors.textPrimary }]}
                  value={interviewNotesInput}
                  onChangeText={setInterviewNotesInput}
                  placeholder="What did you observe?"
                  placeholderTextColor={colors.textMuted}
                  maxLength={2000}
                  multiline
                />
                <Pressable
                  onPress={saveInterview}
                  disabled={isSavingInterview || !interviewDateInput || !interviewNotesInput.trim()}
                  style={({ pressed }) => [
                    styles.secondaryButton,
                    { borderColor: colors.accent },
                    (pressed || isSavingInterview || !interviewDateInput || !interviewNotesInput.trim()) && { opacity: 0.5 },
                  ]}
                >
                  <Text style={[styles.secondaryButtonText, { color: colors.accent }]}>{isSavingInterview ? "Saving…" : "Save interview"}</Text>
                </Pressable>
              </View>
            ) : (
              <LinkButton label="+ Add an interview score (optional)" onPress={() => setShowInterviewForm(true)} />
            )}
          </>
        );

      case "application":
        return (
          <>
            <View>
              <View style={[styles.track, { backgroundColor: colors.border }]}>
                <View style={[styles.trackFill, { backgroundColor: colors.accent, width: `${Math.min(100, admissionPct)}%` }]} />
              </View>
              <Text style={[styles.helper, { color: colors.textMuted, marginTop: 6 }]}>{admissionPct}% of the form is filled in</Text>
            </View>
            <PrimaryButton label={admissionPct > 0 ? "Continue the admission form" : "Open the admission form"} onPress={openAdmissionForm} disabled={false} />
          </>
        );

      case "admitted":
        return admissionConfirmed ? (
          <PrimaryButton label="Mark as enrolled" onPress={() => applyStatusChange("enrolled", "Marked as enrolled")} />
        ) : (
          <>
            <Text style={[styles.helper, { color: colors.textSecondary }]}>
              Documents ready: {docCompletion.done} of {docCompletion.total}
            </Text>
            <PrimaryButton label="Confirm the admission" onPress={openAdmissionForm} disabled={false} />
          </>
        );

      case "enrolled":
        return (
          <Callout icon="checkmark-circle" text="This child is enrolled. Nothing more to do here." />
        );

      default:
        return <Text style={[styles.helper, { color: colors.textMuted }]}>{stage.label} is the current step.</Text>;
    }
  }

  const canGoBack = canEditStage && !!previousStage && !["admitted", "enrolled"].includes(enquiry.status);
  const canClose = canEditStage && !currentStage?.isConverted;

  return (
    <Screen edges={["bottom"]}>
      <View
        ref={keyboard.ref}
        collapsable={false}
        onLayout={keyboard.onLayout}
        style={[styles.flex, keyboard.keyboardVisible && { paddingBottom: keyboard.overlap }]}
      >
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          {/* 1. WHO IS THIS */}
          <View style={[styles.card, { backgroundColor: colors.surface }, cardShadow]}>
            <View style={styles.headRow}>
              <View style={[styles.avatarWrap, { backgroundColor: colors.surfaceRaised }]}>
                <Image source={avatarSource} style={hasRealPhoto ? styles.avatarPhoto : styles.avatar} resizeMode={hasRealPhoto ? "cover" : "contain"} />
              </View>
              <View style={styles.headText}>
                <Text style={[styles.name, { color: colors.textPrimary }]} numberOfLines={2}>
                  {childName}
                </Text>
                {enquiry.studentName ? (
                  <Text style={[styles.sub, { color: colors.textMuted }]} numberOfLines={1}>
                    {enquiry.guardianRelation
                      ? `${enquiry.guardianRelation === "other" && enquiry.guardianRelationOther ? enquiry.guardianRelationOther : formatStageLabel(enquiry.guardianRelation)}: `
                      : "Parent: "}
                    {enquiry.contactName}
                  </Text>
                ) : null}
                <Text style={[styles.sub, { color: colors.textMuted }]} numberOfLines={1}>
                  {enquiry.contactPhone}
                </Text>
              </View>
              <View style={[styles.statusPill, { backgroundColor: statusColor.bg }]}>
                <Text style={[styles.statusPillText, { color: statusColor.text }]} numberOfLines={1}>
                  {enquiry.status === "lost" ? "Closed" : statusLabel}
                </Text>
              </View>
            </View>

            <View style={styles.actionRow}>
              {[
                { icon: "call-outline" as const, label: "Call", onPress: () => Linking.openURL(`tel:${enquiry.contactPhone.replace(/\s/g, "")}`) },
                { icon: "create-outline" as const, label: "Edit", onPress: () => navigation.navigate("EditEnquiry", { enquiryId }) },
                { icon: "share-social-outline" as const, label: "Share", onPress: handleShare },
              ].map((action) => (
                <Pressable
                  key={action.label}
                  onPress={action.onPress}
                  accessibilityRole="button"
                  style={({ pressed }) => [styles.actionButton, { backgroundColor: colors.surfaceRaised }, pressed && { opacity: pressedOpacity }]}
                >
                  <Ionicons name={action.icon} size={17} color={colors.accent} />
                  <Text style={[styles.actionLabel, { color: colors.textPrimary }]}>{action.label}</Text>
                </Pressable>
              ))}
            </View>
          </View>

          {enquiry.erasedAt ? (
            <Callout
              icon="shield-checkmark-outline"
              text={`Personal data was erased on ${new Date(enquiry.erasedAt).toLocaleDateString("en-IN")}. Only the activity history remains.`}
            />
          ) : null}

          {duplicates.length > 0 ? (
            <View style={[styles.card, { backgroundColor: colors.accentSoft }]}>
              <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>This family may already be in your list</Text>
              {duplicates.map((duplicate) => (
                <View key={duplicate.id} style={styles.stack}>
                  <Text style={[styles.helper, { color: colors.textSecondary }]}>
                    {duplicate.contactName} · {formatStageLabel(duplicate.status)}
                  </Text>
                  <View style={styles.linkRow}>
                    <LinkButton label="Same enquiry - merge them" onPress={() => mergeDuplicate(duplicate.id)} />
                    <LinkButton label="Same family, different child" onPress={() => linkDuplicateAsFamily(duplicate.id)} />
                  </View>
                </View>
              ))}
            </View>
          ) : null}

          {/* 2. WHAT DO I DO NEXT */}
          <View style={[styles.card, { backgroundColor: colors.surface }, cardShadow]}>
            {enquiry.status === "lost" ? (
              <>
                <Text style={[styles.kicker, { color: colors.textMuted }]}>CLOSED</Text>
                <Text style={[styles.stepTitle, { color: colors.textPrimary }]}>Not joining</Text>
                <Text style={[styles.hint, { color: colors.textSecondary }]}>{enquiry.lostReason || "No reason was written."}</Text>
                {canEditStage ? <PrimaryButton label="Reopen this enquiry" onPress={reopenLead} /> : null}
              </>
            ) : currentStage && guide ? (
              <>
                <View style={styles.kickerRow}>
                  <Text style={[styles.kicker, { color: colors.accent }]}>
                    STEP {currentJourneyIndex + 1} OF {journeyStages.length}
                  </Text>
                  <Text style={[styles.kickerRight, { color: colors.textMuted }]}>{currentStage.label}</Text>
                </View>
                <View style={styles.segments}>
                  {journeyStages.map((stage, index) => (
                    <View
                      key={stage.key}
                      style={[styles.segment, { backgroundColor: index <= currentJourneyIndex ? colors.accent : colors.border }]}
                    />
                  ))}
                </View>

                <Text style={[styles.stepTitle, { color: colors.textPrimary }]}>{guide.title}</Text>
                {guide.hint ? <Text style={[styles.hint, { color: colors.textSecondary }]}>{guide.hint}</Text> : null}

                {locked ? (
                  <Callout
                    icon="lock-closed-outline"
                    text="You can look at this enquiry, but only its owner or an admissions admin can move it to the next step."
                  />
                ) : null}

                <View style={[styles.stack, locked && { opacity: 0.55 }]} pointerEvents={locked ? "none" : "auto"}>
                  {renderStageAction(currentStage)}
                </View>

                {canGoBack || canClose ? (
                  <View style={[styles.otherWrap, { borderTopColor: colors.border }]}>
                    <LinkButton label={showOtherOptions ? "Hide other options" : "Other options"} onPress={() => setShowOtherOptions((v) => !v)} muted />
                    {showOtherOptions ? (
                      <View style={styles.stack}>
                        {canGoBack ? <LinkButton label={`Go back to "${previousStage!.label}"`} onPress={goBackOneStep} /> : null}
                        {canClose ? (
                          <LinkButton label="Close this enquiry (family isn't joining)" onPress={() => setShowLostReasonFor(true)} muted />
                        ) : null}
                        {showLostReasonFor ? (
                          <View style={[styles.subForm, { backgroundColor: colors.surfaceRaised }]}>
                            <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Why isn&apos;t the family joining?</Text>
                            <TextInput
                              style={[styles.input, { backgroundColor: colors.surface, color: colors.textPrimary }]}
                              value={lostReasonInput}
                              onChangeText={setLostReasonInput}
                              onBlur={() => lostV.blur("lostReason")}
                              placeholder="e.g. Chose another school"
                              placeholderTextColor={colors.textMuted}
                              maxLength={500}
                            />
                            <FieldError message={lostV.error("lostReason")} />
                            <Pressable
                              onPress={confirmLostReason}
                              style={({ pressed }) => [styles.secondaryButton, { borderColor: colors.danger }, pressed && { opacity: pressedOpacity }]}
                            >
                              <Text style={[styles.secondaryButtonText, { color: colors.danger }]}>Close enquiry</Text>
                            </Pressable>
                          </View>
                        ) : null}
                      </View>
                    ) : null}
                  </View>
                ) : null}
              </>
            ) : (
              <>
                <Text style={[styles.stepTitle, { color: colors.textPrimary }]}>{statusLabel}</Text>
                <Text style={[styles.hint, { color: colors.textSecondary }]}>This enquiry is at a step that isn&apos;t part of the usual journey.</Text>
              </>
            )}
          </View>

          {/* 3. EVERYTHING ELSE - closed until tapped */}
          <View style={[styles.card, styles.sectionsCard, { backgroundColor: colors.surface }, cardShadow]}>
            <Section
              title="Reminders to the family"
              summary={
                overdueTasksCount > 0 ? `${overdueTasksCount} overdue` : openTasksCount > 0 ? `${openTasksCount} waiting` : tasks.length > 0 ? "All sent" : "None"
              }
              open={openSection === "reminders"}
              onToggle={() => toggleSection("reminders")}
              colors={colors}
            >
              {tasks.length === 0 ? (
                <Text style={[styles.helper, { color: colors.textMuted }]}>
                  A reminder sends a text or email to the family on the day you choose.
                </Text>
              ) : (
                tasks.map((task) => {
                  const pending = task.status === "pending";
                  const overdue = pending && new Date(task.dueAt).getTime() < Date.now();
                  return (
                    <View key={task.id} style={[styles.listRow, { borderBottomColor: colors.border }]}>
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.listTitle, { color: colors.textPrimary }]}>{task.channel === "sms" ? "Text message" : "Email"}</Text>
                        <Text style={[styles.helper, { color: overdue ? colors.danger : colors.textMuted }]}>
                          {pending ? (overdue ? "Overdue - was due " : "Goes out ") : "Sent · "}
                          {shortDate(task.dueAt)}
                        </Text>
                      </View>
                      {pending ? (
                        <Pressable
                          onPress={() => sendTask(task.id)}
                          style={({ pressed }) => [styles.smallButton, { borderColor: colors.accent }, pressed && { opacity: pressedOpacity }]}
                        >
                          <Text style={[styles.smallButtonText, { color: colors.accent }]}>Send now</Text>
                        </Pressable>
                      ) : null}
                    </View>
                  );
                })
              )}
              <LinkButton label="+ Schedule a reminder" onPress={() => setShowAddTask(true)} />
            </Section>

            <View style={[styles.divider, { backgroundColor: colors.border }]} />

            <Section
              title="Notes"
              summary={enquiry.notes.length > 0 ? String(enquiry.notes.length) : "None"}
              open={openSection === "notes"}
              onToggle={() => toggleSection("notes")}
              colors={colors}
            >
              <TextInput
                style={[styles.noteInput, { backgroundColor: colors.surfaceRaised, color: colors.textPrimary }]}
                value={noteBody}
                onChangeText={setNoteBody}
                placeholder="Write a note for your team…"
                placeholderTextColor={colors.textMuted}
                maxLength={2000}
                multiline
              />
              <Pressable
                onPress={addNote}
                disabled={isAddingNote || !noteBody.trim()}
                style={({ pressed }) => [
                  styles.secondaryButton,
                  { borderColor: colors.accent },
                  (pressed || isAddingNote || !noteBody.trim()) && { opacity: 0.5 },
                ]}
              >
                <Text style={[styles.secondaryButtonText, { color: colors.accent }]}>{isAddingNote ? "Saving…" : "Save note"}</Text>
              </Pressable>
              {enquiry.notes.map((note) => (
                <View key={note.id} style={[styles.listRow, { borderBottomColor: colors.border, flexDirection: "column", alignItems: "flex-start" }]}>
                  <Text style={[styles.helper, { color: colors.textMuted }]}>
                    {note.author?.fullName ? capitalizeFirst(note.author.fullName) : "System"} · {new Date(note.createdAt).toLocaleDateString("en-IN")}
                  </Text>
                  <Text style={[styles.noteBody, { color: colors.textPrimary }]}>{note.body}</Text>
                </View>
              ))}
            </Section>

            <View style={[styles.divider, { backgroundColor: colors.border }]} />

            <Section
              title="Documents"
              summary={docCompletion.total > 0 ? `${docCompletion.done} of ${docCompletion.total} ready` : documents.length > 0 ? String(documents.length) : "None"}
              open={openSection === "documents"}
              onToggle={() => toggleSection("documents")}
              colors={colors}
            >
              {documents.length === 0 ? (
                <Text style={[styles.helper, { color: colors.textMuted }]}>No documents uploaded yet. They are added in the admission form.</Text>
              ) : (
                documents.map((document) => (
                  <View key={document.id} style={[styles.listRow, { borderBottomColor: colors.border }]}>
                    <Ionicons name="document-text-outline" size={18} color={colors.textMuted} />
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.listTitle, { color: colors.textPrimary }]} numberOfLines={1}>
                        {document.fileName}
                      </Text>
                      <Text style={[styles.helper, { color: colors.textMuted }]}>Added {shortDate(document.uploadedAt)}</Text>
                    </View>
                  </View>
                ))
              )}
            </Section>

            <View style={[styles.divider, { backgroundColor: colors.border }]} />

            <Section
              title="More about this enquiry"
              open={openSection === "details"}
              onToggle={() => toggleSection("details")}
              colors={colors}
            >
              {[
                ["Enquired on", new Date(enquiry.createdAt).toLocaleDateString("en-IN")],
                ["How they found us", formatStageLabel(enquiry.source)],
                ["Class wanted", enquiry.gradeInterest || "Not added"],
                ["Child's date of birth", enquiry.studentDateOfBirth ? new Date(enquiry.studentDateOfBirth).toLocaleDateString("en-IN") : "Not added"],
                ["Email", enquiry.contactEmail || "Not added"],
                ["OK to message them", enquiry.consentCaptured ? "Yes" : "Not yet"],
                ["Siblings / family", enquiry.familyId ? "Linked to a family" : "Not linked"],
              ].map(([label, value]) => (
                <View key={label} style={styles.factRow}>
                  <Text style={[styles.factLabel, { color: colors.textMuted }]}>{label}</Text>
                  <Text style={[styles.factValue, { color: colors.textPrimary }]}>{value}</Text>
                </View>
              ))}
              {intakeFields.length > 0 ? (
                <View style={styles.stack}>
                  <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>More details from your conversation</Text>
                  <DynamicFormFields
                    fields={intakeFields}
                    values={intakeResponses}
                    onChange={(key, value) => setIntakeResponses((current) => ({ ...current, [key]: value }))}
                  />
                  <Pressable
                    onPress={saveIntakeResponses}
                    disabled={isSavingIntake}
                    style={({ pressed }) => [styles.secondaryButton, { borderColor: colors.accent }, (pressed || isSavingIntake) && { opacity: 0.5 }]}
                  >
                    <Text style={[styles.secondaryButtonText, { color: colors.accent }]}>{isSavingIntake ? "Saving…" : "Save details"}</Text>
                  </Pressable>
                </View>
              ) : null}
            </Section>

            <View style={[styles.divider, { backgroundColor: colors.border }]} />

            <Pressable
              onPress={() => setShowHistory(true)}
              style={({ pressed }) => [styles.sectionRow, pressed && { opacity: 0.7 }]}
              accessibilityRole="button"
            >
              <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>History</Text>
              <Text style={[styles.sectionSummary, { color: colors.textMuted }]}>Everything that happened</Text>
              <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
            </Pressable>
          </View>

          {error ? <Text style={[styles.error, { color: colors.danger }]}>{error}</Text> : null}
        </ScrollView>
      </View>

      <ConfirmModal
        visible={pendingConfirm !== null}
        title={pendingConfirm?.title ?? ""}
        message={pendingConfirm?.message ?? ""}
        confirmLabel="Yes, continue"
        onConfirm={() => {
          pendingConfirm?.onConfirm();
          setPendingConfirm(null);
        }}
        onCancel={() => setPendingConfirm(null)}
      />

      {/* History */}
      <SheetModal visible={showHistory} onClose={() => setShowHistory(false)}>
        <Text style={[styles.sheetTitle, { color: colors.textPrimary }]}>History</Text>
        <ScrollView style={styles.sheetScroll} showsVerticalScrollIndicator={false}>
          {enquiry.activity.length === 0 ? (
            <Text style={[styles.helper, { color: colors.textMuted }]}>Nothing has happened yet.</Text>
          ) : (
            enquiry.activity.map((item) => (
              <View key={item.id} style={[styles.listRow, { borderBottomColor: colors.border, flexDirection: "column", alignItems: "flex-start" }]}>
                <Text style={[styles.listTitle, { color: colors.textPrimary }]}>{activityLabel(item)}</Text>
                <Text style={[styles.helper, { color: colors.textMuted }]}>{new Date(item.occurredAt).toLocaleString("en-IN")}</Text>
              </View>
            ))
          )}
        </ScrollView>
      </SheetModal>

      {/* Schedule a reminder */}
      <SheetModal visible={showAddTask} onClose={() => setShowAddTask(false)}>
        <Text style={[styles.sheetTitle, { color: colors.textPrimary }]}>Send a message to the family</Text>
        <Text style={[styles.helper, { color: colors.textMuted, marginBottom: 6 }]}>
          Pick how, what to say and which day. It goes out by itself that day, or you can send it sooner.
        </Text>
        <ScrollView style={styles.sheetScroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>1. How?</Text>
          <View style={styles.pillRow}>
            {(["sms", "email"] as MessageChannel[]).map((channel) => {
              const active = taskChannel === channel;
              return (
                <Pressable
                  key={channel}
                  onPress={() => {
                    setTaskChannel(channel);
                    setTaskTemplateId(templates.find((template) => template.channel === channel)?.id ?? null);
                  }}
                  style={({ pressed }) => [
                    styles.pill,
                    { backgroundColor: active ? colors.accent : colors.surfaceRaised },
                    pressed && { opacity: pressedOpacity },
                  ]}
                >
                  <Text style={[styles.pillText, { color: active ? colors.accentOn : colors.textSecondary }]}>
                    {channel === "sms" ? "Text message" : "Email"}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Text style={[styles.fieldLabel, { color: colors.textSecondary, marginTop: 14 }]}>2. What to say?</Text>
          {channelTemplates.length === 0 ? (
            <Callout
              icon="alert-circle-outline"
              text={`Your school has no ${taskChannel === "sms" ? "text" : "email"} messages set up yet. Ask your admin to add one under Message Templates.`}
            />
          ) : (
            <>
              <View style={styles.pillRow}>
                {channelTemplates.map((template) => {
                  const active = taskTemplateId === template.id;
                  return (
                    <Pressable
                      key={template.id}
                      onPress={() => setTaskTemplateId(template.id)}
                      style={({ pressed }) => [
                        styles.pill,
                        { backgroundColor: active ? colors.accent : colors.surfaceRaised },
                        pressed && { opacity: pressedOpacity },
                      ]}
                    >
                      <Text style={[styles.pillText, { color: active ? colors.accentOn : colors.textSecondary }]}>{template.name}</Text>
                    </Pressable>
                  );
                })}
              </View>
              {taskTemplateId ? (
                <View style={[styles.subForm, { backgroundColor: colors.surfaceRaised }]}>
                  <Text style={[styles.helper, { color: colors.textMuted }]}>The family will read:</Text>
                  <Text style={[styles.noteBody, { color: colors.textSecondary }]} numberOfLines={4}>
                    {templates.find((t) => t.id === taskTemplateId)?.body}
                  </Text>
                </View>
              ) : null}
            </>
          )}

          <Text style={[styles.fieldLabel, { color: colors.textSecondary, marginTop: 14 }]}>3. Which day?</Text>
          <DatePicker value={taskDueAt} onChange={setTaskDueAt} placeholder="Choose a date" minimumDate={new Date()} />

          <View style={{ marginTop: 16 }}>
            <Pressable
              onPress={addFollowUpTask}
              disabled={!taskTemplateId || !taskDueAt || isCreatingTask}
              style={({ pressed }) => [
                styles.primaryButton,
                { backgroundColor: colors.accent },
                (pressed || !taskTemplateId || !taskDueAt || isCreatingTask) && { opacity: 0.45 },
              ]}
            >
              <Text style={[styles.primaryButtonText, { color: colors.accentOn }]}>{isCreatingTask ? "Scheduling…" : "Schedule message"}</Text>
            </Pressable>
            {!taskTemplateId || !taskDueAt ? (
              <Text style={[styles.helper, { color: colors.textMuted, marginTop: 6 }]}>
                {!taskTemplateId ? "Choose what to say" : "Choose a day"} to continue.
              </Text>
            ) : null}
          </View>
        </ScrollView>
      </SheetModal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  centered: { justifyContent: "center", alignItems: "center", gap: 12 },
  content: { padding: 16, gap: 14, paddingBottom: 32 },

  card: { borderRadius: 18, padding: 16, gap: 12 },
  cardTitle: { fontSize: 14, fontWeight: "800" },
  sectionsCard: { paddingVertical: 4 },

  // Header
  headRow: { flexDirection: "row", alignItems: "flex-start", gap: 12 },
  avatarWrap: { width: 56, height: 56, borderRadius: 18, alignItems: "center", justifyContent: "center", overflow: "hidden" },
  avatar: { width: 36, height: 36 },
  avatarPhoto: { width: "100%", height: "100%" },
  headText: { flex: 1, minWidth: 0, gap: 2 },
  name: { fontSize: 18, fontWeight: "800", letterSpacing: -0.3 },
  sub: { fontSize: 12.5, fontWeight: "500" },
  statusPill: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5, maxWidth: 120 },
  statusPillText: { fontSize: 11, fontWeight: "800" },
  actionRow: { flexDirection: "row", gap: 8 },
  actionButton: { flex: 1, minHeight: 44, borderRadius: 12, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6 },
  actionLabel: { fontSize: 13.5, fontWeight: "700" },

  // Next step card
  kickerRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  kicker: { fontSize: 11, fontWeight: "900", letterSpacing: 0.8 },
  kickerRight: { fontSize: 12, fontWeight: "600" },
  track: { height: 6, borderRadius: 3, overflow: "hidden" },
  trackFill: { height: 6, borderRadius: 3 },
  segments: { flexDirection: "row", gap: 4 },
  segment: { flex: 1, height: 5, borderRadius: 3 },
  stepTitle: { fontSize: 21, fontWeight: "800", letterSpacing: -0.4 },
  hint: { fontSize: 14, lineHeight: 20 },
  stack: { gap: 10 },
  otherWrap: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 12, gap: 10, alignItems: "flex-start" },
  linkRow: { flexDirection: "row", flexWrap: "wrap", gap: 18 },

  primaryButton: { minHeight: 50, borderRadius: 13, paddingHorizontal: 16, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  primaryButtonText: { fontSize: 15.5, fontWeight: "800" },
  secondaryButton: { minHeight: 44, borderRadius: 12, borderWidth: 1.5, paddingHorizontal: 14, alignItems: "center", justifyContent: "center" },
  secondaryButtonText: { fontSize: 14, fontWeight: "800" },
  smallButton: { minHeight: 34, borderRadius: 10, borderWidth: 1.5, paddingHorizontal: 12, alignItems: "center", justifyContent: "center" },
  smallButtonText: { fontSize: 12.5, fontWeight: "800" },
  linkText: { fontSize: 14, fontWeight: "700" },
  retryButton: { minHeight: 40, borderRadius: 12, borderWidth: 1.5, paddingHorizontal: 18, alignItems: "center", justifyContent: "center" },
  retryText: { fontSize: 14, fontWeight: "800" },

  callout: { flexDirection: "row", alignItems: "flex-start", gap: 10, borderRadius: 12, padding: 12 },
  calloutText: { fontSize: 13, lineHeight: 19, fontWeight: "600" },
  infoRow: { flexDirection: "row", alignItems: "center", gap: 10, borderRadius: 12, padding: 12 },
  infoRowText: { flex: 1, fontSize: 14.5, fontWeight: "700" },
  subForm: { borderRadius: 12, padding: 12, gap: 10 },

  fieldLabel: { fontSize: 12.5, fontWeight: "700" },
  helper: { fontSize: 12.5, lineHeight: 18 },
  input: { minHeight: 44, borderRadius: 10, paddingHorizontal: 12, fontSize: 14 },
  noteInput: { minHeight: 76, borderRadius: 12, padding: 12, fontSize: 14, textAlignVertical: "top" },
  noteBody: { fontSize: 13.5, lineHeight: 20 },

  // Collapsible rows
  sectionRow: { minHeight: 54, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 0 },
  sectionTitle: { flex: 1, fontSize: 15, fontWeight: "700" },
  sectionSummary: { fontSize: 12.5, fontWeight: "600" },
  sectionBody: { paddingBottom: 14, gap: 10 },
  divider: { height: StyleSheet.hairlineWidth },
  listRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  listTitle: { fontSize: 14, fontWeight: "700" },
  factRow: { flexDirection: "row", justifyContent: "space-between", gap: 12 },
  factLabel: { fontSize: 13 },
  factValue: { fontSize: 13, fontWeight: "700", flexShrink: 1, textAlign: "right" },

  // Sheets
  sheetTitle: { fontSize: 20, fontWeight: "800", letterSpacing: -0.3, marginBottom: 4 },
  sheetScroll: { marginTop: 6, flexGrow: 0 },
  pillRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 6 },
  pill: { borderRadius: 999, paddingHorizontal: 14, paddingVertical: 9 },
  pillText: { fontSize: 13, fontWeight: "700" },

  error: { textAlign: "center", fontSize: 13, fontWeight: "600" },
});
