import { Image, Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useTheme } from "../../theme/ThemeContext";
import { getStatusColor } from "../../theme/statusColors";
import { softCardShadow } from "../../theme/tokens";
import { resolveEnquiryImageSource } from "../../theme/avatars";
import { callPhone, INTEREST_LEVELS, isLate, nextStepLabel, openWhatsApp } from "../../utils/leads";
import { capitalizeFirst } from "../../utils/text";

export interface LeadRowData {
  id: string;
  studentName: string | null;
  contactName: string;
  contactPhone: string;
  gradeInterest: string | null;
  status: string;
  nextFollowUpAt: string | null;
  visitAt: string | null;
  visitedAt: string | null;
  interestLevel: string | null;
  avatarKey?: string | null;
  owner?: { fullName: string } | null;
}

/**
 * One lead, readable at a glance: child + class, parent, what's next (red when
 * late), and the two things staff do most - Call and WhatsApp - plus an
 * optional main action (e.g. "Log call").
 */
export function LeadRow({
  lead,
  stageLabel,
  onPress,
  action,
  showOwner,
}: {
  lead: LeadRowData;
  stageLabel?: string;
  onPress: () => void;
  action?: { label: string; onPress: () => void };
  showOwner?: boolean;
}) {
  const { colors, mode, pressedOpacity } = useTheme();
  const status = getStatusColor(lead.status, mode);
  const closed = lead.status === "lost" || lead.status === "enrolled";
  const late = !closed && isLate(lead.nextFollowUpAt);
  const interest = INTEREST_LEVELS.find((l) => l.key === lead.interestLevel);
  const name = lead.studentName || lead.contactName;

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [styles.card, { backgroundColor: colors.surface, borderColor: late ? colors.danger : colors.border }, pressed && { opacity: pressedOpacity }]}
    >
      <View style={styles.top}>
        <View style={[styles.avatarWrap, { backgroundColor: colors.surfaceRaised }]}>
          <Image
            source={resolveEnquiryImageSource({ id: lead.id, contactName: lead.contactName, avatarKey: lead.avatarKey })}
            style={styles.avatar}
            resizeMode="cover"
          />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={[styles.name, { color: colors.textPrimary }]} numberOfLines={1}>
            {capitalizeFirst(name)}
            {lead.gradeInterest ? <Text style={{ color: colors.textMuted, fontWeight: "600" }}>{`  ·  ${capitalizeFirst(lead.gradeInterest)}`}</Text> : null}
            {interest ? (
              <Text accessibilityLabel={`${interest.label} lead`}>
                {"  "}
                <Ionicons name={interest.icon} size={13} color={interest.color} />
              </Text>
            ) : null}
          </Text>
          <Text style={[styles.parent, { color: colors.textMuted }]} numberOfLines={1}>
            {lead.studentName ? capitalizeFirst(lead.contactName) : lead.contactPhone}
            {showOwner && lead.owner ? `  ·  ${capitalizeFirst(lead.owner.fullName)}` : ""}
          </Text>
        </View>
        {stageLabel ? (
          <View style={[styles.pill, { backgroundColor: status.bg }]}>
            <Text style={[styles.pillText, { color: status.text }]} numberOfLines={1}>
              {stageLabel}
            </Text>
          </View>
        ) : null}
      </View>

      <View style={styles.bottom}>
        <View style={styles.next}>
          <Ionicons name={late ? "alert-circle" : "arrow-forward-circle-outline"} size={15} color={late ? colors.danger : colors.textMuted} />
          <Text style={[styles.nextText, { color: late ? colors.danger : colors.textSecondary }]} numberOfLines={1}>
            {nextStepLabel(lead)}
          </Text>
        </View>
        {!closed ? (
          <View style={styles.buttons}>
            <IconButton icon="call" label="Call" onPress={() => callPhone(lead.contactPhone)} />
            <IconButton icon="logo-whatsapp" label="WhatsApp" onPress={() => openWhatsApp(lead.contactPhone)} />
            {action ? (
              <Pressable
                onPress={action.onPress}
                accessibilityRole="button"
                hitSlop={4}
                style={({ pressed }) => [styles.action, { backgroundColor: colors.accent }, pressed && { opacity: pressedOpacity }]}
              >
                <Text style={[styles.actionText, { color: colors.accentOn }]}>{action.label}</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}

function IconButton({ icon, label, onPress }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void }) {
  const { colors, pressedOpacity } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={4}
      style={({ pressed }) => [styles.iconButton, { backgroundColor: colors.surfaceRaised, borderColor: colors.border }, pressed && { opacity: pressedOpacity }]}
    >
      <Ionicons name={icon} size={18} color={icon === "logo-whatsapp" ? "#1FA855" : colors.accent} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { ...softCardShadow, borderRadius: 18, borderWidth: 1, padding: 12, marginBottom: 10, gap: 10 },
  top: { flexDirection: "row", alignItems: "center", gap: 10 },
  avatarWrap: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  avatar: { width: 44, height: 44, borderRadius: 22 },
  name: { fontSize: 14, fontWeight: "800" },
  parent: { fontSize: 11.5, fontWeight: "500", marginTop: 2 },
  pill: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4, maxWidth: 110 },
  pillText: { fontSize: 11, fontWeight: "800" },
  bottom: { flexDirection: "row", alignItems: "center", gap: 8 },
  next: { flex: 1, flexDirection: "row", alignItems: "center", gap: 6 },
  nextText: { fontSize: 12, fontWeight: "700", flexShrink: 1 },
  buttons: { flexDirection: "row", alignItems: "center", gap: 6 },
  iconButton: { width: 36, height: 36, borderRadius: 18, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  action: { height: 36, borderRadius: 18, paddingHorizontal: 14, alignItems: "center", justifyContent: "center" },
  actionText: { fontSize: 12, fontWeight: "800" },
});
