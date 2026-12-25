import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Animated, Easing, Image, Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "../theme/ThemeContext";
import { useActiveToast } from "../context/ToastContext";
import { useAuth } from "../context/AuthContext";
import { decorativeAssets } from "../theme/decorativeAssets";
import { softCardShadow } from "../theme/tokens";
import { toastTitle } from "../utils/toastRules";
import { useOfflineStatus } from "../hooks/useOfflineStatus";

// Mounted once at the app root. The toast sits just under the status bar - a place nothing else owns - so it
// never collides with the keyboard, the floating tab bar, the navigation bar or a floating "+" button. (The
// offline banner also lives at the top, so the toast moves down while it is showing.)
const OFFLINE_BANNER_HEIGHT = 34;

export function ToastHost() {
  const { toast, dismiss } = useActiveToast();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const isOffline = useOfflineStatus();
  const [reduceMotion, setReduceMotion] = useState(false);
  // Keep the last toast around while it fades out, so its text doesn't vanish mid-animation.
  const [shown, setShown] = useState(toast);

  const opacity = useRef(new Animated.Value(0)).current;
  const translateY = useRef(new Animated.Value(-16)).current;
  // Drains from full to empty over the time the toast stays up.
  const remaining = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setReduceMotion).catch(() => {});
  }, []);

  useEffect(() => {
    if (toast) {
      setShown(toast);
      translateY.setValue(reduceMotion ? 0 : -16);
      remaining.setValue(1);
      Animated.timing(remaining, { toValue: 0, duration: toast.durationMs, easing: Easing.linear, useNativeDriver: true }).start();
      Animated.parallel([
        Animated.timing(opacity, { toValue: 1, duration: 200, useNativeDriver: true }),
        Animated.timing(translateY, { toValue: 0, duration: reduceMotion ? 0 : 220, useNativeDriver: true }),
      ]).start();
    } else {
      // Leaves the way it came: slides back up as it fades.
      Animated.parallel([
        Animated.timing(opacity, { toValue: 0, duration: 260, easing: Easing.in(Easing.quad), useNativeDriver: true }),
        Animated.timing(translateY, { toValue: reduceMotion ? 0 : -16, duration: 260, easing: Easing.in(Easing.quad), useNativeDriver: true }),
      ]).start(({ finished }) => {
        if (finished) setShown(null);
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toast?.id]);

  if (!shown) return null;

  const tint = shown.kind === "success" ? colors.accent : shown.kind === "error" ? colors.danger : colors.textMuted;
  const icon = shown.kind === "success" ? "checkmark" : shown.kind === "error" ? "alert" : "information";

  return (
    <View pointerEvents="box-none" style={[styles.wrap, { top: insets.top + (isOffline ? OFFLINE_BANNER_HEIGHT : 8) }]}>
      {/* Rasterised as one layer so the card, cat and timer fade together. */}
      <Animated.View renderToHardwareTextureAndroid style={[styles.holder, { opacity, transform: [{ translateY }] }]}>
        <Pressable
          onPress={dismiss}
          accessibilityRole="alert"
          accessibilityLiveRegion={shown.kind === "error" ? "assertive" : "polite"}
          accessibilityHint="Tap to dismiss"
          style={[styles.toast, { backgroundColor: colors.surface, borderColor: colors.border }]}
        >
          <View style={[styles.mascotCircle, { backgroundColor: colors.accentSoft }]}>
            <Image source={decorativeAssets.aiButtonIcon} style={styles.mascot} resizeMode="contain" />
            <View style={[styles.badge, { backgroundColor: tint, borderColor: colors.surface }]}>
              <Ionicons name={icon} size={11} color="#FFFFFF" />
            </View>
          </View>
          <View style={styles.body}>
            <Text style={[styles.title, { color: colors.textPrimary }]} numberOfLines={1}>
              {toastTitle(shown.kind, user?.fullName)}
            </Text>
            <Text style={[styles.text, { color: colors.textSecondary }]}>{shown.message}</Text>
          </View>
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
              <Text style={[styles.actionText, { color: colors.accent }]}>{shown.action.label}</Text>
            </Pressable>
          ) : null}
          {reduceMotion ? null : (
            <View pointerEvents="none" style={styles.timeTrack}>
              <Animated.View style={[styles.timeBar, { backgroundColor: tint, transform: [{ scaleX: remaining }] }]} />
            </View>
          )}
        </Pressable>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: "absolute", left: 16, right: 16, alignItems: "center", zIndex: 200, elevation: 20 },
  holder: { width: "100%", maxWidth: 520 },
  toast: {
    ...softCardShadow,
    // No Android elevation: its shadow doesn't fade with the card and flashes as a dark box while
    // the toast leaves. The border separates it from the page instead.
    elevation: 0,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 20,
  },
  mascotCircle: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  mascot: { width: 40, height: 40 },
  badge: {
    position: "absolute",
    right: -3,
    bottom: -3,
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
  },
  body: { flex: 1, gap: 1 },
  title: { fontSize: 14, fontWeight: "800" },
  text: { fontSize: 12.5, fontWeight: "600", lineHeight: 17 },
  actionText: { fontSize: 13, fontWeight: "800" },
  timeTrack: { position: "absolute", left: 20, right: 20, bottom: 0, height: 3 },
  timeBar: { flex: 1, borderRadius: 2, transformOrigin: "left" },
});
