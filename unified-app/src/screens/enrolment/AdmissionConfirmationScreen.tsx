import { useCallback, useEffect, useRef, useState } from "react";
import { View, Text, TextInput, Pressable, StyleSheet, ScrollView, ActivityIndicator, Animated } from "react-native";
import { NativeStackScreenProps } from "@react-navigation/native-stack";
import { Ionicons } from "@expo/vector-icons";
import { RootStackParamList } from "../../navigation/types";
import { useAuth } from "../../context/AuthContext";
import { useToast } from "../../context/ToastContext";
import { describeError } from "../../utils/errorMessage";
import { useTheme } from "../../theme/ThemeContext";
import { Screen } from "../../components/Screen";
import { StageRail } from "../../components/StageRail";
import { DocumentChecklist, requiredDocumentCompletion, ChecklistItem, FALLBACK_DOCUMENT_CHECKLIST } from "../../components/DocumentChecklist";
import { DynamicFormFields } from "../../components/DynamicFormFields";
import { DatePicker } from "../../components/DatePicker";
import { FieldError } from "../../components/FieldError";
import { useFormErrors } from "../../hooks/useForm";
import { rules, phoneInput } from "../../utils/validation";
import { api, ClassSection, EnquiryDocument, AdmissionInfo, DocumentType, PipelineStage, FormField } from "../../api/client";
import { capitalizeFirst } from "../../utils/text";

const DRAFT_SAVE_DELAY_MS = 800;

type WizardStep = "student" | "guardian" | "details" | "documents" | "review";

const WIZARD_STEPS: PipelineStage[] = [
  { id: "student", key: "student", label: "Student", order: 0, isTerminal: false, isConverted: false },
  { id: "guardian", key: "guardian", label: "Guardian", order: 1, isTerminal: false, isConverted: false },
  { id: "details", key: "details", label: "Details", order: 2, isTerminal: false, isConverted: false },
  { id: "documents", key: "documents", label: "Documents", order: 3, isTerminal: false, isConverted: false },
  { id: "review", key: "review", label: "Review", order: 4, isTerminal: false, isConverted: false },
];

// Fixed AdmissionDraft keys already modelled as first-class inputs below -
// everything else on the draft/admission_detail FormField set is a dynamic
// key rendered via DynamicFormFields (Docs/Dev/GrowthEngine_Rebuild_Plan.md
// Phase 2).
const ADMISSION_DRAFT_FIXED_KEYS = new Set([
  "fullName",
  "dateOfBirth",
  "classSectionId",
  "guardianName",
  "guardianContact",
  "admissionDate",
]);

type Props = NativeStackScreenProps<RootStackParamList, "AdmissionConfirmation">;

