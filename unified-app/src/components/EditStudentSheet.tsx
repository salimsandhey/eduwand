import { useEffect, useState } from "react";
import { View, Text, TextInput, Pressable, StyleSheet, ScrollView, ActivityIndicator } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { describeError } from "../utils/errorMessage";
import { useTheme } from "../theme/ThemeContext";
import { SheetModal } from "./SheetModal";
import { DatePicker } from "./DatePicker";
import { FieldError } from "./FieldError";
import { useFormErrors } from "../hooks/useForm";
import { rules, phoneInput } from "../utils/validation";
import { api, ClassSection, StudentStub } from "../api/client";
import { capitalizeFirst } from "../utils/text";

export function classSectionLabel(section: { className: string; sectionName: string } | undefined): string {
  if (!section) return "";
  return `${capitalizeFirst(section.className)} ${capitalizeFirst(section.sectionName)}`;
}

const EMPTY_FORM = { fullName: "", dateOfBirth: "", guardianName: "", guardianContact: "", email: "" };

interface Props {
  // The student being edited; null keeps the sheet closed.
  student: StudentStub | null;
  classSections: ClassSection[];
  onClose: () => void;
  onSaved: (updated: StudentStub) => void;
}

// The edit-details form for one student, shared by the roster and the student profile.
export function EditStudentSheet({ student, classSections, onClose, onSaved }: Props) {
  const { accessToken } = useAuth();
  const toast = useToast();
  const { colors } = useTheme();
  const [form, setForm] = useState(EMPTY_FORM);
  const [classId, setClassId] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Rules mirror backend/src/lib/validation.ts; field names match the API's. An unchanged date of
  // birth isn't re-checked, so older records stay editable.
  const v = useFormErrors(form, {
    fullName: rules.personName("Student name"),
    dateOfBirth: (value) => (student && value === student.dateOfBirth.slice(0, 10) ? null : rules.dateOfBirth("Date of birth")(value)),
    guardianName: rules.personName("Guardian name"),
    guardianContact: rules.phone(true, "Guardian phone number"),
    email: rules.email(true, "Student email"),
  });

  useEffect(() => {
    if (!student) return;
    v.clear();
    setError(null);
    setForm({
      fullName: student.fullName,
      dateOfBirth: student.dateOfBirth.slice(0, 10),
      guardianName: student.guardianName,
      guardianContact: student.guardianContact,
      email: student.email ?? "",
    });
    setClassId(student.classSectionId);
    // Only re-seed when a different student is opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [student?.id]);

  async function save() {
    if (!accessToken || !student || !classId) return;
    if (!v.submit()) return;
    setIsSaving(true);
    setError(null);
    try {
      const updated = await api.updateStudent(accessToken, student.id, {
        fullName: form.fullName.trim(),
        // Only sent when changed, so an older record with an out-of-range date of birth can still have
        // its email or phone fixed.
        ...(form.dateOfBirth !== student.dateOfBirth.slice(0, 10) ? { dateOfBirth: form.dateOfBirth } : {}),
        classSectionId: classId,
        guardianName: form.guardianName.trim(),
        guardianContact: form.guardianContact.trim(),
        email: form.email.trim().toLowerCase(),
      });
      toast.success("Student updated");
      onSaved(updated);
    } catch (err) {
      if (!v.applyServerError(err)) toast.error(describeError(err, "Failed to save changes"));
    } finally {
      setIsSaving(false);
    }
  }

  const input = (field: keyof typeof EMPTY_FORM) => [styles.input, { color: colors.textPrimary, borderColor: v.error(field) ? colors.danger : colors.border }];

  return (
    <SheetModal visible={!!student} onClose={onClose} closeLabel="Close edit student" maxHeightRatio={0.88}>
      <View style={styles.sheetHeader}>
        <Text style={[styles.sheetTitle, { color: colors.textPrimary }]}>Edit student</Text>
        <Pressable onPress={onClose} hitSlop={8} accessibilityRole="button" accessibilityLabel="Close">
          <Ionicons name="close" size={22} color={colors.textMuted} />
        </Pressable>
      </View>
      <ScrollView keyboardShouldPersistTaps="handled">
        <Text style={[styles.label, { color: colors.textPrimary }]}>Full name</Text>
        <TextInput style={input("fullName")} value={form.fullName} onChangeText={(t) => setForm((f) => ({ ...f, fullName: t }))} onBlur={() => v.blur("fullName")} autoCapitalize="words" maxLength={80} />
        <FieldError message={v.error("fullName")} />

        <Text style={[styles.label, { color: colors.textPrimary }]}>Date of birth</Text>
        <DatePicker
          value={form.dateOfBirth}
          onChange={(value) => {
            setForm((f) => ({ ...f, dateOfBirth: value }));
            v.blur("dateOfBirth");
          }}
        />
        <FieldError message={v.error("dateOfBirth")} />

        <Text style={[styles.label, { color: colors.textPrimary }]}>Guardian name</Text>
        <TextInput style={input("guardianName")} value={form.guardianName} onChangeText={(t) => setForm((f) => ({ ...f, guardianName: t }))} onBlur={() => v.blur("guardianName")} autoCapitalize="words" maxLength={80} />
        <FieldError message={v.error("guardianName")} />

        <Text style={[styles.label, { color: colors.textPrimary }]}>Guardian phone (for calls and records)</Text>
        <TextInput
          style={input("guardianContact")}
          value={form.guardianContact}
          onChangeText={(t) => setForm((f) => ({ ...f, guardianContact: phoneInput(t) }))}
          onBlur={() => v.blur("guardianContact")}
          placeholder="10-digit mobile number"
          placeholderTextColor={colors.textMuted}
          keyboardType="phone-pad"
          autoComplete="tel"
          maxLength={16}
        />
        <FieldError message={v.error("guardianContact")} />

        <Text style={[styles.label, { color: colors.textPrimary }]}>Student email (used to sign in)</Text>
        <TextInput
          style={input("email")}
          value={form.email}
          onChangeText={(t) => setForm((f) => ({ ...f, email: t }))}
          onBlur={() => v.blur("email")}
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
          maxLength={254}
        />
        <FieldError message={v.error("email")} />

        <Text style={[styles.label, { color: colors.textPrimary }]}>Class</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
          {classSections.map((c) => (
            <Pressable key={c.id} onPress={() => setClassId(c.id)} style={[styles.chip, { backgroundColor: classId === c.id ? colors.accent : colors.surfaceAccent }]}>
              <Text style={{ color: classId === c.id ? colors.accentOn : colors.textPrimary, fontWeight: "700", fontSize: 12 }}>{classSectionLabel(c)}</Text>
            </Pressable>
          ))}
        </ScrollView>

        {error ? <Text style={[styles.error, { color: colors.danger }]}>{error}</Text> : null}
        <Pressable onPress={save} disabled={isSaving} style={[styles.saveButton, { backgroundColor: colors.accent }, isSaving && { opacity: 0.6 }]} accessibilityRole="button">
          {isSaving ? <ActivityIndicator color={colors.accentOn} /> : <Text style={[styles.saveButtonText, { color: colors.accentOn }]}>Save changes</Text>}
        </Pressable>
      </ScrollView>
    </SheetModal>
  );
}

const styles = StyleSheet.create({
  sheetHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 16 },
  sheetTitle: { fontSize: 17, fontWeight: "800", flex: 1 },
  label: { fontSize: 13, fontWeight: "700", marginTop: 14, marginBottom: 6 },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15 },
  chip: { borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 },
  error: { marginTop: 12, fontSize: 13 },
  saveButton: { marginTop: 20, borderRadius: 14, height: 50, alignItems: "center", justifyContent: "center" },
  saveButtonText: { fontSize: 15, fontWeight: "700" },
});
