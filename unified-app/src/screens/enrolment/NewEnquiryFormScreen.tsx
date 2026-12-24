import { ComponentProps, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type ScrollViewInstance } from "react-native";
import { NativeStackScreenProps } from "@react-navigation/native-stack";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { RootStackParamList } from "../../navigation/types";
import { useAuth } from "../../context/AuthContext";
import { useToast } from "../../context/ToastContext";
import { useTheme } from "../../theme/ThemeContext";
import { softCardShadow } from "../../theme/tokens";
import { useKeyboardOverlap } from "../../hooks/useKeyboardOverlap";
import { Screen } from "../../components/Screen";
import { DatePicker } from "../../components/DatePicker";
import { Dropdown } from "../../components/Dropdown";
import { DynamicFormFields } from "../../components/DynamicFormFields";
import { FieldError } from "../../components/FieldError";
import { Chip, ChipRow } from "../../components/leads/Chip";
import { DayChips } from "../../components/leads/DayChips";
import { useFormErrors } from "../../hooks/useForm";
import { rules, phoneInput, normalizePhone } from "../../utils/validation";
import { describeError } from "../../utils/errorMessage";
import { capitalizeFirst } from "../../utils/text";
import { SOURCE_OPTIONS, isoDay, toIsoDateTime } from "../../utils/leads";
import {
  api,
  Assignee,
  ClassSection,
  EnquiryLookupMatch,
  EnquirySource,
  FormField,
  GuardianRelation,
} from "../../api/client";

type Props = NativeStackScreenProps<RootStackParamList, "NewEnquiryForm">;

const RELATIONS: { key: GuardianRelation; label: string }[] = [
  { key: "mother", label: "Mother" },
  { key: "father", label: "Father" },
  { key: "guardian", label: "Guardian" },
];

interface Sibling {
  name: string;
  grade: string;
}

/**
 * New enquiry - five things and Save: phone (checked for repeats as you
 * type), parent, child, class, how they reached us. Everything else is
 * optional and folded away, or asked later in the journey.
 */