export function AdmissionConfirmationScreen({ route, navigation }: Props) {
  const { enquiryId } = route.params;
  // "apply" fills the application and moves the lead to Applied; "join"
  // confirms joining (class + date) and creates the student.
  const [enquiryStatus, setEnquiryStatus] = useState<string | null>(null);
  const mode: "apply" | "join" =
    route.params.mode ?? (enquiryStatus === "application" || enquiryStatus === "admitted" || enquiryStatus === "enrolled" ? "join" : "apply");
  const { accessToken } = useAuth();
  const toast = useToast();
  const { colors, cardShadow, pressedOpacity } = useTheme();

  const [isLoadingContext, setIsLoadingContext] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [admission, setAdmission] = useState<AdmissionInfo | null>(null);
  const [classSections, setClassSections] = useState<ClassSection[]>([]);
  const [documents, setDocuments] = useState<EnquiryDocument[]>([]);
  const [step, setStep] = useState<WizardStep>("student");
  const [detailFields, setDetailFields] = useState<FormField[]>([]);
  const [dynamicValues, setDynamicValues] = useState<Record<string, unknown>>({});
  const [checklist, setChecklist] = useState<ChecklistItem[]>(FALLBACK_DOCUMENT_CHECKLIST);

  const [fullName, setFullName] = useState("");
  const [dateOfBirth, setDateOfBirth] = useState("");
  const [classSectionId, setClassSectionId] = useState<string | null>(null);
  const [guardianName, setGuardianName] = useState("");
  const [guardianContact, setGuardianContact] = useState("");
  const [admissionDate, setAdmissionDate] = useState(new Date().toISOString().slice(0, 10));
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draftSavedAt, setDraftSavedAt] = useState<Date | null>(null);
  const [docError, setDocError] = useState<string | null>(null);

  const [fullNameFocused, setFullNameFocused] = useState(false);
  const [guardianNameFocused, setGuardianNameFocused] = useState(false);
  const [guardianContactFocused, setGuardianContactFocused] = useState(false);

  // Rules mirror backend/src/lib/validation.ts; field names match the API's.
  // Name / guardian fall back to the enquiry's own values when left empty, so
  // they are only checked when filled in.
  const v = useFormErrors(
    { fullName, dateOfBirth, guardianName, guardianContact, admissionDate },
    {
      fullName: rules.personName("Student name", false),
      dateOfBirth: rules.dateOfBirth("Date of birth"),
      guardianName: rules.personName("Guardian name", false),
      guardianContact: rules.phone(false, "Guardian phone number"),
      admissionDate: (value) => {
        const basic = rules.date("Admission date")(value);
        if (basic) return basic;
        if (dateOfBirth && !rules.date("")(dateOfBirth) && value < dateOfBirth) return "Admission date cannot be before the date of birth";
        return null;
      },
    }
  );

  const buttonScale = useRef(new Animated.Value(1)).current;
  const isHydrated = useRef(false);

  const loadDocuments = useCallback(async () => {
    if (!accessToken) return;
    try {
      setDocuments(await api.listDocuments(accessToken, enquiryId));
    } catch {
    }
  }, [accessToken, enquiryId]);

  useEffect(() => {
    if (!accessToken) return;
    (async () => {
      try {
        const [enquiryRes, sections, admissionInfo, checklistResult] = await Promise.all([
          api.getEnquiry(accessToken, enquiryId),
          api.listClassSections(accessToken),
          api.getEnquiryAdmission(accessToken, enquiryId),
          api.getFormDefinition(accessToken, "document_checklist").catch(() => null),
        ]);
        setClassSections(sections);
        setAdmission(admissionInfo);
        setEnquiryStatus(enquiryRes.data?.status ?? null);
        setDetailFields(admissionInfo.fields ?? []);
        if (checklistResult && checklistResult.fields.length > 0) {
          setChecklist(checklistResult.fields.map((f) => ({ key: f.key, label: f.label, required: f.isRequired })));
        }

        const draft = admissionInfo.draft;
        const stub = admissionInfo.studentStub;
        if (draft) {
          const dynamic: Record<string, unknown> = {};
          for (const [key, value] of Object.entries(draft)) {
            if (!ADMISSION_DRAFT_FIXED_KEYS.has(key)) dynamic[key] = value;
          }
          setDynamicValues(dynamic);
        }
        if (stub) {
          setFullName(stub.fullName);
          setDateOfBirth(stub.dateOfBirth.slice(0, 10));
          setClassSectionId(stub.classSectionId);
          setGuardianName(stub.guardianName);
          setGuardianContact(stub.guardianContact);
          setAdmissionDate(stub.admissionDate.slice(0, 10));
        } else {
          const enquiry = enquiryRes.data;
          setFullName(draft?.fullName ?? enquiry?.studentName ?? "");
          setDateOfBirth(draft?.dateOfBirth ?? enquiry?.studentDateOfBirth?.slice(0, 10) ?? "");
          const matching = enquiry?.gradeInterest ? sections.find((cs) => cs.className === enquiry.gradeInterest) : undefined;
          setClassSectionId(draft?.classSectionId ?? matching?.id ?? null);
          setGuardianName(draft?.guardianName ?? enquiry?.contactName ?? "");
          setGuardianContact(draft?.guardianContact ?? enquiry?.contactPhone ?? "");
          setAdmissionDate(draft?.admissionDate ?? new Date().toISOString().slice(0, 10));
        }
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : "Failed to load admission details");
      } finally {
        setIsLoadingContext(false);
        setTimeout(() => {
          isHydrated.current = true;
        }, 0);
      }
    })();
    loadDocuments();
  }, [accessToken, enquiryId, loadDocuments]);

  useEffect(() => {
    if (!isHydrated.current || !accessToken || admission?.confirmed) return;
    const timer = setTimeout(() => {
      api
        .saveAdmissionDraft(accessToken, enquiryId, {
          fullName: fullName || undefined,
          dateOfBirth: dateOfBirth || undefined,
          classSectionId: classSectionId || undefined,
          guardianName: guardianName || undefined,
          guardianContact: guardianContact || undefined,
          admissionDate: admissionDate || undefined,
          ...dynamicValues,
        })
        .then(() => setDraftSavedAt(new Date()))
        .catch(() => {
        });
    }, DRAFT_SAVE_DELAY_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fullName, dateOfBirth, classSectionId, guardianName, guardianContact, admissionDate, dynamicValues]);

  function setDynamicValue(key: string, value: unknown) {
    setDynamicValues((prev) => ({ ...prev, [key]: value }));
  }

  async function uploadChecklistDocument(file: { uri: string; name: string; mimeType: string }, documentType: DocumentType) {
    if (!accessToken) return;
    setDocError(null);
    try {
      await api.uploadDocument(accessToken, enquiryId, file, documentType);
      toast.success("Document uploaded");
      await loadDocuments();
    } catch (err) {
      setDocError(err instanceof Error ? err.message : "Failed to upload document");
      throw err;
    }
  }

  function handlePressIn() {
    Animated.spring(buttonScale, { toValue: 0.96, useNativeDriver: true }).start();
  }

  function handlePressOut() {
    Animated.spring(buttonScale, { toValue: 1, useNativeDriver: true }).start();
  }

  async function submitApplication() {
    if (!accessToken) return;
    if (!v.submit()) {
      setError("Please fix the highlighted fields");
      setStep(v.errors.fullName || v.errors.dateOfBirth ? "student" : "guardian");
      return;
    }
    setIsSaving(true);
    setError(null);
    try {
      await api.saveAdmissionDraft(accessToken, enquiryId, {
        fullName: fullName || undefined,
        dateOfBirth: dateOfBirth || undefined,
        classSectionId: classSectionId || undefined,
        guardianName: guardianName || undefined,
        guardianContact: guardianContact || undefined,
        admissionDate: admissionDate || undefined,
        ...dynamicValues,
      });
      const alreadyApplied = enquiryStatus === "application" || enquiryStatus === "admitted";
      if (!alreadyApplied) await api.updateEnquiry(accessToken, enquiryId, { status: "application" });
      toast.success(alreadyApplied ? "Application saved" : "Application submitted");
      navigation.goBack();
    } catch (err) {
      setError(describeError(err, "Couldn't submit the application"));
    } finally {
      setIsSaving(false);
    }
  }

  async function submit() {
    if (!accessToken) return;
    if (mode === "apply") return submitApplication();
    const valid = v.submit();
    if (!valid || !classSectionId) {
      setError(!classSectionId ? "Choose a class / section" : "Please fix the highlighted fields");
      const studentStepBad = !!v.errors.fullName || !!v.errors.dateOfBirth || !classSectionId;
      setStep(studentStepBad ? "student" : "guardian");
      return;
    }
    setIsSaving(true);
    setError(null);
    try {
      await api.confirmAdmission(accessToken, enquiryId, {
        fullName: fullName || undefined,
        dateOfBirth,
        classSectionId,
        guardianName: guardianName || undefined,
        guardianContact: guardianContact || undefined,
        admissionDate,
      });
      toast.success("Joined - student record created");
      navigation.replace("EnquiryDetail", { enquiryId });
    } catch (err) {
      if (v.applyServerError(err)) {
        setError("Please fix the highlighted fields");
        setStep(err && typeof err === "object" && "fields" in err && ((err as { fields?: Record<string, string> }).fields?.fullName || (err as { fields?: Record<string, string> }).fields?.dateOfBirth) ? "student" : "guardian");
      } else {
        toast.error(describeError(err, "Failed to confirm admission"));
      }
    } finally {
      setIsSaving(false);
    }
  }

  if (isLoadingContext) {
    return (
      <Screen edges={["bottom"]} style={styles.centered}>
        <ActivityIndicator color={colors.accent} />
      </Screen>
    );
  }

  if (loadError || !admission) {
    return (
      <Screen edges={["bottom"]} style={styles.centered}>
        <Text style={[styles.error, { color: colors.danger }]}>{loadError ?? "Admission details not found"}</Text>
      </Screen>
    );
  }

  // Admission-detail prep is always unlocked (see backend comment on
  // admissionSummary.unlocked) - filling these fields in advance is what
  // lets an enquiry reach Application in the first place, so there is no
  // "not started yet" locked state to gate here anymore.
  const isConfirmed = admission.confirmed;
  const selectedClassSection = classSections.find((cs) => cs.id === classSectionId);
  const docCompletion = requiredDocumentCompletion(documents, checklist);

  if (isConfirmed) {
    return (
      <Screen edges={["bottom"]}>
        <ScrollView style={styles.container} contentContainerStyle={styles.content}>
          <View style={[styles.confirmedBanner, { backgroundColor: colors.accentSoft, borderColor: colors.accent }]}>
            <Ionicons name="checkmark-circle" size={20} color={colors.accent} />
            <Text style={[styles.confirmedBannerText, { color: colors.textPrimary }]}>
              Confirmed{admission.completedAt ? ` on ${new Date(admission.completedAt).toLocaleDateString("en-IN")}` : ""}
            </Text>
          </View>

          <View style={[styles.card, { backgroundColor: colors.surface, borderWidth: 0 }, cardShadow]}>
            <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>Student</Text>
            <ReviewRow label="Full name" value={fullName} colors={colors} />
            <ReviewRow label="Date of birth" value={dateOfBirth} colors={colors} />
            <ReviewRow label="Class / section" value={selectedClassSection ? `${capitalizeFirst(selectedClassSection.className)} ${capitalizeFirst(selectedClassSection.sectionName)}` : "—"} colors={colors} />
          </View>

          <View style={[styles.card, { backgroundColor: colors.surface, borderWidth: 0 }, cardShadow]}>
            <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>Guardian</Text>
            <ReviewRow label="Name" value={guardianName} colors={colors} />
            <ReviewRow label="Contact" value={guardianContact} colors={colors} />
            <ReviewRow label="Admission date" value={admissionDate} colors={colors} />
          </View>

          <View style={[styles.card, { backgroundColor: colors.surface, borderWidth: 0 }, cardShadow]}>
            <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>Documents</Text>
            <DocumentChecklist documents={documents} checklist={checklist} onUpload={uploadChecklistDocument} readOnly />
          </View>
        </ScrollView>
      </Screen>
    );
  }

  return (
    <Screen edges={["bottom"]}>
      <ScrollView style={styles.container} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.titleSection}>
          <Text style={[styles.subtitle, { color: colors.textMuted }]}>
            {mode === "apply"
              ? "Fill what the family has now - it saves as you go. Submit when it's complete."
              : "Choose the class and joining date. This creates the student's record."}
          </Text>
        </View>

        {draftSavedAt ? (
          <View style={styles.draftSavedRow}>
            <Ionicons name="cloud-done-outline" size={14} color={colors.textMuted} />
            <Text style={[styles.draftSavedText, { color: colors.textMuted }]}>
              Draft saved {draftSavedAt.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}
            </Text>
          </View>
        ) : null}

        <View style={styles.stepRailWrap}>
          <StageRail
            stages={detailFields.length > 0 ? WIZARD_STEPS : WIZARD_STEPS.filter((s) => s.key !== "details")}
            currentKey={step}
            onSelect={(key) => setStep(key as WizardStep)}
          />
        </View>

        {step === "student" ? (
          <View style={[styles.card, { backgroundColor: colors.surface, borderWidth: 0 }, cardShadow]}>
            <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>Student Details</Text>

            <Text style={[styles.label, { color: colors.textSecondary }]}>Full name</Text>
            <View style={[styles.inputRow, { backgroundColor: colors.surfaceRaised, borderColor: v.error("fullName") ? colors.danger : fullNameFocused ? colors.accent : colors.border }]}>
              <Ionicons name="person-outline" size={16} color={fullNameFocused ? colors.accent : colors.textMuted} style={styles.inputIcon} />
              <TextInput
                style={[styles.input, { color: colors.textPrimary }]}
                value={fullName}
                onChangeText={setFullName}
                placeholder="Student's full name"
                placeholderTextColor={colors.textMuted}
                autoCapitalize="words"
                maxLength={80}
                onFocus={() => setFullNameFocused(true)}
                onBlur={() => {
                  setFullNameFocused(false);
                  v.blur("fullName");
                }}
              />
            </View>
            <FieldError message={v.error("fullName")} />

            <Text style={[styles.label, { color: colors.textSecondary }]}>Date of birth</Text>
            <DatePicker
              value={dateOfBirth}
              onChange={(d) => {
                setDateOfBirth(d);
                v.blur("dateOfBirth");
              }}
              placeholder="Select date of birth"
            />
            <FieldError message={v.error("dateOfBirth")} />

            <Text style={[styles.label, { color: colors.textSecondary }]}>Class / section</Text>
            {classSections.length === 0 ? (
              <Text style={[styles.meta, { color: colors.textMuted }]}>No class sections configured for the current academic year</Text>
            ) : (
              <View style={styles.chipRow}>
                {classSections.map((cs) => {
                  const active = classSectionId === cs.id;
                  return (
                    <Pressable
                      key={cs.id}
                      style={({ pressed }) => [
                        styles.chip,
                        { backgroundColor: active ? colors.accent : colors.surfaceRaised, borderColor: active ? colors.accent : colors.border },
                        pressed && { opacity: pressedOpacity },
                      ]}
                      onPress={() => setClassSectionId(cs.id)}
                      accessibilityRole="button"
                    >
                      <Text style={[styles.chipText, { color: active ? colors.accentOn : colors.textSecondary }]}>
                        {capitalizeFirst(cs.className)} {capitalizeFirst(cs.sectionName)}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            )}

            <StepNavRow onNext={() => setStep("guardian")} colors={colors} pressedOpacity={pressedOpacity} />
          </View>
        ) : null}

        {step === "guardian" ? (
          <View style={[styles.card, { backgroundColor: colors.surface, borderWidth: 0 }, cardShadow]}>
            <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>Guardian Details</Text>

            <Text style={[styles.label, { color: colors.textSecondary }]}>Guardian name</Text>
            <View style={[styles.inputRow, { backgroundColor: colors.surfaceRaised, borderColor: v.error("guardianName") ? colors.danger : guardianNameFocused ? colors.accent : colors.border }]}>
              <Ionicons name="people-outline" size={16} color={guardianNameFocused ? colors.accent : colors.textMuted} style={styles.inputIcon} />
              <TextInput
                style={[styles.input, { color: colors.textPrimary }]}
                value={guardianName}
                onChangeText={setGuardianName}
                placeholder="Guardian's name"
                placeholderTextColor={colors.textMuted}
                autoCapitalize="words"
                maxLength={80}
                onFocus={() => setGuardianNameFocused(true)}
                onBlur={() => {
                  setGuardianNameFocused(false);
                  v.blur("guardianName");
                }}
              />
            </View>
            <FieldError message={v.error("guardianName")} />

            <Text style={[styles.label, { color: colors.textSecondary }]}>Guardian contact</Text>
            <View style={[styles.inputRow, { backgroundColor: colors.surfaceRaised, borderColor: v.error("guardianContact") ? colors.danger : guardianContactFocused ? colors.accent : colors.border }]}>
              <Ionicons name="call-outline" size={16} color={guardianContactFocused ? colors.accent : colors.textMuted} style={styles.inputIcon} />
              <TextInput
                style={[styles.input, { color: colors.textPrimary }]}
                value={guardianContact}
                onChangeText={(t) => setGuardianContact(phoneInput(t))}
                placeholder="10-digit mobile number"
                placeholderTextColor={colors.textMuted}
                keyboardType="phone-pad"
                autoComplete="tel"
                maxLength={16}
                onFocus={() => setGuardianContactFocused(true)}
                onBlur={() => {
                  setGuardianContactFocused(false);
                  v.blur("guardianContact");
                }}
              />
            </View>
            <FieldError message={v.error("guardianContact")} />

            <Text style={[styles.label, { color: colors.textSecondary }]}>Admission date</Text>
            <DatePicker
              value={admissionDate}
              onChange={(d) => {
                setAdmissionDate(d);
                v.blur("admissionDate");
              }}
            />
            <FieldError message={v.error("admissionDate")} />

            <StepNavRow onBack={() => setStep("student")} onNext={() => setStep(detailFields.length > 0 ? "details" : "documents")} colors={colors} pressedOpacity={pressedOpacity} />
          </View>
        ) : null}

        {step === "details" && detailFields.length > 0 ? (
          <View style={[styles.card, { backgroundColor: colors.surface, borderWidth: 0 }, cardShadow]}>
            <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>Additional Details</Text>
            <DynamicFormFields fields={detailFields} values={dynamicValues} onChange={setDynamicValue} />

            <StepNavRow onBack={() => setStep("guardian")} onNext={() => setStep("documents")} colors={colors} pressedOpacity={pressedOpacity} />
          </View>
        ) : null}

        {step === "documents" ? (
          <View style={[styles.card, { backgroundColor: colors.surface, borderWidth: 0 }, cardShadow]}>
            <View style={styles.docHeaderRow}>
              <Text style={[styles.cardTitle, { color: colors.textPrimary, marginBottom: 0 }]}>Documents</Text>
              <Text style={[styles.docCompletionText, { color: colors.textMuted }]}>
                {docCompletion.done}/{docCompletion.total} required
              </Text>
            </View>
            <DocumentChecklist documents={documents} checklist={checklist} onUpload={uploadChecklistDocument} />
            {docError ? <Text style={[styles.error, { color: colors.danger, marginTop: 8 }]}>{docError}</Text> : null}

            <StepNavRow onBack={() => setStep(detailFields.length > 0 ? "details" : "guardian")} onNext={() => setStep("review")} colors={colors} pressedOpacity={pressedOpacity} />
          </View>
        ) : null}

        {step === "review" ? (
          <>
            <View style={[styles.card, { backgroundColor: colors.surface, borderWidth: 0 }, cardShadow]}>
              <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>Review</Text>

              <Text style={[styles.reviewSectionLabel, { color: colors.textMuted }]}>Student</Text>
              <ReviewRow label="Full name" value={fullName || "—"} colors={colors} />
              <ReviewRow label="Date of birth" value={dateOfBirth || "—"} colors={colors} />
              <ReviewRow label="Class / section" value={selectedClassSection ? `${capitalizeFirst(selectedClassSection.className)} ${capitalizeFirst(selectedClassSection.sectionName)}` : "—"} colors={colors} />

              <Text style={[styles.reviewSectionLabel, { color: colors.textMuted, marginTop: 14 }]}>Guardian</Text>
              <ReviewRow label="Name" value={guardianName || "—"} colors={colors} />
              <ReviewRow label="Contact" value={guardianContact || "—"} colors={colors} />
              <ReviewRow label="Admission date" value={admissionDate || "—"} colors={colors} />

              {detailFields.length > 0 ? (
                <>
                  <Text style={[styles.reviewSectionLabel, { color: colors.textMuted, marginTop: 14 }]}>Additional Details</Text>
                  {detailFields.map((field) => {
                    const rawValue = dynamicValues[field.key];
                    const display = Array.isArray(rawValue)
                      ? rawValue.join(", ") || "—"
                      : typeof rawValue === "boolean"
                        ? (rawValue ? "Yes" : "No")
                        : rawValue === undefined || rawValue === null || rawValue === ""
                          ? "—"
                          : String(rawValue);
                    return <ReviewRow key={field.id} label={field.label} value={display} colors={colors} />;
                  })}
                </>
              ) : null}

              <Text style={[styles.reviewSectionLabel, { color: colors.textMuted, marginTop: 14 }]}>Documents</Text>
              <ReviewRow
                label="Required documents"
                value={`${docCompletion.done}/${docCompletion.total} added`}
                colors={colors}
                warn={docCompletion.done < docCompletion.total}
              />
            </View>

            {error ? <Text style={[styles.error, { color: colors.danger }]}>{error}</Text> : null}

            <Animated.View style={{ transform: [{ scale: buttonScale }] }}>
              <Pressable
                onPressIn={handlePressIn}
                onPressOut={handlePressOut}
                style={({ pressed }) => [
                  styles.saveButton,
                  { backgroundColor: colors.accent },
                  cardShadow,
                  (isSaving || pressed) && styles.saveButtonDisabled,
                ]}
                onPress={submit}
                disabled={isSaving}
                accessibilityRole="button"
              >
                {isSaving ? (
                  <ActivityIndicator color={colors.accentOn} />
                ) : (
                  <View style={styles.buttonInner}>
                    <Ionicons name="checkmark-circle-outline" size={18} color={colors.accentOn} />
                    <Text style={[styles.saveButtonText, { color: colors.accentOn }]}>{mode === "apply" ? "Submit application" : "Confirm joining"}</Text>
                  </View>
                )}
              </Pressable>
            </Animated.View>

            <Pressable onPress={() => setStep("documents")} style={({ pressed }) => [styles.backLink, pressed && { opacity: pressedOpacity }]} accessibilityRole="button">
              <Text style={[styles.backLinkText, { color: colors.textSecondary }]}>Back to Documents</Text>
            </Pressable>
          </>
        ) : null}
      </ScrollView>
    </Screen>
  );
}

function StepNavRow({
  onBack,
  onNext,
  colors,
  pressedOpacity,
}: {
  onBack?: () => void;
  onNext: () => void;
  colors: ReturnType<typeof useTheme>["colors"];
  pressedOpacity: number;
}) {
  return (
    <View style={styles.stepNavRow}>
      {onBack ? (
        <Pressable
          onPress={onBack}
          style={({ pressed }) => [styles.stepNavButton, { borderColor: colors.border }, pressed && { opacity: pressedOpacity }]}
          accessibilityRole="button"
        >
          <Text style={[styles.stepNavButtonText, { color: colors.textSecondary }]}>Back</Text>
        </Pressable>
      ) : (
        <View style={styles.stepNavButton} />
      )}
      <Pressable
        onPress={onNext}
        style={({ pressed }) => [styles.stepNavButton, styles.stepNavButtonPrimary, { backgroundColor: colors.accent }, pressed && { opacity: pressedOpacity }]}
        accessibilityRole="button"
      >
        <Text style={[styles.stepNavButtonText, { color: colors.accentOn }]}>Next</Text>
      </Pressable>
    </View>
  );
}

function ReviewRow({
  label,
  value,
  colors,
  warn,
}: {
  label: string;
  value: string;
  colors: ReturnType<typeof useTheme>["colors"];
  warn?: boolean;
}) {
  return (
    <View style={styles.reviewRow}>
      <Text style={[styles.reviewLabel, { color: colors.textMuted }]}>{label}</Text>
      <Text style={[styles.reviewValue, { color: warn ? colors.warning : colors.textPrimary }]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: 16, paddingBottom: 32 },
  centered: { justifyContent: "center", alignItems: "center" },
  titleSection: { marginBottom: 12 },
  title: { fontSize: 24, fontWeight: "800", letterSpacing: -0.5 },
  subtitle: { fontSize: 13, marginTop: 2, fontWeight: "500" },
  draftSavedRow: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 12 },
  draftSavedText: { fontSize: 12, fontWeight: "600" },
  stepRailWrap: { marginBottom: 16 },
  confirmedBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderWidth: 1,
    borderRadius: 14,
    padding: 12,
    marginBottom: 16,
  },
  confirmedBannerText: { fontSize: 13, fontWeight: "700" },
  card: { borderWidth: 1, borderRadius: 16, padding: 16, marginBottom: 16 },
  cardTitle: { fontSize: 15, fontWeight: "800", textTransform: "uppercase", letterSpacing: 0.3, marginBottom: 8 },
  docHeaderRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 4 },
  docCompletionText: { fontSize: 12, fontWeight: "700" },
  label: { marginTop: 10, marginBottom: 6, fontSize: 12, fontWeight: "700" },
  inputRow: { flexDirection: "row", alignItems: "center", borderWidth: 1, borderRadius: 8, paddingHorizontal: 10, height: 42 },
  inputIcon: { marginRight: 8 },
  input: { flex: 1, height: "100%", fontSize: 14, paddingVertical: 0 },
  meta: { fontSize: 13, marginTop: 6 },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 6 },
  chip: {
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 5,
    height: 30,
    justifyContent: "center",
    alignItems: "center",
  },
  chipText: { fontSize: 12, fontWeight: "700" },
  error: { textAlign: "center", marginTop: 12 },
  saveButton: { borderRadius: 10, height: 48, alignItems: "center", marginTop: 4, justifyContent: "center" },
  saveButtonDisabled: { opacity: 0.6 },
  buttonInner: { flexDirection: "row", alignItems: "center", gap: 8 },
  saveButtonText: { fontSize: 15, fontWeight: "700" },
  backLink: { alignItems: "center", marginTop: 14 },
  backLinkText: { fontSize: 13, fontWeight: "700" },
  stepNavRow: { flexDirection: "row", gap: 10, marginTop: 18 },
  stepNavButton: { flex: 1, minHeight: 44, borderRadius: 10, borderWidth: 1, borderColor: "transparent", alignItems: "center", justifyContent: "center" },
  stepNavButtonPrimary: { borderWidth: 0 },
  stepNavButtonText: { fontSize: 13, fontWeight: "800" },
  reviewSectionLabel: { fontSize: 11, fontWeight: "800", textTransform: "uppercase", letterSpacing: 0.5 },
  reviewRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingVertical: 8, borderBottomWidth: 0 },
  reviewLabel: { fontSize: 12, fontWeight: "600" },
  reviewValue: { fontSize: 13, fontWeight: "700" },
  lockedWrap: { flex: 1, padding: 16, justifyContent: "center" },
  lockedCard: { borderWidth: 1, borderRadius: 20, padding: 28, alignItems: "center" },
  lockedIconWrap: { width: 52, height: 52, borderRadius: 26, alignItems: "center", justifyContent: "center", marginBottom: 14 },
  lockedTitle: { fontSize: 17, fontWeight: "800", marginBottom: 8 },
  lockedBody: { fontSize: 13, lineHeight: 20, textAlign: "center" },
  lockedButton: { borderRadius: 10, paddingHorizontal: 20, paddingVertical: 12, marginTop: 18 },
  lockedButtonText: { fontSize: 13, fontWeight: "800" },
});
