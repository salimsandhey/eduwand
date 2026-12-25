import { ReactNode, useCallback, useMemo, useState } from "react";
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useFocusEffect } from "@react-navigation/native";
import { NativeStackScreenProps } from "@react-navigation/native-stack";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { RootStackParamList } from "../../navigation/types";
import { useAuth } from "../../context/AuthContext";
import { useToast } from "../../context/ToastContext";
import { describeError } from "../../utils/errorMessage";
import { useTheme } from "../../theme/ThemeContext";
import { softCardShadow } from "../../theme/tokens";
import { useKeyboardOverlap } from "../../hooks/useKeyboardOverlap";
import { Screen } from "../../components/Screen";
import { ConfirmModal } from "../../components/ConfirmModal";
import { Dropdown } from "../../components/Dropdown";
import { DynamicFormFields } from "../../components/DynamicFormFields";
import { requiredDocumentCompletion, ChecklistItem, FALLBACK_DOCUMENT_CHECKLIST } from "../../components/DocumentChecklist";
import { LogCallSheet } from "../../components/leads/LogCallSheet";
import { VisitResultSheet } from "../../components/leads/VisitResultSheet";
import { getStatusColor } from "../../theme/statusColors";
import { usePipelineStages } from "../../hooks/usePipelineStages";
import { resolveEnquiryImageSource } from "../../theme/avatars";
import { decorativeAssets } from "../../theme/decorativeAssets";
import { api, ActivityItem, Assignee, CallOutcome, EnquiryDetail, EnquiryDocument, FormField, PossibleDuplicate } from "../../api/client";
import { capitalizeFirst } from "../../utils/text";
import {
  INTEREST_LEVELS,
  OUTCOME_LABEL,
  SOURCE_LABEL,
  callPhone,
  friendlyDay,
  friendlyTime,
  isLate,
  openWhatsApp,
  timeAgo,
} from "../../utils/leads";

/*
 * One lead, built around ONE question: "what do I do next?"
 *   1. Who is this         - name, parent, Call / WhatsApp / Edit
 *   2. Next step           - one card, one big button, changes with the stage
 *   3. Everything else     - closed rows: timeline, family, application, notes, details
 */

type SectionKey = "timeline" | "family" | "application" | "notes" | "details";
type Props = NativeStackScreenProps<RootStackParamList, "EnquiryDetail">;
type Colors = ReturnType<typeof useTheme>["colors"];

// Who can move any lead, not only their own (mirrors canChangeEnquiryStatus).
const ADMIN_ROLES = ["admin", "principal", "front_desk", "leadership", "platform_admin"];

// The picture on the Next step card, so each stage is recognisable at a glance.
const STEP_GRAPHIC: Record<string, number> = {
  new: decorativeAssets.classPaperPlane,
  contacted: decorativeAssets.classPaperPlane,
  visit_scheduled: decorativeAssets.classBooks,
  application: decorativeAssets.classNotebook,
  admitted: decorativeAssets.badgeRibbon,
  enrolled: decorativeAssets.cap,
  lost: decorativeAssets.classBookmark,
};

