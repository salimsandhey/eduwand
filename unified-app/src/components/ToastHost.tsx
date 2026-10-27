import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Animated, Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "../theme/ThemeContext";
import { useActiveToast } from "../context/ToastContext";
import { useOfflineStatus } from "../hooks/useOfflineStatus";

// Mounted once at the app root. The toast sits just under the status bar - a place nothing else owns - so it
// never collides with the keyboard, the floating tab bar, the navigation bar or a floating "+" button. (The
// offline banner also lives at the top, so the toast moves down while it is showing.)
const OFFLINE_BANNER_HEIGHT = 34;

export function ToastHost() {
  const { toast, dismiss } = useActiveToast();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const isOffline = useOfflineStatus();
  const [reduceMotion, setReduceMotion] = useState(false);
  // Keep the last toast around while it fades out, so its text doesn't vanish mid-animation.
  const [shown, setShown] = useState(toast);

  const opacity = useRef(new Animated.Value(0)).current;
  const translateY = useRef(new Animated.Value(-16)).current;

  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setReduceMotion).catch(() => {});
  }, []);

  useEffect(() => {
    if (toast) {
      setShown(toast);
      translateY.setValue(reduceMotion ? 0 : -16);
      Animated.parallel([
        Animated.timing(opacity, { toValue: 1, duration: 200, useNativeDriver: true }),
        Animated.timing(translateY, { toValue: 0, duration: reduceMotion ? 0 : 220, useNativeDriver: true }),
      ]).start();
    } else {
      Animated.timing(opacity, { toValue: 0, duration: 180, useNativeDriver: true }).start(({ finished }) => {
        if (finished) setShown(null);
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toast?.id]);

  if (!shown) return null;

  const tint = shown.kind === "success" ? colors.accent : shown.kind === "error" ? colors.danger : colors.textMuted;
  const icon = shown.kind === "success" ? "checkmark-circle" : shown.kind === "error" ? "alert-circle" : "information-circle";

  return (
    <View pointerEvents="box-none" style={[styles.wrap, { top: insets.top + (isOffline ? OFFLINE_BANNER_HEIGHT : 8) }]}>
      <Animated.View style={{ opacity, transform: [{ translateY }] }}>
        <Pressable
          onPress={dismiss}
          accessibilityRole="alert"
          accessibilityLiveRegion={shown.kind === "error" ? "assertive" : "polite"}
          accessibilityHint="Tap to dismiss"
          style={[styles.toast, { backgroundColor: colors.textPrimary }]}
        >
          <Ionicons name={icon} size={20} color={tint} />
          <Text style={[styles.text, { color: colors.background }]}>{shown.message}</Text>
          {shown.action ? (
            <Pressable
              onPress={() => {
                shown.action?.onPress();
                dismiss();
              }}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={shown.action.label}
            >
              <Text style={[styles.actionText, { color: colors.accentSoftAlt ?? colors.accent }]}>{shown.action.label}</Text>
            </Pressable>
          ) : null}
        </Pressable>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: "absolute", left: 16, right: 16, alignItems: "center", zIndex: 200, elevation: 20 },
  toast: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    maxWidth: 520,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 14,
    shadowColor: "#000",
    shadowOpacity: 0.25,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 8,
  },
  text: { flexShrink: 1, fontSize: 13, fontWeight: "700", lineHeight: 18 },
  actionText: { fontSize: 13, fontWeight: "800", marginLeft: 4 },
});
