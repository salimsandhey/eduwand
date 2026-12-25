import { useEffect, useRef, useState } from "react";
import {
  Animated,
  Easing,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  Image,
} from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { Ionicons } from "@expo/vector-icons";
import { useTheme } from "../theme/ThemeContext";
import { decorativeAssets } from "../theme/decorativeAssets";
import { ToastHost } from "./ToastHost";

interface ConfirmModalProps {
  visible: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  // Red confirm button + warning icon - for anything that deletes.
  destructive?: boolean;
  // The friendly version: the cat peeks over the card, text is centred and the
  // two buttons share the width.
  mascot?: boolean;
  cancelLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmModal({
  visible,
  title,
  message,
  confirmLabel = "Confirm",
  destructive = false,
  mascot = false,
  cancelLabel = "Cancel",
  onConfirm,
  onCancel,
}: ConfirmModalProps) {
  const { colors, cardShadow, pressedOpacity, mode } = useTheme();
  const [isRendered, setIsRendered] = useState(visible);
  const backdropAnim = useRef(new Animated.Value(0)).current;
  const cardScale = useRef(new Animated.Value(0.92)).current;
  const cardOpacity = useRef(new Animated.Value(0)).current;
  const isClosingRef = useRef(false);

  useEffect(() => {
    if (visible) {
      isClosingRef.current = false;
      setIsRendered(true);
      backdropAnim.setValue(0);
      cardScale.setValue(0.92);
      cardOpacity.setValue(0);

      Animated.parallel([
        Animated.timing(backdropAnim, {
          toValue: 1,
          duration: 220,
          easing: Easing.out(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.spring(cardScale, {
          toValue: 1,
          tension: 280,
          friction: 24,
          useNativeDriver: true,
        }),
        Animated.timing(cardOpacity, {
          toValue: 1,
          duration: 180,
          useNativeDriver: true,
        }),
      ]).start();
    } else if (isRendered && !isClosingRef.current) {
      animateAndClose(onCancel);
    }
  }, [visible]);

  function animateAndClose(callback: () => void) {
    if (isClosingRef.current) return;
    isClosingRef.current = true;

    Animated.parallel([
      Animated.timing(backdropAnim, {
        toValue: 0,
        duration: 180,
        easing: Easing.in(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.timing(cardScale, {
        toValue: 0.94,
        duration: 180,
        easing: Easing.in(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.timing(cardOpacity, {
        toValue: 0,
        duration: 160,
        useNativeDriver: true,
      }),
    ]).start(() => {
      setIsRendered(false);
      isClosingRef.current = false;
      callback();
    });
  }

  if (!isRendered) return null;

  const isDark = mode === "dark";

  return (
    <Modal
      visible={isRendered}
      transparent
      animationType="none"
      statusBarTranslucent
      navigationBarTranslucent={Platform.OS === "android"}
      onRequestClose={() => animateAndClose(onCancel)}
    >
      <GestureHandlerRootView style={{ flex: 1 }}>
        <View style={styles.container}>
          <Animated.View
            style={[
              styles.backdrop,
              {
                opacity: backdropAnim,
                backgroundColor: isDark ? "rgba(0,0,0,0.65)" : "rgba(15,23,42,0.4)",
              },
            ]}
          >
            <Pressable
              style={StyleSheet.absoluteFill}
              onPress={() => animateAndClose(onCancel)}
              accessibilityRole="button"
              accessibilityLabel="Dismiss confirmation"
            />
          </Animated.View>

          <Animated.View
            style={[
              styles.card,
              mascot && styles.mascotCard,
              {
                backgroundColor: colors.surface,
                borderWidth: 0,
                opacity: cardOpacity,
                transform: [{ scale: cardScale }],
              },
              cardShadow,
            ]}
          >
            {mascot ? (
              <Image source={decorativeAssets.followUpsCat} style={styles.mascot} resizeMode="contain" />
            ) : destructive ? (
              <View style={[styles.iconCircle, { backgroundColor: `${colors.danger}1F` }]}>
                <Ionicons name="trash-outline" size={20} color={colors.danger} />
              </View>
            ) : null}
            <Text style={[styles.title, mascot && styles.centered, { color: colors.textPrimary }]}>{title}</Text>
            <Text style={[styles.message, mascot && styles.centered, { color: colors.textSecondary }]}>{message}</Text>
            <View style={styles.actions}>
              <Pressable
                style={({ pressed }) => [
                  styles.button,
                  mascot && styles.wideButton,
                  { borderColor: mascot ? colors.accentSoftAlt : colors.border },
                  pressed && { opacity: pressedOpacity },
                ]}
                onPress={() => animateAndClose(onCancel)}
                accessibilityRole="button"
              >
                <Text style={[styles.buttonText, { color: mascot ? colors.accent : colors.textSecondary }]}>{cancelLabel}</Text>
              </Pressable>
              <Pressable
                style={({ pressed }) => [
                  styles.button,
                  mascot && styles.wideButton,
                  destructive
                    ? { backgroundColor: colors.danger, borderColor: colors.danger }
                    : { backgroundColor: colors.accent, borderColor: colors.accent },
                  pressed && { opacity: pressedOpacity },
                ]}
                onPress={() => animateAndClose(onConfirm)}
                accessibilityRole="button"
              >
                <Text style={[styles.buttonText, { color: colors.accentOn }]}>{confirmLabel}</Text>
              </Pressable>
            </View>
          </Animated.View>
        </View>
      </GestureHandlerRootView>
      <ToastHost />
    </Modal>
  );
}

// The artwork is 3:2 and its flat bottom edge (above the paws) is 86% down.
const MASCOT_WIDTH = 128;
const MASCOT_HEIGHT = MASCOT_WIDTH / 1.5;
const MASCOT_EDGE = Math.round(MASCOT_HEIGHT * 0.86);

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  backdrop: {
    ...StyleSheet.absoluteFill,
  },
  card: {
    width: "100%",
    maxWidth: 360,
    borderRadius: 20,
    padding: 22,
    elevation: 12,
  },
  iconCircle: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", marginBottom: 12 },
  // Extra room at the top for the part of the cat that reaches into the card.
  mascotCard: { maxWidth: 320, borderRadius: 24, paddingTop: 30 },
  mascot: { position: "absolute", alignSelf: "center", top: -MASCOT_EDGE, width: MASCOT_WIDTH, height: MASCOT_HEIGHT },
  centered: { textAlign: "center" },
  wideButton: { flex: 1, minHeight: 46, borderRadius: 14 },
  title: { fontSize: 17, fontWeight: "800", marginBottom: 8 },
  message: { fontSize: 14, lineHeight: 20 },
  actions: { flexDirection: "row", justifyContent: "flex-end", gap: 8, marginTop: 22 },
  button: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 16,
    paddingVertical: 10,
    minHeight: 40,
    alignItems: "center",
    justifyContent: "center",
  },
  buttonText: { fontWeight: "700", fontSize: 13 },
});