function stageName(key: string) {
  return key.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export function EnquiryDetailScreen({ route, navigation }: Props) {
  const { enquiryId } = route.params;
  const { accessToken, user } = useAuth();
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardOverlap({ bottomInset: insets.bottom });
  const { colors, mode, pressedOpacity } = useTheme();
  const { stages } = usePipelineStages();

  const [enquiry, setEnquiry] = useState<EnquiryDetail | null>(null);
  const [duplicates, setDuplicates] = useState<PossibleDuplicate[]>([]);
  const [documents, setDocuments] = useState<EnquiryDocument[]>([]);
  const [checklist, setChecklist] = useState<ChecklistItem[]>(FALLBACK_DOCUMENT_CHECKLIST);
  const [intakeFields, setIntakeFields] = useState<FormField[]>([]);
  const [intakeResponses, setIntakeResponses] = useState<Record<string, unknown>>({});
  const [assignees, setAssignees] = useState<Assignee[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [openSection, setOpenSection] = useState<SectionKey | null>(null);
  const [callSheet, setCallSheet] = useState<{ outcome?: CallOutcome } | null>(null);
  const [showVisitResult, setShowVisitResult] = useState(false);
  const [showMore, setShowMore] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<{ title: string; message: string; label: string; onConfirm: () => void } | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [noteBody, setNoteBody] = useState("");
  const [isAddingNote, setIsAddingNote] = useState(false);
  const [isSavingIntake, setIsSavingIntake] = useState(false);

  const load = useCallback(async () => {
    if (!accessToken) return;
    setIsLoading(true);
    setError(null);
    try {
      const [detailRes, docs, checklistResult, intakeResult, staff] = await Promise.all([
        api.getEnquiry(accessToken, enquiryId),
        api.listDocuments(accessToken, enquiryId).catch(() => [] as EnquiryDocument[]),
        api.getFormDefinition(accessToken, "document_checklist").catch(() => null),
        api.getFormDefinition(accessToken, "enquiry_intake").catch(() => null),
        api.listEnquiryAssignees(accessToken).catch(() => [] as Assignee[]),
      ]);
      setEnquiry(detailRes.data);
      setIntakeResponses(detailRes.data?.formResponses ?? {});
      setDuplicates(((detailRes.meta?.possibleDuplicates as PossibleDuplicate[]) ?? []).filter((d) => !detailRes.data?.family?.enquiries.some((s) => s.id === d.id)));
      setDocuments(docs);
      if (checklistResult && checklistResult.fields.length > 0) {
        setChecklist(checklistResult.fields.map((f) => ({ key: f.key, label: f.label, required: f.isRequired })));
      }
      setIntakeFields(intakeResult?.fields ?? []);
      setAssignees(staff);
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

  const avatarSource = useMemo(
    () =>
      resolveEnquiryImageSource({
        id: enquiry?.id ?? enquiryId,
        contactName: enquiry?.contactName ?? "",
        avatarKey: enquiry?.avatarKey,
        photoUrl: enquiry?.photoMimeType && accessToken ? api.enquiryPhotoUrl(accessToken, enquiryId) : null,
      }),
    [enquiry?.id, enquiry?.contactName, enquiry?.avatarKey, enquiry?.photoMimeType, enquiryId, accessToken]
  );
  const docCompletion = useMemo(() => requiredDocumentCompletion(documents, checklist), [documents, checklist]);

  async function run(action: () => Promise<unknown>, success: string, failure: string) {
    if (isBusy) return;
    setIsBusy(true);
    try {
      await action();
      toast.success(success);
      await load();
    } catch (err) {
      toast.error(describeError(err, failure));
    } finally {
      setIsBusy(false);
    }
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
        <Pressable onPress={load} style={[styles.outlineButton, { borderColor: colors.accent }]}>
          <Text style={[styles.outlineText, { color: colors.accent }]}>Try again</Text>
        </Pressable>
      </Screen>
    );
  }

  const e = enquiry;
  const token = accessToken as string;
  const childName = capitalizeFirst(e.studentName || e.contactName);
  const stageLabel = stages.find((s) => s.key === e.status)?.label ?? stageName(e.status);
  const statusColor = getStatusColor(e.status, mode);
  const canAct = !!user && (user.id === e.ownerUserId || ADMIN_ROLES.includes(user.role));
  const closed = e.status === "lost" || e.status === "enrolled";
  const interest = INTEREST_LEVELS.find((l) => l.key === e.interestLevel);
  const nextCall = e.nextFollowUpAt;
  const late = !closed && isLate(nextCall);
  const relation = e.guardianRelation
    ? e.guardianRelation === "other" && e.guardianRelationOther
      ? capitalizeFirst(e.guardianRelationOther)
      : stageName(e.guardianRelation)
    : "Parent";
  const siblings = e.family?.enquiries.filter((s) => s.id !== e.id) ?? [];

  const openCall = (outcome?: CallOutcome) => setCallSheet({ outcome });
  const openApplication = (mode: "apply" | "join") => navigation.navigate("AdmissionConfirmation", { enquiryId, mode });

  function offerSeat() {
    setPendingConfirm({
      title: "Offer a seat?",
      message: `${childName} moves to Offered. Next, confirm joining when the family accepts.`,
      label: "Offer seat",
      onConfirm: () => run(() => api.updateEnquiry(token, enquiryId, { status: "admitted" }), "Seat offered", "Couldn't offer the seat"),
    });
  }

  function reopen() {
    run(() => api.updateEnquiry(token, enquiryId, { status: "contacted" }), "Enquiry reopened", "Couldn't reopen");
  }

  async function addNote() {
    if (!noteBody.trim()) return;
    setIsAddingNote(true);
    try {
      await api.addEnquiryNote(token, enquiryId, noteBody.trim(), "lead_note");
      toast.success("Note added");
      setNoteBody("");
      await load();
    } catch (err) {
      toast.error(describeError(err, "Couldn't add the note"));
    } finally {
      setIsAddingNote(false);
    }
  }

  async function saveIntake() {
    setIsSavingIntake(true);
    try {
      await api.updateEnquiry(token, enquiryId, { formResponses: intakeResponses });
      toast.success("Details saved");
      await load();
    } catch (err) {
      toast.error(describeError(err, "Couldn't save the details"));
    } finally {
      setIsSavingIntake(false);
    }
  }

  // ---- The Next step card: one title, one line, one big button per stage ----
  function nextStep(): { kicker: string; title: string; line?: string; primary?: { label: string; onPress: () => void }; links: { label: string; onPress: () => void }[] } {
    const callLine = nextCall ? `Next call: ${friendlyDay(nextCall)}` : undefined;
    switch (e.status) {
      case "new":
      case "contacted":
        return {
          kicker: e.status === "new" ? "NEW ENQUIRY" : "TALKING",
          title: e.status === "new" ? "Call the family" : "Book a school visit",
          line: callLine,
          primary: { label: "Log a call", onPress: () => openCall() },
          links: [{ label: "Book a visit", onPress: () => openCall("visit_booked") }],
        };
      case "visit_scheduled":
        if (e.visitAt && !e.visitedAt) {
          return {
            kicker: "VISIT",
            title: `Visit ${friendlyDay(e.visitAt) === "Today" ? "today" : `on ${friendlyDay(e.visitAt)}`}`,
            line: `at ${friendlyTime(e.visitAt)}`,
            primary: { label: "Did they come?", onPress: () => setShowVisitResult(true) },
            links: [
              { label: "Change the visit", onPress: () => openCall("visit_booked") },
              { label: "Log a call", onPress: () => openCall() },
            ],
          };
        }
        if (e.visitedAt) {
          return {
            kicker: "VISITED",
            title: "Fill the application",
            line: [`Visited ${timeAgo(e.visitedAt).toLowerCase()}`, interest ? `${interest.label} interest` : null, callLine].filter(Boolean).join(" · "),
            primary: { label: "Fill application form", onPress: () => openApplication("apply") },
            links: [{ label: "Log a call", onPress: () => openCall() }],
          };
        }
        return {
          kicker: "VISIT",
          title: "Book the visit again",
          line: callLine,
          primary: { label: "Book a visit", onPress: () => openCall("visit_booked") },
          links: [{ label: "Log a call", onPress: () => openCall() }],
        };
      case "application":
        return {
          kicker: "APPLIED",
          title: "Offer a seat",
          line: `Documents ${docCompletion.done} of ${docCompletion.total}${callLine ? ` · ${callLine}` : ""}`,
          primary: { label: "Offer a seat", onPress: offerSeat },
          links: [
            { label: "Edit application", onPress: () => openApplication("apply") },
            { label: "Log a call", onPress: () => openCall() },
          ],
        };
      case "admitted":
        return {
          kicker: "SEAT OFFERED",
          title: "Confirm joining",
          line: callLine,
          primary: { label: "Confirm joining", onPress: () => openApplication("join") },
          links: [{ label: "Log a call", onPress: () => openCall() }],
        };
      case "enrolled":
        return {
          kicker: "JOINED",
          title: `${childName} has joined`,
          line: "The student record is created.",
          links: [{ label: "View admission", onPress: () => openApplication("join") }],
        };
      case "lost":
        return {
          kicker: "NOT JOINING",
          title: e.lostReason || "No reason written",
          primary: { label: "Reopen enquiry", onPress: reopen },
          links: [],
        };
      default:
        return { kicker: stageLabel.toUpperCase(), title: stageLabel, line: callLine, primary: { label: "Log a call", onPress: () => openCall() }, links: [] };
    }
  }

  const step = nextStep();
  const ownerOptions = assignees.map((a) => ({ key: a.id, label: capitalizeFirst(a.fullName) }));

  return (
    <Screen edges={["bottom"]}>
      <View ref={keyboard.ref} collapsable={false} onLayout={keyboard.onLayout} style={[styles.flex, keyboard.keyboardVisible && { paddingBottom: keyboard.overlap }]}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          {/* 1. Who is this */}
          <View style={[styles.card, { backgroundColor: colors.surface }, softCardShadow]}>
            <View style={styles.headRow}>
              <View style={[styles.avatarWrap, { backgroundColor: colors.surfaceRaised }]}>
                <Image source={avatarSource} style={styles.avatarPhoto} resizeMode="cover" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.name, { color: colors.textPrimary }]} numberOfLines={2}>
                  {childName}
                  {interest ? (
                    <Text accessibilityLabel={`${interest.label} lead`}>
                      {" "}
                      <Ionicons name={interest.icon} size={16} color={interest.color} />
                    </Text>
                  ) : null}
                </Text>
                <Text style={[styles.sub, { color: colors.textMuted }]} numberOfLines={1}>
                  {e.gradeInterest ? `${capitalizeFirst(e.gradeInterest)} · ` : ""}
                  {relation}: {capitalizeFirst(e.contactName)}
                </Text>
                <Text style={[styles.sub, { color: colors.textMuted }]}>{e.contactPhone}</Text>
              </View>
              <View style={[styles.pill, { backgroundColor: statusColor.bg }]}>
                <Text style={[styles.pillText, { color: statusColor.text }]}>{stageLabel}</Text>
              </View>
            </View>
            <View style={styles.actionRow}>
              <ActionButton icon="call" label="Call" color={colors.accent} tint={colors.accentSoft} onPress={() => callPhone(e.contactPhone)} colors={colors} />
              <ActionButton
                icon="logo-whatsapp"
                label="WhatsApp"
                color="#157A40"
                tint="#E6F5EC"
                onPress={async () => {
                  if (!(await openWhatsApp(e.contactPhone))) toast.error("WhatsApp isn't installed on this phone");
                }}
                colors={colors}
              />
              <ActionButton icon="create-outline" label="Edit" color={colors.textSecondary} tint={colors.backgroundMuted} onPress={() => navigation.navigate("EditEnquiry", { enquiryId })} colors={colors} />
            </View>
          </View>

          {duplicates.length > 0 ? (
            <View style={[styles.card, { backgroundColor: colors.accentSoft }]}>
              <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>Same phone number as</Text>
              {duplicates.map((d) => (
                <View key={d.id} style={styles.dupRow}>
                  <Text style={[styles.helper, { color: colors.textSecondary, flex: 1 }]} numberOfLines={1}>
                    {capitalizeFirst(d.contactName)} · {stages.find((s) => s.key === d.status)?.label ?? stageName(d.status)}
                  </Text>
                  <View style={styles.linkRow}>
                    <LinkText label="Same child: merge" onPress={() => run(() => api.mergeEnquiry(token, enquiryId, d.id), "Merged into one enquiry", "Couldn't merge")} colors={colors} />
                    <LinkText label="Sibling" onPress={() => run(() => api.linkEnquiryFamily(token, enquiryId, { sourceEnquiryId: d.id }), "Linked as the same family", "Couldn't link")} colors={colors} />
                  </View>
                </View>
              ))}
            </View>
          ) : null}

          {/* 2. Next step */}
          <View style={[styles.card, styles.stepCard, { backgroundColor: colors.surface }, softCardShadow]}>
            <View style={[styles.stepHead, { backgroundColor: colors.surfaceAccent }]}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.kicker, { color: e.status === "lost" ? colors.danger : colors.accent }]}>{step.kicker}</Text>
                <Text style={[styles.stepTitle, { color: colors.textPrimary }]}>{step.title}</Text>
                {step.line ? <Text style={[styles.stepLine, { color: late ? colors.danger : colors.textSecondary }]}>{step.line}</Text> : null}
              </View>
              <Image source={STEP_GRAPHIC[e.status] ?? decorativeAssets.classNotebook} style={styles.stepGraphic} resizeMode="contain" />
            </View>

            {!canAct ? (
              <Text style={[styles.helper, styles.stepActions, { color: colors.textMuted }]}>Only {e.owner ? capitalizeFirst(e.owner.fullName) : "the owner"} or an admissions admin can update this lead.</Text>
            ) : step.primary || step.links.length > 0 ? (
              <View style={styles.stepActions}>
                {step.primary ? (
                  <Pressable
                    onPress={step.primary.onPress}
                    disabled={isBusy}
                    accessibilityRole="button"
                    style={({ pressed }) => [
                      styles.stepButton,
                      // One other choice sits beside the main button; two go on the row below.
                      step.links.length === 1 ? styles.stepPrimaryBeside : styles.stepPrimaryFull,
                      { backgroundColor: colors.accent, borderColor: colors.accent },
                      (pressed || isBusy) && { opacity: 0.7 },
                    ]}
                  >
                    {isBusy ? <ActivityIndicator color={colors.accentOn} /> : <Text style={[styles.stepButtonText, { color: colors.accentOn }]} numberOfLines={1}>{step.primary.label}</Text>}
                  </Pressable>
                ) : null}
                {step.links.map((l) => (
                  <Pressable
                    key={l.label}
                    onPress={l.onPress}
                    accessibilityRole="button"
                    style={({ pressed }) => [styles.stepButton, styles.stepSecondary, { borderColor: colors.accentSoftAlt }, pressed && { opacity: pressedOpacity }]}
                  >
                    <Text style={[styles.stepButtonText, { color: colors.accent }]} numberOfLines={1}>{l.label}</Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
          </View>

          {/* 3. Everything else */}
          <View style={[styles.card, styles.sections, { backgroundColor: colors.surface }, softCardShadow]}>
            <Section title="Timeline" summary={e.lastContactedAt ? `Last talked ${timeAgo(e.lastContactedAt).toLowerCase()}` : "No calls yet"} open={openSection === "timeline"} onToggle={() => setOpenSection(openSection === "timeline" ? null : "timeline")} colors={colors}>
              {e.activity.length === 0 ? (
                <Text style={[styles.helper, { color: colors.textMuted }]}>Nothing yet.</Text>
              ) : (
                e.activity.slice(0, 40).map((item) => <TimelineRow key={item.id} item={item} stageLabelOf={(k) => stages.find((s) => s.key === k)?.label ?? stageName(k)} colors={colors} />)
              )}
            </Section>

            {siblings.length > 0 ? (
              <>
                <Divider colors={colors} />
                <Section title="Family" summary={`${siblings.length} more ${siblings.length === 1 ? "child" : "children"}`} open={openSection === "family"} onToggle={() => setOpenSection(openSection === "family" ? null : "family")} colors={colors}>
                  {siblings.map((s) => (
                    <Pressable key={s.id} onPress={() => navigation.push("EnquiryDetail", { enquiryId: s.id })} style={styles.factRow} accessibilityRole="button">
                      <Text style={[styles.factValue, { color: colors.textPrimary, textAlign: "left" }]}>
                        {capitalizeFirst(s.studentName || "Child")}
                        {s.gradeInterest ? ` · ${capitalizeFirst(s.gradeInterest)}` : ""}
                      </Text>
                      <Text style={[styles.factLabel, { color: colors.textMuted }]}>{stages.find((x) => x.key === s.status)?.label ?? stageName(s.status)}</Text>
                    </Pressable>
                  ))}
                </Section>
              </>
            ) : null}

            <Divider colors={colors} />
            <Section
              title="Application & documents"
              summary={e.admissionSummary.completionPercent > 0 ? `${e.admissionSummary.completionPercent}% · docs ${docCompletion.done}/${docCompletion.total}` : "Not started"}
              open={openSection === "application"}
              onToggle={() => setOpenSection(openSection === "application" ? null : "application")}
              colors={colors}
            >
              <View style={[styles.track, { backgroundColor: colors.border }]}>
                <View style={[styles.trackFill, { backgroundColor: colors.accent, width: `${Math.min(100, e.admissionSummary.completionPercent)}%` }]} />
              </View>
              <Text style={[styles.helper, { color: colors.textMuted }]}>
                Form {e.admissionSummary.completionPercent}% filled · {docCompletion.done} of {docCompletion.total} documents
              </Text>
              {!closed || e.status === "enrolled" ? (
                <Pressable onPress={() => openApplication(e.status === "enrolled" || e.status === "admitted" ? "join" : "apply")} style={[styles.outlineButton, { borderColor: colors.accent }]}>
                  <Text style={[styles.outlineText, { color: colors.accent }]}>{e.status === "enrolled" ? "View admission" : "Open application form"}</Text>
                </Pressable>
              ) : null}
            </Section>

            <Divider colors={colors} />
            <Section title="Notes" summary={e.notes.length > 0 ? String(e.notes.length) : "None"} open={openSection === "notes"} onToggle={() => setOpenSection(openSection === "notes" ? null : "notes")} colors={colors}>
              <TextInput
                style={[styles.noteInput, { backgroundColor: colors.surfaceRaised, color: colors.textPrimary }]}
                value={noteBody}
                onChangeText={setNoteBody}
                placeholder="Write a note for your team…"
                placeholderTextColor={colors.textMuted}
                maxLength={2000}
                multiline
              />
              <Pressable onPress={addNote} disabled={isAddingNote || !noteBody.trim()} style={[styles.outlineButton, { borderColor: colors.accent }, (isAddingNote || !noteBody.trim()) && { opacity: 0.5 }]}>
                <Text style={[styles.outlineText, { color: colors.accent }]}>{isAddingNote ? "Saving…" : "Save note"}</Text>
              </Pressable>
              {e.notes.map((note) => (
                <View key={note.id} style={[styles.noteRow, { borderBottomColor: colors.border }]}>
                  <Text style={[styles.helper, { color: colors.textMuted }]}>
                    {note.author?.fullName ? capitalizeFirst(note.author.fullName) : "System"} · {new Date(note.createdAt).toLocaleDateString("en-IN")}
                  </Text>
                  <Text style={[styles.noteBody, { color: colors.textPrimary }]}>{note.body}</Text>
                </View>
              ))}
            </Section>

            <Divider colors={colors} />
            <Section title="Details" open={openSection === "details"} onToggle={() => setOpenSection(openSection === "details" ? null : "details")} colors={colors}>
              <View style={styles.factRow}>
                <Text style={[styles.factLabel, { color: colors.textMuted }]}>Assigned to</Text>
                {canAct && ownerOptions.length > 0 ? (
                  <Dropdown
                    title="Assign to"
                    options={ownerOptions}
                    selectedKey={e.ownerUserId ?? ""}
                    onSelect={(id) => id !== e.ownerUserId && run(() => api.updateEnquiry(token, enquiryId, { ownerUserId: id }), "Lead reassigned", "Couldn't reassign")}
                    triggerLabel={e.owner ? capitalizeFirst(e.owner.fullName) : "Nobody"}
                    triggerIcon="person-circle-outline"
                    hue={colors.accent}
                  />
                ) : (
                  <Text style={[styles.factValue, { color: colors.textPrimary }]}>{e.owner ? capitalizeFirst(e.owner.fullName) : "Nobody"}</Text>
                )}
              </View>
              {[
                ["Enquired on", new Date(e.createdAt).toLocaleDateString("en-IN")],
                ["Came from", `${SOURCE_LABEL[e.source] ?? stageName(e.source)}${e.referredBy ? ` (${e.referredBy})` : ""}`],
                ["Email", e.contactEmail || "—"],
                ["Child's date of birth", e.studentDateOfBirth ? new Date(e.studentDateOfBirth).toLocaleDateString("en-IN") : "—"],
                ["OK to message", e.consentCaptured ? "Yes" : "Not yet"],
              ].map(([label, value]) => (
                <View key={label} style={styles.factRow}>
                  <Text style={[styles.factLabel, { color: colors.textMuted }]}>{label}</Text>
                  <Text style={[styles.factValue, { color: colors.textPrimary }]}>{value}</Text>
                </View>
              ))}
              {intakeFields.length > 0 ? (
                <View style={{ marginTop: 8, gap: 8 }}>
                  <DynamicFormFields fields={intakeFields} values={intakeResponses} onChange={(key, value) => setIntakeResponses((cur) => ({ ...cur, [key]: value }))} />
                  <Pressable onPress={saveIntake} disabled={isSavingIntake} style={[styles.outlineButton, { borderColor: colors.accent }, isSavingIntake && { opacity: 0.5 }]}>
                    <Text style={[styles.outlineText, { color: colors.accent }]}>{isSavingIntake ? "Saving…" : "Save details"}</Text>
                  </Pressable>
                </View>
              ) : null}
            </Section>
          </View>

          {/* Rare actions, folded away but easy to find */}
          {canAct && !closed ? (
            <View style={[styles.moreWrap, { backgroundColor: colors.accentSoft, borderColor: colors.accentSoftAlt }]}>
              <Pressable
                onPress={() => setShowMore((s) => !s)}
                style={({ pressed }) => [styles.moreToggle, pressed && { opacity: pressedOpacity }]}
                accessibilityRole="button"
                accessibilityState={{ expanded: showMore }}
              >
                <Ionicons name="options-outline" size={18} color={colors.accent} />
                <Text style={[styles.moreText, { color: colors.accent }]}>{showMore ? "Hide options" : "More options"}</Text>
                <Ionicons name={showMore ? "chevron-up" : "chevron-down"} size={18} color={colors.accent} />
              </Pressable>
              {showMore ? (
                <View style={[styles.moreList, { backgroundColor: colors.surface }]}>
                  {e.status !== "new" ? (
                    <>
                      <OptionRow
                        icon="arrow-undo-outline"
                        label="Move back to Talking"
                        onPress={() =>
                          setPendingConfirm({
                            title: "Move back to Talking?",
                            message: "Use this if the lead was moved forward by mistake. Nothing recorded is deleted.",
                            label: "Move back",
                            onConfirm: () => run(() => api.updateEnquiry(token, enquiryId, { status: "contacted" }), "Moved back", "Couldn't move back"),
                          })
                        }
                        colors={colors}
                      />
                      <Divider colors={colors} />
                    </>
                  ) : null}
                  <OptionRow icon="close-circle-outline" label="Family isn't joining" onPress={() => openCall("not_joining")} colors={colors} danger />
                </View>
              ) : null}
            </View>
          ) : null}
        </ScrollView>
      </View>

      <LogCallSheet visible={!!callSheet} onClose={() => setCallSheet(null)} onSaved={load} enquiryId={enquiryId} childName={childName} initialOutcome={callSheet?.outcome} />
      <VisitResultSheet visible={showVisitResult} onClose={() => setShowVisitResult(false)} onSaved={load} enquiryId={enquiryId} childName={childName} />
      <ConfirmModal
        visible={pendingConfirm !== null}
        title={pendingConfirm?.title ?? ""}
        message={pendingConfirm?.message ?? ""}
        confirmLabel={pendingConfirm?.label ?? "Yes"}
        onConfirm={() => {
          pendingConfirm?.onConfirm();
          setPendingConfirm(null);
        }}
        onCancel={() => setPendingConfirm(null)}
      />
    </Screen>
  );
}

/** A contact shortcut, tinted in its own colour so each is found without reading. */
function ActionButton({ icon, label, color, tint, onPress, colors }: { icon: keyof typeof Ionicons.glyphMap; label: string; color: string; tint: string; onPress: () => void; colors: Colors }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => [styles.actionButton, { backgroundColor: tint }, pressed && { opacity: 0.7 }]}>
      <Ionicons name={icon} size={20} color={color} />
      <Text style={[styles.actionLabel, { color }]}>{label}</Text>
    </Pressable>
  );
}

function LinkText({ label, onPress, colors, danger }: { label: string; onPress: () => void; colors: Colors; danger?: boolean }) {
  return (
    <Pressable onPress={onPress} hitSlop={6} accessibilityRole="button">
      <Text style={[styles.link, { color: danger ? colors.danger : colors.accent }]}>{label}</Text>
    </Pressable>
  );
}

function OptionRow({ icon, label, onPress, colors, danger }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; colors: Colors; danger?: boolean }) {
  const tint = danger ? colors.danger : colors.textPrimary;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => [styles.optionRow, pressed && { opacity: 0.7 }]}>
      <Ionicons name={icon} size={18} color={tint} />
      <Text style={[styles.optionLabel, { color: tint }]}>{label}</Text>
      <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
    </Pressable>
  );
}

