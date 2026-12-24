import { useState, useRef, useEffect, useMemo } from "react";
import { View, Text, TextInput, Pressable, StyleSheet, ScrollView, ActivityIndicator, Animated } from "react-native";
import { NativeStackScreenProps } from "@react-navigation/native-stack";
import { Ionicons } from "@expo/vector-icons";
import { RootStackParamList } from "../../navigation/types";
import { useAuth } from "../../context/AuthContext";
import { useToast } from "../../context/ToastContext";
import { describeError } from "../../utils/errorMessage";
import { useTheme } from "../../theme/ThemeContext";
import { Screen } from "../../components/Screen";
import { DatePicker } from "../../components/DatePicker";
import { ProfilePhotoPicker, PickedPhoto } from "../../components/ProfilePhotoPicker";
import { DynamicFormFields } from "../../components/DynamicFormFields";
import { FieldError } from "../../components/FieldError";
import { useFormErrors } from "../../hooks/useForm";
import { rules, phoneInput } from "../../utils/validation";
import { api, EnquirySource, GuardianRelation, PossibleDuplicate, ClassSection, FormField } from "../../api/client";
import { capitalizeFirst, formatEnumLabel } from "../../utils/text";

const SOURCES: EnquirySource[] = ["walk_in", "phone", "website", "referral", "event", "social"];
const GUARDIAN_RELATIONS: GuardianRelation[] = ["mother", "father", "guardian", "other"];

type Props = NativeStackScreenProps<RootStackParamList, "NewEnquiryForm">;

