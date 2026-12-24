import { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View, ViewStyle, StyleProp } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useTheme } from "../../theme/ThemeContext";

/** One tap-to-pick option. Used everywhere on the admissions screens. */
export function Chip({
  label,
  selected,
  onPress,
  icon,
  tone = "accent",
  style,
  big,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
  icon?: keyof typeof Ionicons.glyphMap;
  tone?: "accent" | "danger";
  style?: StyleProp<ViewStyle>;
  big?: boolean;
}) {
  const { colors, pressedOpacity } = useTheme();
  const active = tone === "danger" ? colors.danger : colors.accent;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      style={({ pressed }) => [
        styles.chip,
        big && styles.big,
        { backgroundColor: selected ? active : colors.surfaceRaised, borderColor: selected ? active : colors.border },
        pressed && { opacity: pressedOpacity },
        style,
      ]}
    >
      {icon ? <Ionicons name={icon} size={big ? 18 : 14} color={selected ? colors.accentOn : colors.textSecondary} /> : null}
      <Text style={[styles.text, big && styles.bigText, { color: selected ? colors.accentOn : colors.textPrimary }]} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

export function ChipRow({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.row, style]}>{children}</View>;
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderWidth: 1,
    borderRadius: 20,
    paddingHorizontal: 14,
    minHeight: 38,
  },
  big: { borderRadius: 14, minHeight: 48, paddingHorizontal: 14 },
  text: { fontSize: 14, fontWeight: "600" },
  bigText: { fontSize: 15 },
});