export function NewEnquiryFormScreen({ navigation }: Props) {
  const { accessToken, user } = useAuth();
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardOverlap({ bottomInset: insets.bottom });
  const { colors, pressedOpacity } = useTheme();

  const [contactPhone, setContactPhone] = useState("");
  const [contactName, setContactName] = useState("");
  const [relation, setRelation] = useState<GuardianRelation | null>(null);
  const [studentName, setStudentName] = useState("");
  const [gradeInterest, setGradeInterest] = useState("");
  const [siblings, setSiblings] = useState<Sibling[]>([]);
  const [source, setSource] = useState<EnquirySource | null>(null);
  const [referredBy, setReferredBy] = useState("");
  const [ownerUserId, setOwnerUserId] = useState<string>(user?.id ?? "");
  const [nextDay, setNextDay] = useState(isoDay(0));
  const [consent, setConsent] = useState(false);

  const [showMore, setShowMore] = useState(false);
  const [contactEmail, setContactEmail] = useState("");
  const [studentDateOfBirth, setStudentDateOfBirth] = useState("");
  const [formResponses, setFormResponses] = useState<Record<string, unknown>>({});

  // Set when staff say "new child, same family" for a number already on file.
  const [siblingOf, setSiblingOf] = useState<EnquiryLookupMatch | null>(null);
  const [matches, setMatches] = useState<EnquiryLookupMatch[]>([]);
  const [classSections, setClassSections] = useState<ClassSection[]>([]);
  const [intakeFields, setIntakeFields] = useState<FormField[]>([]);
  const [assignees, setAssignees] = useState<Assignee[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  const [sourceError, setSourceError] = useState<string | null>(null);
  const [siblingError, setSiblingError] = useState<string | null>(null);
  const scrollRef = useRef<ScrollViewInstance>(null);

  useEffect(() => {
    if (!accessToken) return;
    api.listClassSections(accessToken).then(setClassSections).catch(() => undefined);
    api.getFormDefinition(accessToken, "enquiry_intake").then((res) => setIntakeFields(res.fields)).catch(() => undefined);
    api.listEnquiryAssignees(accessToken).then(setAssignees).catch(() => undefined);
  }, [accessToken]);

  // Repeat check as soon as the number is complete.
  const normalizedPhone = normalizePhone(contactPhone);
  useEffect(() => {
    setSiblingOf(null);
    if (!accessToken || !normalizedPhone) {
      setMatches([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      api
        .lookupEnquiriesByPhone(accessToken, normalizedPhone)
        .then((found) => {
          if (!cancelled) setMatches(found);
        })
        .catch(() => undefined);
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [accessToken, normalizedPhone]);

  const gradeOptions = useMemo(() => {
    const seen = new Set<string>();
    return classSections.map((cs) => cs.className).filter((name) => (seen.has(name) ? false : (seen.add(name), true)));
  }, [classSections]);

  // Rules mirror backend/src/lib/validation.ts; field names match the API's.
  const v = useFormErrors(
    { contactPhone, contactName, studentName, gradeInterest, contactEmail, studentDateOfBirth },
    {
      contactPhone: rules.phone(true, "Phone number"),
      contactName: rules.personName("Parent name"),
      studentName: rules.personName("Child's name"),
      gradeInterest: rules.label("Class", true, 60),
      contactEmail: rules.email(false, "Email"),
      studentDateOfBirth: rules.dateOfBirth("Date of birth", 0, false),
    }
  );

  function addSiblingFromMatch(match: EnquiryLookupMatch) {
    setSiblingOf(match);
    if (!contactName.trim()) setContactName(match.contactName);
  }

  function updateSibling(index: number, patch: Partial<Sibling>) {
    setSiblings((list) => list.map((s, i) => (i === index ? { ...s, ...patch } : s)));
  }

  async function save() {
    if (!accessToken || isSaving) return;
    const fieldsOk = v.submit();
    const sourceOk = !!source;
    setSourceError(sourceOk ? null : "Choose how they reached you");
    const siblingsOk = siblings.every((s) => s.name.trim().length >= 2 && !!s.grade.trim());
    setSiblingError(siblingsOk ? null : "Add a name and class for each child, or remove the row");
    if (!fieldsOk || !sourceOk || !siblingsOk) {
      scrollRef.current?.scrollTo({ y: 0, animated: true });
      return;
    }

    setIsSaving(true);
    try {
      const res = await api.createEnquiry(accessToken, {
        contactPhone: contactPhone.trim(),
        contactName: contactName.trim(),
        guardianRelation: relation ?? undefined,
        studentName: studentName.trim(),
        gradeInterest: gradeInterest.trim(),
        source: source as EnquirySource,
        referredBy: source === "referral" ? referredBy.trim() || undefined : undefined,
        ownerUserId: ownerUserId || undefined,
        nextFollowUpAt: toIsoDateTime(nextDay, nextDay === isoDay(0) ? timeNow() : "10:00"),
        consentCaptured: consent,
        familyId: siblingOf?.familyId ?? undefined,
        contactEmail: contactEmail.trim() || undefined,
        studentDateOfBirth: studentDateOfBirth || undefined,
        formResponses: Object.keys(formResponses).length > 0 ? formResponses : undefined,
        siblings: siblings.length > 0 ? siblings.map((s) => ({ studentName: s.name.trim(), gradeInterest: s.grade.trim() })) : undefined,
      });
      // The earlier child had no family yet - link the two now.
      if (res.data && siblingOf && !siblingOf.familyId) {
        await api.linkEnquiryFamily(accessToken, res.data.id, { sourceEnquiryId: siblingOf.id }).catch(() => {
          toast.error("Enquiry added, but it couldn't be linked to the other child");
        });
      }
      toast.success(siblings.length > 0 ? `${siblings.length + 1} enquiries added` : "Enquiry added");
      if (res.data) navigation.replace("EnquiryDetail", { enquiryId: res.data.id });
    } catch (err) {
      if (!v.applyServerError(err)) toast.error(describeError(err, "Couldn't save the enquiry"));
    } finally {
      setIsSaving(false);
    }
  }

  const ownerOptions = assignees.map((a) => ({ key: a.id, label: a.id === user?.id ? `${capitalizeFirst(a.fullName)} (me)` : capitalizeFirst(a.fullName) }));
  const ownerLabel = ownerOptions.find((o) => o.key === ownerUserId)?.label ?? "Me";

  return (
    <Screen edges={["bottom"]}>
      <View
        ref={keyboard.ref}
        collapsable={false}
        onLayout={keyboard.onLayout}
        style={[styles.flex, keyboard.keyboardVisible && { paddingBottom: keyboard.overlap }]}
      >
        <ScrollView ref={scrollRef} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <View style={[styles.card, { backgroundColor: colors.surface }, softCardShadow]}>
            <Label text="Phone number" required colors={colors} />
            <Field
              icon="call-outline"
              value={contactPhone}
              onChangeText={(t) => setContactPhone(phoneInput(t))}
              onBlur={() => v.blur("contactPhone")}
              placeholder="10-digit mobile number"
              keyboardType="phone-pad"
              maxLength={16}
              error={!!v.error("contactPhone")}
              colors={colors}
            />
            <FieldError message={v.error("contactPhone")} />

            {siblingOf ? (
              <View style={[styles.match, { backgroundColor: colors.accentSoft }]}>
                <Text style={[styles.matchTitle, { color: colors.textPrimary }]}>
                  Same family as {capitalizeFirst(siblingOf.studentName || siblingOf.contactName)}
                </Text>
                <Pressable onPress={() => setSiblingOf(null)} hitSlop={6}>
                  <Text style={[styles.link, { color: colors.accent }]}>Undo</Text>
                </Pressable>
              </View>
            ) : matches.length > 0 ? (
              <View style={[styles.match, { backgroundColor: colors.accentSoft }]}>
                <Text style={[styles.matchTitle, { color: colors.textPrimary }]}>This number is already here</Text>
                {matches.map((m) => (
                  <View key={m.id} style={styles.matchRow}>
                    <Text style={[styles.matchText, { color: colors.textSecondary }]} numberOfLines={1}>
                      {capitalizeFirst(m.studentName || m.contactName)}
                      {m.gradeInterest ? ` · ${capitalizeFirst(m.gradeInterest)}` : ""}
                    </Text>
                    {m.canOpen ? (
                      <Pressable onPress={() => navigation.replace("EnquiryDetail", { enquiryId: m.id })} hitSlop={6}>
                        <Text style={[styles.link, { color: colors.accent }]}>Open</Text>
                      </Pressable>
                    ) : null}
                  </View>
                ))}
                <Pressable
                  onPress={() => addSiblingFromMatch(matches[0])}
                  style={({ pressed }) => [styles.matchButton, { borderColor: colors.accent }, pressed && { opacity: pressedOpacity }]}
                >
                  <Ionicons name="people-outline" size={16} color={colors.accent} />
                  <Text style={[styles.link, { color: colors.accent }]}>New child, same family</Text>
                </Pressable>
              </View>
            ) : null}

            <Label text="Parent name" required colors={colors} />
            <Field
              icon="person-outline"
              value={contactName}
              onChangeText={setContactName}
              onBlur={() => v.blur("contactName")}
              placeholder="Who are you talking to?"
              autoCapitalize="words"
              maxLength={80}
              error={!!v.error("contactName")}
              colors={colors}
            />
            <FieldError message={v.error("contactName")} />
            <ChipRow style={{ marginTop: 8 }}>
              {RELATIONS.map((r) => (
                <Chip key={r.key} label={r.label} selected={relation === r.key} onPress={() => setRelation(relation === r.key ? null : r.key)} />
              ))}
            </ChipRow>

            <Label text="Child's name" required colors={colors} />
            <Field
              icon="happy-outline"
              value={studentName}
              onChangeText={setStudentName}
              onBlur={() => v.blur("studentName")}
              placeholder="The child's name"
              autoCapitalize="words"
              maxLength={80}
              error={!!v.error("studentName")}
              colors={colors}
            />
            <FieldError message={v.error("studentName")} />

            <Label text="Class" required colors={colors} />
            <GradePicker
              options={gradeOptions}
              value={gradeInterest}
              onChange={(g) => {
                setGradeInterest(g);
                v.blur("gradeInterest");
              }}
              error={!!v.error("gradeInterest")}
              colors={colors}
            />
            <FieldError message={v.error("gradeInterest")} />

            {siblings.map((sibling, index) => (
              <View key={index} style={[styles.sibling, { borderTopColor: colors.border }]}>
                <View style={styles.siblingHead}>
                  <Text style={[styles.siblingTitle, { color: colors.textPrimary }]}>Child {index + 2}</Text>
                  <Pressable onPress={() => setSiblings((list) => list.filter((_, i) => i !== index))} hitSlop={8} accessibilityLabel="Remove child">
                    <Ionicons name="close-circle" size={22} color={colors.textMuted} />
                  </Pressable>
                </View>
                <Field
                  icon="happy-outline"
                  value={sibling.name}
                  onChangeText={(t) => updateSibling(index, { name: t })}
                  placeholder="Child's name"
                  autoCapitalize="words"
                  maxLength={80}
                  colors={colors}
                />
                <View style={{ height: 8 }} />
                <GradePicker options={gradeOptions} value={sibling.grade} onChange={(g) => updateSibling(index, { grade: g })} colors={colors} />
              </View>
            ))}
            <FieldError message={siblingError ?? undefined} />
            {siblings.length < 5 ? (
              <Pressable onPress={() => setSiblings((list) => [...list, { name: "", grade: "" }])} style={styles.addChild} hitSlop={6}>
                <Ionicons name="add-circle-outline" size={18} color={colors.accent} />
                <Text style={[styles.link, { color: colors.accent }]}>Add another child</Text>
              </Pressable>
            ) : null}
          </View>

          <View style={[styles.card, { backgroundColor: colors.surface }, softCardShadow]}>
            <Label text="How did they reach us?" required colors={colors} first />
            <ChipRow>
              {SOURCE_OPTIONS.map((s) => (
                <Chip
                  key={s.key}
                  label={s.label}
                  selected={source === s.key}
                  onPress={() => {
                    setSource(s.key);
                    setSourceError(null);
                  }}
                />
              ))}
            </ChipRow>
            <FieldError message={sourceError ?? undefined} />
            {source === "referral" ? (
              <>
                <Label text="Referred by" colors={colors} />
                <Field
                  icon="person-add-outline"
                  value={referredBy}
                  onChangeText={setReferredBy}
                  placeholder="e.g. Parent of Riya, Class 4"
                  maxLength={80}
                  colors={colors}
                />
              </>
            ) : null}

            <Label text="Next call" colors={colors} />
            <DayChips value={nextDay} onChange={setNextDay} />

            {ownerOptions.length > 1 ? (
              <>
                <Label text="Assigned to" colors={colors} />
                <Dropdown
                  title="Assign to"
                  options={ownerOptions}
                  selectedKey={ownerUserId}
                  onSelect={setOwnerUserId}
                  triggerLabel={ownerLabel}
                  triggerIcon="person-circle-outline"
                  variant="field"
                  hue={colors.accent}
                />
              </>
            ) : null}

            <Pressable
              onPress={() => setConsent((c) => !c)}
              style={({ pressed }) => [styles.consent, pressed && { opacity: pressedOpacity }]}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: consent }}
            >
              <View style={[styles.checkbox, { borderColor: consent ? colors.accent : colors.border, backgroundColor: consent ? colors.accent : "transparent" }]}>
                {consent ? <Ionicons name="checkmark" size={15} color={colors.accentOn} /> : null}
              </View>
              <Text style={[styles.consentText, { color: colors.textPrimary }]}>Parent agreed to get messages from the school</Text>
            </Pressable>
          </View>

          <Pressable onPress={() => setShowMore((s) => !s)} style={styles.moreToggle} accessibilityRole="button" accessibilityState={{ expanded: showMore }}>
            <Text style={[styles.moreText, { color: colors.textSecondary }]}>More details (optional)</Text>
            <Ionicons name={showMore ? "chevron-up" : "chevron-down"} size={18} color={colors.textSecondary} />
          </Pressable>

          {showMore ? (
            <View style={[styles.card, { backgroundColor: colors.surface }, softCardShadow]}>
              <Label text="Email" colors={colors} first />
              <Field
                icon="mail-outline"
                value={contactEmail}
                onChangeText={setContactEmail}
                onBlur={() => v.blur("contactEmail")}
                placeholder="Parent's email"
                keyboardType="email-address"
                autoCapitalize="none"
                maxLength={254}
                error={!!v.error("contactEmail")}
                colors={colors}
              />
              <FieldError message={v.error("contactEmail")} />
              <Label text="Child's date of birth" colors={colors} />
              <DatePicker
                value={studentDateOfBirth}
                onChange={(d) => {
                  setStudentDateOfBirth(d);
                  v.blur("studentDateOfBirth");
                }}
                placeholder="Select date of birth"
              />
              <FieldError message={v.error("studentDateOfBirth")} />
              {intakeFields.length > 0 ? (
                <View style={{ marginTop: 6 }}>
                  <DynamicFormFields fields={intakeFields} values={formResponses} onChange={(key, value) => setFormResponses((p) => ({ ...p, [key]: value }))} />
                </View>
              ) : null}
            </View>
          ) : null}

          <Pressable
            onPress={save}
            disabled={isSaving}
            accessibilityRole="button"
            style={({ pressed }) => [styles.save, { backgroundColor: colors.accent }, (pressed || isSaving) && { opacity: 0.6 }]}
          >
            {isSaving ? <ActivityIndicator color={colors.accentOn} /> : <Text style={[styles.saveText, { color: colors.accentOn }]}>Save enquiry</Text>}
          </Pressable>
        </ScrollView>
      </View>
    </Screen>
  );
}

function timeNow(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

type Colors = ReturnType<typeof useTheme>["colors"];

function Label({ text, required, colors, first }: { text: string; required?: boolean; colors: Colors; first?: boolean }) {
  return (
    <Text style={[styles.label, { color: colors.textSecondary }, first && { marginTop: 0 }]}>
      {text}
      {required ? <Text style={{ color: colors.danger }}> *</Text> : null}
    </Text>
  );
}

function Field({
  icon,
  colors,
  error,
  ...input
}: {
  icon: keyof typeof Ionicons.glyphMap;
  colors: Colors;
  error?: boolean;
} & ComponentProps<typeof TextInput>) {
  const [focused, setFocused] = useState(false);
  return (
    <View style={[styles.inputRow, { backgroundColor: colors.surfaceRaised, borderColor: error ? colors.danger : focused ? colors.accent : colors.border }]}>
      <Ionicons name={icon} size={17} color={focused ? colors.accent : colors.textMuted} />
      <TextInput
        {...input}
        style={[styles.input, { color: colors.textPrimary }]}
        placeholderTextColor={colors.textMuted}
        onFocus={(e) => {
          setFocused(true);
          input.onFocus?.(e);
        }}
        onBlur={(e) => {
          setFocused(false);
          input.onBlur?.(e);
        }}
      />
    </View>
  );
}

/** The school's classes as chips; a text box only if no classes are set up yet. */
function GradePicker({
  options,
  value,
  onChange,
  error,
  colors,
}: {
  options: string[];
  value: string;
  onChange: (grade: string) => void;
  error?: boolean;
  colors: Colors;
}) {
  if (options.length === 0) {
    return <Field icon="school-outline" value={value} onChangeText={onChange} placeholder="e.g. Class 3" maxLength={60} error={error} colors={colors} />;
  }
  return (
    <ChipRow>
      {options.map((grade) => (
        <Chip key={grade} label={capitalizeFirst(grade)} selected={value === grade} onPress={() => onChange(grade)} />
      ))}
    </ChipRow>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: 16, paddingBottom: 32 },
  card: { borderRadius: 24, padding: 16, marginBottom: 14 },
  label: { marginTop: 16, marginBottom: 8, fontSize: 13, fontWeight: "700" },
  inputRow: { flexDirection: "row", alignItems: "center", gap: 8, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, height: 48 },
  input: { flex: 1, height: "100%", fontSize: 15, paddingVertical: 0 },
  match: { borderRadius: 12, padding: 12, marginTop: 10, gap: 6 },
  matchTitle: { fontSize: 14, fontWeight: "800" },
  matchRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  matchText: { flex: 1, fontSize: 14 },
  matchButton: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", borderWidth: 1.5, borderRadius: 18, paddingHorizontal: 12, paddingVertical: 6, marginTop: 4 },
  link: { fontSize: 14, fontWeight: "700" },
  sibling: { marginTop: 16, paddingTop: 14, borderTopWidth: 1 },
  siblingHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 8 },
  siblingTitle: { fontSize: 14, fontWeight: "800" },
  addChild: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 16 },
  consent: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 18, paddingVertical: 4 },
  checkbox: { width: 22, height: 22, borderWidth: 1.5, borderRadius: 6, alignItems: "center", justifyContent: "center" },
  consentText: { flex: 1, fontSize: 14, fontWeight: "600" },
  moreToggle: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingVertical: 10, marginBottom: 6 },
  moreText: { fontSize: 14, fontWeight: "700" },
  save: { height: 54, borderRadius: 999, alignItems: "center", justifyContent: "center", marginTop: 8 },
  saveText: { fontSize: 16, fontWeight: "800" },
});
