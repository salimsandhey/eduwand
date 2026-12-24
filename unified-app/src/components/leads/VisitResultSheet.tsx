import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SheetModal } from "../SheetModal";
import { Chip, ChipRow } from "./Chip";
import { DayChips } from "./DayChips";
import { useTheme } from "../../theme/ThemeContext";
import { useAuth } from "../../context/AuthContext";
import { useToast } from "../../context/ToastContext";
import { describeError } from "../../utils/errorMessage";
import { api, InterestLevel } from "../../api/client";
import { INTEREST_LEVELS, isoDay, toIsoDateTime } from "../../utils/leads";

/** "Did the family come?" - asked on or after the visit day. */
export function VisitResultSheet({
  visible,
  onClose,
  onSaved,
  enquiryId,
  childName,
}: {
  visible: boolean;
  onClose: () => void;
  onSaved: () => void;
  enquiryId: string | null;
  childName: string;
}) {
  const { colors } = useTheme();
  const { accessToken } = useAuth();
  const toast = useToast();
  const [attended, setAttended] = useState<boolean | null>(null);
  const [interest, setInterest] = useState<InterestLevel | null>(null);
  const [nextDay, setNextDay] = useState(isoDay(1));
  const [note, setNote] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setAttended(null);
    setInterest(null);
    setNextDay(isoDay(1));
    setNote("");
    setError(null);
  }, [visible]);

  async function save() {
    if (!accessToken || !enquiryId || attended === null || isSaving) return;
    setIsSaving(true);
    setError(null);
    try {
      await api.recordVisitResult(accessToken, enquiryId, {
        attended,
        interestLevel: attended ? interest ?? undefined : undefined,
        note: note.trim() || undefined,
        nextFollowUpAt: attended ? toIsoDateTime(nextDay) : undefined,
      });
      toast.success(attended ? "Visit recorded" : "Added a call to rebook the visit");
      onSaved();
      onClose();
    } catch (err) {
      setError(describeError(err, "Couldn't save the visit"));
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <SheetModal visible={visible} onClose={onClose}>
      <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <Text style={[styles.title, { color: colors.textPrimary }]}>Did the family come?</Text>
        <Text style={[styles.sub, { color: colors.textMuted }]} numberOfLines={1}>
          {childName}
        </Text>

        <View style={styles.row}>
          <Chip big label="Yes, they came" icon="checkmark-circle-outline" selected={attended === true} onPress={() => setAttended(true)} style={styles.half} />
          <Chip big label="Didn't come" icon="close-circle-outline" tone="danger" selected={attended === false} onPress={() => setAttended(false)} style={styles.half} />
        </View>

        {attended === true ? (
          <>
            <View style={styles.block}>
              <Text style={[styles.label, { color: colors.textSecondary }]}>How keen are they?</Text>
              <ChipRow>
                {INTEREST_LEVELS.map((level) => (
                  <Chip key={level.key} label={`${level.emoji} ${level.label}`} selected={interest === level.key} onPress={() => setInterest(level.key)} />
                ))}
              </ChipRow>
            </View>
            <View style={styles.block}>
              <Text style={[styles.label, { color: colors.textSecondary }]}>Call next</Text>
              <DayChips value={nextDay} onChange={setNextDay} />
            </View>
          </>
        ) : null}

        {attended === false ? (
          <Text style={[styles.hint, { color: colors.textMuted }]}>A call to book a new visit is added to today&apos;s list.</Text>
        ) : null}

        {attended !== null ? (
          <TextInput
            style={[styles.note, { backgroundColor: colors.surfaceRaised, color: colors.textPrimary, borderColor: colors.border }]}
            value={note}
            onChangeText={setNote}
            placeholder={attended ? "How did the visit go? (optional)" : "Note (optional)"}
            placeholderTextColor={colors.textMuted}
            maxLength={1000}
            multiline
          />
        ) : null}

        {error ? <Text style={[styles.error, { color: colors.danger }]}>{error}</Text> : null}

        <Pressable
          onPress={save}
          disabled={attended === null || isSaving}
          accessibilityRole="button"
          style={[styles.save, { backgroundColor: colors.accent }, (attended === null || isSaving) && { opacity: 0.45 }]}
        >
          {isSaving ? <ActivityIndicator color={colors.accentOn} /> : <Text style={[styles.saveText, { color: colors.accentOn }]}>Save</Text>}
        </Pressable>
      </ScrollView>
    </SheetModal>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: 20, fontWeight: "800" },
  sub: { fontSize: 14, marginTop: 2, marginBottom: 14 },
  row: { flexDirection: "row", gap: 8 },
  half: { flex: 1, justifyContent: "center" },
  block: { marginTop: 18, gap: 10 },
  label: { fontSize: 13, fontWeight: "700" },
  hint: { marginTop: 14, fontSize: 14 },
  note: { marginTop: 18, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingTop: 10, minHeight: 60, fontSize: 15, textAlignVertical: "top" },
  error: { marginTop: 12, textAlign: "center" },
  save: { marginTop: 18, height: 52, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  saveText: { fontSize: 16, fontWeight: "800" },
});