function Divider({ colors }: { colors: Colors }) {
  return <View style={[styles.divider, { backgroundColor: colors.border }]} />;
}

function Section({ title, summary, open, onToggle, colors, children }: { title: string; summary?: string; open: boolean; onToggle: () => void; colors: Colors; children: ReactNode }) {
  return (
    <View>
      <Pressable onPress={onToggle} style={({ pressed }) => [styles.sectionRow, pressed && { opacity: 0.7 }]} accessibilityRole="button" accessibilityState={{ expanded: open }}>
        <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>{title}</Text>
        {summary ? (
          <Text style={[styles.sectionSummary, { color: colors.textMuted }]} numberOfLines={1}>
            {summary}
          </Text>
        ) : null}
        <Ionicons name={open ? "chevron-up" : "chevron-down"} size={18} color={colors.textMuted} />
      </Pressable>
      {open ? <View style={styles.sectionBody}>{children}</View> : null}
    </View>
  );
}

function TimelineRow({ item, stageLabelOf, colors }: { item: ActivityItem; stageLabelOf: (key: string) => string; colors: Colors }) {
  let icon: keyof typeof Ionicons.glyphMap = "ellipse-outline";
  let text = "Activity";
  const p = item.payload;
  switch (item.type) {
    case "call_logged":
      icon = "call-outline";
      text = `Call: ${OUTCOME_LABEL[p.outcome as CallOutcome] ?? String(p.outcome)}${p.note ? ` - ${String(p.note)}` : ""}`;
      break;
    case "stage_change":
      icon = "flag-outline";
      text = p.fromStatus ? `Moved to ${stageLabelOf(String(p.toStatus))}` : "Enquiry added";
      break;
    case "note_added":
      icon = "document-text-outline";
      text = String(p.body);
      break;
    case "task_created":
      icon = "alarm-outline";
      text = "Reminder scheduled";
      break;
    case "task_sent":
      icon = "send-outline";
      text = "Reminder sent";
      break;
  }
  return (
    <View style={styles.timelineRow}>
      <Ionicons name={icon} size={16} color={colors.textMuted} style={{ marginTop: 2 }} />
      <View style={{ flex: 1 }}>
        <Text style={[styles.timelineText, { color: colors.textPrimary }]}>{text}</Text>
        <Text style={[styles.helper, { color: colors.textMuted }]}>
          {new Date(item.occurredAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}
          {item.actorName ? ` · ${capitalizeFirst(item.actorName)}` : ""}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  centered: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12, padding: 24 },
  content: { padding: 16, paddingBottom: 40 },
  error: { textAlign: "center", fontSize: 15 },
  card: { borderRadius: 24, padding: 16, marginBottom: 14 },
  cardTitle: { fontSize: 15, fontWeight: "800", marginBottom: 6 },
  headRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  avatarWrap: { width: 56, height: 56, borderRadius: 28, overflow: "hidden", alignItems: "center", justifyContent: "center" },
  avatarPhoto: { width: 56, height: 56, borderRadius: 28 },
  name: { fontSize: 20, fontWeight: "800" },
  sub: { fontSize: 13, marginTop: 2 },
  pill: { borderRadius: 12, paddingHorizontal: 10, paddingVertical: 5, alignSelf: "flex-start" },
  pillText: { fontSize: 12, fontWeight: "800" },
  actionRow: { flexDirection: "row", gap: 8, marginTop: 14 },
  actionButton: { flex: 1, alignItems: "center", justifyContent: "center", gap: 3, height: 56, borderRadius: 16 },
  actionLabel: { fontSize: 12, fontWeight: "800" },
  dupRow: { gap: 6, marginTop: 6 },
  stepCard: { padding: 0, overflow: "hidden" },
  stepHead: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16, paddingVertical: 14 },
  stepGraphic: { width: 58, height: 58 },
  stepActions: { flexDirection: "row", flexWrap: "wrap", gap: 8, padding: 12 },
  stepButton: { height: 44, borderRadius: 12, borderWidth: 1.5, alignItems: "center", justifyContent: "center", paddingHorizontal: 12 },
  stepPrimaryFull: { width: "100%" },
  stepPrimaryBeside: { flexGrow: 3, flexBasis: 0 },
  stepSecondary: { flexGrow: 2, flexBasis: 0 },
  stepButtonText: { fontSize: 14, fontWeight: "800" },
  kicker: { fontSize: 11, fontWeight: "800", letterSpacing: 0.8 },
  stepTitle: { fontSize: 18, fontWeight: "800", letterSpacing: -0.3, marginTop: 2 },
  stepLine: { fontSize: 13, fontWeight: "600", marginTop: 3 },
  linkRow: { flexDirection: "row", flexWrap: "wrap", gap: 18 },
  link: { fontSize: 14, fontWeight: "700" },
  helper: { fontSize: 13 },
  sections: { paddingVertical: 4 },
  sectionRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 14 },
  sectionTitle: { fontSize: 15, fontWeight: "700" },
  sectionSummary: { flex: 1, textAlign: "right", fontSize: 13 },
  sectionBody: { paddingBottom: 14, gap: 8 },
  divider: { height: StyleSheet.hairlineWidth },
  track: { height: 8, borderRadius: 4, overflow: "hidden" },
  trackFill: { height: 8, borderRadius: 4 },
  outlineButton: { borderWidth: 1.5, borderRadius: 12, height: 44, alignItems: "center", justifyContent: "center", paddingHorizontal: 16, marginTop: 4 },
  outlineText: { fontSize: 14, fontWeight: "700" },
  noteInput: { borderRadius: 12, padding: 12, minHeight: 70, fontSize: 15, textAlignVertical: "top" },
  noteRow: { paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, gap: 2 },
  noteBody: { fontSize: 14 },
  factRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, paddingVertical: 6 },
  factLabel: { fontSize: 13 },
  factValue: { fontSize: 14, fontWeight: "600", flexShrink: 1, textAlign: "right" },
  timelineRow: { flexDirection: "row", gap: 10, paddingVertical: 6 },
  timelineText: { fontSize: 14 },
  moreWrap: { borderRadius: 16, borderWidth: 1, overflow: "hidden", marginBottom: 12 },
  moreToggle: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, height: 48 },
  moreList: { paddingHorizontal: 14 },
  optionRow: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 48 },
  optionLabel: { flex: 1, fontSize: 14, fontWeight: "700" },
  moreText: { fontSize: 14, fontWeight: "700" },
});
