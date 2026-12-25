import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { SheetModal } from "../SheetModal";
import { DatePicker } from "../DatePicker";
import { Chip, ChipRow } from "./Chip";
import { DayChips, TimeChips } from "./DayChips";
import { useTheme } from "../../theme/ThemeContext";
import { useAuth } from "../../context/AuthContext";
import { useToast } from "../../context/ToastContext";
import { describeError } from "../../utils/errorMessage";
import { api, CallOutcome, InterestLevel } from "../../api/client";
import { CALL_OUTCOMES, INTEREST_LEVELS, LOST_REASONS, isoDay, toIsoDateTime } from "../../utils/leads";

// What the next-call day starts on for each outcome - one tap to save.
const DEFAULT_NEXT_DAY: Partial<Record<CallOutcome, number>> = { no_answer: 1, call_back: 1, interested: 2 };

/**
 * "How did the call go?" - the main action on every lead. One outcome tap,
 * the next date is already filled in, Save. The server moves the stage.
 */
export function LogCallSheet({
  visible,
  onClose,
  onSaved,
  enquiryId,
  childName,
  initialOutcome,
}: {
  visible: boolean;
  onClose: () => void;
  onSaved: () => void;
  enquiryId: string | null;
  childName: string;
  initialOutcome?: CallOutcome;
}) {
  const { colors } = useTheme();
  const { accessToken } = useAuth();
  const toast = useToast();

  const [outcome, setOutcome] = useState<CallOutcome | null>(null);
  const [nextDay, setNextDay] = useState(isoDay(1));
  const [visitDay, setVisitDay] = useState("");
  const [visitTime, setVisitTime] = useState("10:00");
  const [interest, setInterest] = useState<InterestLevel | null>(null);
  const [reason, setReason] = useState<string | null>(null);
  const [otherReason, setOtherReason] = useState("");
  const [note, setNote] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setOutcome(initialOutcome ?? null);
    setNextDay(isoDay(DEFAULT_NEXT_DAY[initialOutcome ?? "no_answer"] ?? 1));
    setVisitDay("");
    setVisitTime("10:00");
    setInterest(null);
    setReason(null);
    setOtherReason("");
    setNote("");
    setError(null);
  }, [visible, initialOutcome]);

  function pickOutcome(next: CallOutcome) {
    setOutcome(next);
    setError(null);
    if (DEFAULT_NEXT_DAY[next] !== undefined) setNextDay(isoDay(DEFAULT_NEXT_DAY[next] as number));
  }

  const lostReason = reason === "Other" ? otherReason.trim() : reason;
  const canSave =
    !!outcome &&
    (outcome !== "visit_booked" || !!visitDay) &&
    (outcome !== "not_joining" || !!lostReason) &&
    (outcome === "visit_booked" || outcome === "not_joining" || !!nextDay);

  async function save() {
    if (!accessToken || !enquiryId || !outcome || !canSave || isSaving) return;
    setIsSaving(true);
    setError(null);
    try {
      await api.logEnquiryCall(accessToken, enquiryId, {
        outcome,
        note: note.trim() || undefined,
        nextFollowUpAt: outcome === "visit_booked" || outcome === "not_joining" ? undefined : toIsoDateTime(nextDay),
        visitAt: outcome === "visit_booked" ? toIsoDateTime(visitDay, visitTime) : undefined,
        lostReason: outcome === "not_joining" ? lostReason ?? undefined : undefined,
        interestLevel: interest ?? undefined,
      });
      toast.success(outcome === "visit_booked" ? "Visit booked" : outcome === "not_joining" ? "Enquiry closed" : "Call saved");
      onSaved();
      onClose();
    } catch (err) {
      setError(describeError(err, "Couldn't save the call"));
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <SheetModal visible={visible} onClose={onClose}>
      <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <Text style={[styles.title, { color: colors.textPrimary }]}>How did the call go?</Text>
        <Text style={[styles.sub, { color: colors.textMuted }]} numberOfLines={1}>
          {childName}
        </Text>

        <View style={styles.outcomeGrid}>
          {CALL_OUTCOMES.map((o) => (
            <Chip
              key={o.key}
              big
              label={o.label}
              icon={o.icon as keyof typeof Ionicons.glyphMap}
              selected={outcome === o.key}
              tone={o.key === "not_joining" ? "danger" : "accent"}
              onPress={() => pickOutcome(o.key)}
              style={styles.outcomeChip}
            />
          ))}
        </View>

        {outcome && outcome !== "visit_booked" && outcome !== "not_joining" ? (
          <View style={styles.block}>
            <Text style={[styles.label, { color: colors.textSecondary }]}>{outcome === "no_answer" ? "Try again" : "Call next"}</Text>
            <DayChips value={nextDay} onChange={setNextDay} showToday={outcome !== "no_answer"} />
          </View>
        ) : null}

        {outcome === "interested" ? (
          <View style={styles.block}>
            <Text style={[styles.label, { color: colors.textSecondary }]}>How keen are they? (optional)</Text>
            <ChipRow>
              {INTEREST_LEVELS.map((level) => (
                <Chip
                  key={level.key}
                  label={level.label}
                  icon={level.icon}
                  selected={interest === level.key}
                  onPress={() => setInterest(interest === level.key ? null : level.key)}
                />
              ))}
            </ChipRow>
          </View>
        ) : null}

        {outcome === "visit_booked" ? (
          <View style={styles.block}>
            <Text style={[styles.label, { color: colors.textSecondary }]}>Visit day</Text>
            <DatePicker value={visitDay} onChange={setVisitDay} minimumDate={new Date()} placeholder="Choose the day" />
            <Text style={[styles.label, { color: colors.textSecondary }]}>Time</Text>
            <TimeChips value={visitTime} onChange={setVisitTime} />
          </View>
        ) : null}

        {outcome === "not_joining" ? (
          <View style={styles.block}>
            <Text style={[styles.label, { color: colors.textSecondary }]}>Why?</Text>
            <ChipRow>
              {[...LOST_REASONS, "Other"].map((r) => (
                <Chip key={r} label={r} selected={reason === r} tone="danger" onPress={() => setReason(r)} />
              ))}
            </ChipRow>
            {reason === "Other" ? (
              <TextInput
                style={[styles.input, { backgroundColor: colors.surfaceRaised, color: colors.textPrimary, borderColor: colors.border }]}
                value={otherReason}
                onChangeText={setOtherReason}
                placeholder="Write the reason"
                placeholderTextColor={colors.textMuted}
                maxLength={200}
              />
            ) : null}
          </View>
        ) : null}

        {outcome ? (
          <TextInput
            style={[styles.input, styles.note, { backgroundColor: colors.surfaceRaised, color: colors.textPrimary, borderColor: colors.border }]}
            value={note}
            onChangeText={setNote}
            placeholder="Note (optional)"
            placeholderTextColor={colors.textMuted}
            maxLength={1000}
            multiline
          />
        ) : null}

        {error ? <Text style={[styles.error, { color: colors.danger }]}>{error}</Text> : null}

        <Pressable
          onPress={save}
          disabled={!canSave || isSaving}
          accessibilityRole="button"
          style={[styles.save, { backgroundColor: colors.accent }, (!canSave || isSaving) && { opacity: 0.45 }]}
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
  outcomeGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  outcomeChip: { flexGrow: 1, flexBasis: "46%", justifyContent: "center" },
  block: { marginTop: 18, gap: 10 },
  label: { fontSize: 13, fontWeight: "700" },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, minHeight: 44, fontSize: 15 },
  note: { marginTop: 18, minHeight: 60, paddingTop: 10, textAlignVertical: "top" },
  error: { marginTop: 12, textAlign: "center" },
  save: { marginTop: 18, height: 52, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  saveText: { fontSize: 16, fontWeight: "800" },
});