export function NewEnquiryFormScreen({ navigation }: Props) {
  const { accessToken } = useAuth();
  const toast = useToast();
  const { colors, cardShadow, pressedOpacity } = useTheme();
  const [contactName, setContactName] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [source, setSource] = useState<EnquirySource>("phone");
  const [gradeInterest, setGradeInterest] = useState("");
  const [studentName, setStudentName] = useState("");
  const [studentDateOfBirth, setStudentDateOfBirth] = useState("");
  const [guardianRelation, setGuardianRelation] = useState<GuardianRelation | null>(null);
  const [guardianRelationOther, setGuardianRelationOther] = useState("");
  const [relationOtherFocused, setRelationOtherFocused] = useState(false);
  const [photoPick, setPhotoPick] = useState<PickedPhoto>({ type: "none" });
  const [consentCaptured, setConsentCaptured] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [duplicates, setDuplicates] = useState<PossibleDuplicate[]>([]);
  const [classSections, setClassSections] = useState<ClassSection[]>([]);
  const [intakeFields, setIntakeFields] = useState<FormField[]>([]);
  const [formResponses, setFormResponses] = useState<Record<string, unknown>>({});
  // A walk-in parent is at the desk, so only then do we ask for the full intake.
  const isWalkIn = source === "walk_in";

  useEffect(() => {
    if (!accessToken) return;
    api.listClassSections(accessToken).then(setClassSections).catch(() => {
    });
    api
      .getFormDefinition(accessToken, "enquiry_intake")
      .then((res) => setIntakeFields(res.fields))
      .catch(() => {
      });
  }, [accessToken]);

  function setFormResponse(key: string, value: unknown) {
    setFormResponses((prev) => ({ ...prev, [key]: value }));
  }

  const gradeOptions = useMemo(() => {
    const seen = new Set<string>();
    const options: string[] = [];
    for (const cs of classSections) {
      if (!seen.has(cs.className)) {
        seen.add(cs.className);
        options.push(cs.className);
      }
    }
    return options;
  }, [classSections]);

  // Rules mirror backend/src/lib/validation.ts; field names match the API's.
  const v = useFormErrors(
    { contactName, contactPhone, contactEmail, studentName, studentDateOfBirth, gradeInterest },
    {
      contactName: rules.personName("Contact name"),
      contactPhone: rules.phone(true, "Phone number"),
      contactEmail: rules.email(false, "Email"),
      studentName: rules.personName("Student name", false),
      studentDateOfBirth: rules.dateOfBirth("Date of birth", 0, false),
      gradeInterest: rules.label("Grade of interest", true, 60),
    }
  );

  const [nameFocused, setNameFocused] = useState(false);
  const [phoneFocused, setPhoneFocused] = useState(false);
  const [emailFocused, setEmailFocused] = useState(false);
  const [gradeFocused, setGradeFocused] = useState(false);
  const [studentNameFocused, setStudentNameFocused] = useState(false);

  const buttonScale = useRef(new Animated.Value(1)).current;

  const handlePressIn = () => {
    Animated.spring(buttonScale, {
      toValue: 0.96,
      useNativeDriver: true,
    }).start();
  };

  const handlePressOut = () => {
    Animated.spring(buttonScale, {
      toValue: 1,
      useNativeDriver: true,
    }).start();
  };

  async function save() {
    if (!accessToken) return;
    if (!v.submit()) {
      setError("Please fix the highlighted fields");
      return;
    }
    setIsSaving(true);
    setError(null);
    try {
      const res = await api.createEnquiry(accessToken, {
        contactName: contactName.trim(),
        contactPhone: contactPhone.trim(),
        contactEmail: contactEmail.trim() || undefined,
        source,
        gradeInterest: gradeInterest.trim() || undefined,
        studentName: studentName.trim() || undefined,
        studentDateOfBirth: studentDateOfBirth || undefined,
        guardianRelation: guardianRelation ?? undefined,
        guardianRelationOther: guardianRelation === "other" ? guardianRelationOther.trim() || undefined : undefined,
        consentCaptured,
        formResponses: Object.keys(formResponses).length > 0 ? formResponses : undefined,
      });
      toast.success("Enquiry added");
      const possibleDuplicates = (res.meta?.possibleDuplicates as PossibleDuplicate[]) ?? [];
      if (possibleDuplicates.length > 0) {
        setDuplicates(possibleDuplicates);
      }
      if (res.data) {
        const enquiryId = res.data.id;
        try {
          if (photoPick.type === "photo") {
            await api.uploadEnquiryPhoto(accessToken, enquiryId, photoPick);
          } else if (photoPick.type === "avatar") {
            await api.setEnquiryAvatar(accessToken, enquiryId, photoPick.avatarKey);
          }
        } catch (photoErr) {
          // The enquiry is saved; only the picture failed - say so rather than leave it looking done.
          toast.error(describeError(photoErr, "Enquiry added, but the photo couldn't be uploaded"));
        }
        navigation.replace("EnquiryDetail", { enquiryId });
      }
    } catch (err) {
      if (v.applyServerError(err)) setError("Please fix the highlighted fields");
      else toast.error(describeError(err, "Failed to save enquiry"));
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <Screen edges={["bottom"]}>
      <ScrollView style={styles.container} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {}
        <View style={styles.titleSection}>
          <Text style={[styles.title, { color: colors.textPrimary }]}>Capture a new lead</Text>
          <Text style={[styles.subtitle, { color: colors.textMuted }]}>
            Capture the essentials now, then continue at the right pace for the family.
          </Text>
        </View>

        <View style={[styles.card, { backgroundColor: colors.surface, borderWidth: 0 }, cardShadow]}>
          <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>How did they enquire?</Text>
          <View style={styles.chipRow}>
            {SOURCES.map((s) => {
              const active = source === s;
              return (
                <Pressable
                  key={s}
                  style={({ pressed }) => [
                    styles.chip,
                    { backgroundColor: active ? colors.accent : colors.surfaceRaised, borderColor: active ? colors.accent : colors.border },
                    pressed && { opacity: pressedOpacity },
                  ]}
                  onPress={() => setSource(s)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                >
                  <Text style={[styles.chipText, { color: active ? colors.accentOn : colors.textSecondary }]}>
                    {s === "walk_in" ? "Walk-in" : formatEnumLabel(s)}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <Text style={[styles.flowHint, { color: colors.textMuted }]}>
            {isWalkIn ? "Capture the full intake while the parent is here." : "Name, phone and grade are enough to save this lead and complete it later."}
          </Text>
        </View>

        {}
        {isWalkIn ? <View style={[styles.card, { backgroundColor: colors.surface, borderWidth: 0 }, cardShadow]}>
          <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>Profile photo (optional)</Text>
          <ProfilePhotoPicker value={photoPick} onChange={setPhotoPick} />
        </View> : null}

        {}
        {isWalkIn ? <View style={[styles.card, { backgroundColor: colors.surface, borderWidth: 0 }, cardShadow]}>
          <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>Student details</Text>

          <Text style={[styles.label, { color: colors.textSecondary }]}>Student name (optional)</Text>
          <View style={[styles.inputRow, { backgroundColor: colors.surfaceRaised, borderColor: v.error("studentName") ? colors.danger : studentNameFocused ? colors.accent : colors.border }]}>
            <Ionicons name="happy-outline" size={16} color={studentNameFocused ? colors.accent : colors.textMuted} style={styles.inputIcon} />
            <TextInput
              style={[styles.input, { color: colors.textPrimary }]}
              placeholder="The child's full name"
              placeholderTextColor={colors.textMuted}
              value={studentName}
              onChangeText={setStudentName}
              autoCapitalize="words"
              maxLength={80}
              onFocus={() => setStudentNameFocused(true)}
              onBlur={() => {
                setStudentNameFocused(false);
                v.blur("studentName");
              }}
            />
          </View>
          <FieldError message={v.error("studentName")} />

          <Text style={[styles.label, { color: colors.textSecondary }]}>Student date of birth (optional)</Text>
          <DatePicker
            value={studentDateOfBirth}
            onChange={(d) => {
              setStudentDateOfBirth(d);
              v.blur("studentDateOfBirth");
            }}
            placeholder="Select date of birth"
          />
          <FieldError message={v.error("studentDateOfBirth")} />
        </View> : null}

        {}
        <View style={[styles.card, { backgroundColor: colors.surface, borderWidth: 0 }, cardShadow]}>
          <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>Lead details</Text>

          <Text style={[styles.label, { color: colors.textSecondary }]}>Contact name</Text>
          <View style={[styles.inputRow, { backgroundColor: colors.surfaceRaised, borderColor: v.error("contactName") ? colors.danger : nameFocused ? colors.accent : colors.border }]}>
            <Ionicons name="person-outline" size={16} color={nameFocused ? colors.accent : colors.textMuted} style={styles.inputIcon} />
            <TextInput
              style={[styles.input, { color: colors.textPrimary }]}
              placeholder="Full name of contact"
              placeholderTextColor={colors.textMuted}
              value={contactName}
              onChangeText={setContactName}
              autoCapitalize="words"
              autoComplete="name"
              maxLength={80}
              onFocus={() => setNameFocused(true)}
              onBlur={() => {
                setNameFocused(false);
                v.blur("contactName");
              }}
            />
          </View>
          <FieldError message={v.error("contactName")} />

          <Text style={[styles.label, { color: colors.textSecondary }]}>Phone number</Text>
          <View style={[styles.inputRow, { backgroundColor: colors.surfaceRaised, borderColor: v.error("contactPhone") ? colors.danger : phoneFocused ? colors.accent : colors.border }]}>
            <Ionicons name="call-outline" size={16} color={phoneFocused ? colors.accent : colors.textMuted} style={styles.inputIcon} />
            <TextInput
              style={[styles.input, { color: colors.textPrimary }]}
              placeholder="10-digit mobile number"
              placeholderTextColor={colors.textMuted}
              value={contactPhone}
              onChangeText={(t) => setContactPhone(phoneInput(t))}
              keyboardType="phone-pad"
              autoComplete="tel"
              maxLength={16}
              onFocus={() => setPhoneFocused(true)}
              onBlur={() => {
                setPhoneFocused(false);
                v.blur("contactPhone");
              }}
            />
          </View>
          <FieldError message={v.error("contactPhone")} />

          <Text style={[styles.label, { color: colors.textSecondary }]}>Email address (optional)</Text>
          <View style={[styles.inputRow, { backgroundColor: colors.surfaceRaised, borderColor: v.error("contactEmail") ? colors.danger : emailFocused ? colors.accent : colors.border }]}>
            <Ionicons name="mail-outline" size={16} color={emailFocused ? colors.accent : colors.textMuted} style={styles.inputIcon} />
            <TextInput
              style={[styles.input, { color: colors.textPrimary }]}
              placeholder="Contact email address"
              placeholderTextColor={colors.textMuted}
              value={contactEmail}
              onChangeText={setContactEmail}
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="email"
              maxLength={254}
              onFocus={() => setEmailFocused(true)}
              onBlur={() => {
                setEmailFocused(false);
                v.blur("contactEmail");
              }}
            />
          </View>
          <FieldError message={v.error("contactEmail")} />

          <Text style={[styles.label, { color: colors.textSecondary }]}>Relationship to student (optional)</Text>
          <View style={styles.chipRow}>
            {GUARDIAN_RELATIONS.map((relation) => {
              const active = guardianRelation === relation;
              return (
                <Pressable
                  key={relation}
                  style={({ pressed }) => [
                    styles.chip,
                    { backgroundColor: active ? colors.accent : colors.surfaceRaised, borderColor: active ? colors.accent : colors.border },
                    pressed && { opacity: pressedOpacity },
                  ]}
                  onPress={() => setGuardianRelation(active ? null : relation)}
                  accessibilityRole="button"
                >
                  <Text style={[styles.chipText, { color: active ? colors.accentOn : colors.textSecondary }]}>{relation}</Text>
                </Pressable>
              );
            })}
          </View>
          {guardianRelation === "other" ? (
            <View style={[styles.inputRow, { backgroundColor: colors.surfaceRaised, borderColor: relationOtherFocused ? colors.accent : colors.border, marginTop: 10 }]}>
              <Ionicons name="people-outline" size={16} color={relationOtherFocused ? colors.accent : colors.textMuted} style={styles.inputIcon} />
              <TextInput
                style={[styles.input, { color: colors.textPrimary }]}
                placeholder="e.g. Uncle, Grandmother"
                placeholderTextColor={colors.textMuted}
                value={guardianRelationOther}
                onChangeText={setGuardianRelationOther}
                autoCapitalize="words"
                maxLength={60}
                onFocus={() => setRelationOtherFocused(true)}
                onBlur={() => setRelationOtherFocused(false)}
              />
            </View>
          ) : null}
        </View>

        {}
        <View style={[styles.card, { backgroundColor: colors.surface, borderWidth: 0 }, cardShadow]}>
          <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>Preferences & Context</Text>

          <Text style={[styles.label, { color: colors.textSecondary }]}>Grade of interest</Text>
          {gradeOptions.length > 0 ? (
            <View style={styles.chipRow}>
              {gradeOptions.map((grade) => {
                const active = gradeInterest === grade;
                return (
                  <Pressable
                    key={grade}
                    style={({ pressed }) => [
                      styles.chip,
                      { backgroundColor: active ? colors.accent : colors.surfaceRaised, borderColor: active ? colors.accent : colors.border },
                      pressed && { opacity: pressedOpacity },
                    ]}
                    onPress={() => setGradeInterest(grade)}
                    accessibilityRole="button"
                  >
                    <Text style={[styles.chipText, { color: active ? colors.accentOn : colors.textSecondary }]}>{capitalizeFirst(grade)}</Text>
                  </Pressable>
                );
              })}
            </View>
          ) : (
            <View style={[styles.inputRow, { backgroundColor: colors.surfaceRaised, borderColor: v.error("gradeInterest") ? colors.danger : gradeFocused ? colors.accent : colors.border }]}>
              <Ionicons name="school-outline" size={16} color={gradeFocused ? colors.accent : colors.textMuted} style={styles.inputIcon} />
              <TextInput
                style={[styles.input, { color: colors.textPrimary }]}
                placeholder="e.g. Class 10, CBSE"
                placeholderTextColor={colors.textMuted}
                value={gradeInterest}
                onChangeText={setGradeInterest}
                maxLength={60}
                onFocus={() => setGradeFocused(true)}
                onBlur={() => {
                  setGradeFocused(false);
                  v.blur("gradeInterest");
                }}
              />
            </View>
          )}
          <FieldError message={v.error("gradeInterest")} />
        </View>

        {}
        {isWalkIn && intakeFields.length > 0 ? (
          <View style={[styles.card, { backgroundColor: colors.surface, borderWidth: 0 }, cardShadow]}>
            <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>Additional details</Text>
            <DynamicFormFields fields={intakeFields} values={formResponses} onChange={setFormResponse} />
          </View>
        ) : null}

        {}
        <Pressable
          style={({ pressed }) => [styles.consentRow, pressed && { opacity: pressedOpacity }]}
          onPress={() => setConsentCaptured((v) => !v)}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: consentCaptured }}
        >
          <View
            style={[
              styles.checkbox,
              { borderColor: consentCaptured ? colors.accent : colors.border, backgroundColor: consentCaptured ? colors.accent : "transparent" },
            ]}
          >
            {consentCaptured && <Ionicons name="checkmark" size={14} color={colors.accentOn} />}
          </View>
          <Text style={[styles.consentLabel, { color: colors.textPrimary }]}>Consent to be contacted has been given</Text>
        </Pressable>

        {duplicates.length > 0 ? (
          <View style={[styles.duplicateBanner, { backgroundColor: colors.surfaceRaised, borderColor: colors.warning }]}>
            <Text style={[styles.duplicateTitle, { color: colors.warning }]}>Possible duplicate</Text>
            {duplicates.map((d) => (
              <Text key={d.id} style={[styles.duplicateItem, { color: colors.textPrimary }]}>
                {d.contactName} · {formatEnumLabel(d.status)}
              </Text>
            ))}
          </View>
        ) : null}

        {error ? <Text style={[styles.error, { color: colors.danger }]}>{error}</Text> : null}

        {}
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
            onPress={save}
            disabled={isSaving}
            accessibilityRole="button"
          >
            {isSaving ? (
              <ActivityIndicator color={colors.accentOn} />
            ) : (
              <View style={styles.buttonInner}>
                <Ionicons name="checkmark-circle-outline" size={18} color={colors.accentOn} />
                <Text style={[styles.saveButtonText, { color: colors.accentOn }]}>{isWalkIn ? "Save full enquiry" : "Save lead for later"}</Text>
              </View>
            )}
          </Pressable>
        </Animated.View>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: 16, paddingBottom: 32 },
  titleSection: { marginBottom: 16 },
  title: { fontSize: 24, fontWeight: "800", letterSpacing: -0.5 },
  subtitle: { fontSize: 13, marginTop: 2, fontWeight: "500" },
  card: { borderWidth: 1, borderRadius: 16, padding: 16, marginBottom: 16 },
  cardTitle: { fontSize: 15, fontWeight: "800", textTransform: "uppercase", letterSpacing: 0.3, marginBottom: 8 },
  label: { marginTop: 10, marginBottom: 6, fontSize: 12, fontWeight: "700" },
  inputRow: { flexDirection: "row", alignItems: "center", borderWidth: 1, borderRadius: 8, paddingHorizontal: 10, height: 42 },
  inputIcon: { marginRight: 8 },
  input: { flex: 1, height: "100%", fontSize: 14, paddingVertical: 0 },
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
  chipText: { textTransform: "capitalize", fontSize: 12, fontWeight: "700" },
  flowHint: { marginTop: 10, fontSize: 13, lineHeight: 19 },
  consentRow: { flexDirection: "row", alignItems: "center", marginTop: 16, paddingVertical: 6 },
  checkbox: { width: 18, height: 18, borderWidth: 1.5, borderRadius: 4, marginRight: 10, alignItems: "center", justifyContent: "center" },
  consentLabel: { flexShrink: 1, fontSize: 13, fontWeight: "600" },
  duplicateBanner: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    marginTop: 16,
  },
  duplicateTitle: { fontWeight: "700", marginBottom: 4 },
  duplicateItem: {},
  error: { textAlign: "center", marginTop: 12 },
  saveButton: { borderRadius: 10, height: 48, alignItems: "center", marginTop: 20, justifyContent: "center" },
  saveButtonDisabled: { opacity: 0.6 },
  buttonInner: { flexDirection: "row", alignItems: "center", gap: 8 },
  saveButtonText: { fontSize: 15, fontWeight: "700" },
});
