import { useEffect, useRef } from "react";
import { Animated, Image, StyleSheet, Text, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { Ionicons } from "@expo/vector-icons";
import { brandPalette } from "../../theme/tokens";
import { decorativeAssets } from "../../theme/decorativeAssets";
import type { TodayProgress } from "../../api/client";

/**
 * The "well done" card at the top of the admissions home: today's progress
 * bar, a line of praise that matches how the day is going, and small wins
 * (streak, calls, families joined).
 */
export function AppreciationCard({ progress, remaining }: { progress: TodayProgress | null; remaining: number }) {
  const done = (progress?.callsToday ?? 0) + (progress?.visitsDoneToday ?? 0);
  const total = done + remaining;
  const ratio = total === 0 ? 0 : done / total;
  const fill = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.timing(fill, { toValue: ratio, duration: 700, useNativeDriver: false }).start();
  }, [fill, ratio]);

  const { title, line } = message(done, remaining);
  const wins: { icon: keyof typeof Ionicons.glyphMap; text: string }[] = [];
  if (progress) {
    if (progress.streakDays >= 2) wins.push({ icon: "flame", text: `${progress.streakDays}-day streak` });
    if (progress.callsToday > 0) wins.push({ icon: "call", text: `${progress.callsToday} ${progress.callsToday === 1 ? "call" : "calls"} today` });
    if (progress.newToday > 0) wins.push({ icon: "sparkles", text: `${progress.newToday} new today` });
    if (progress.joinedLast30Days > 0) wins.push({ icon: "school", text: `${progress.joinedLast30Days} joined this month` });
  }

  return (
    <View style={styles.wrap}>
    <LinearGradient colors={[brandPalette.deepPlum, "#A3127A"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.card}>
      <View style={styles.text}>
        <Text style={styles.kicker}>TODAY&apos;S PROGRESS</Text>
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.line}>{line}</Text>
      </View>

      <View style={styles.barRow}>
        <View style={styles.track}>
          <Animated.View style={[styles.fill, { width: fill.interpolate({ inputRange: [0, 1], outputRange: ["0%", "100%"] }) }]} />
        </View>
        <Text style={styles.barLabel}>{total === 0 ? "—" : `${done}/${total}`}</Text>
      </View>

      {wins.length > 0 ? (
        <View style={styles.wins}>
          {wins.map((w) => (
            <View key={w.icon} style={styles.win}>
              <Ionicons name={w.icon} size={12} color={brandPalette.amber} />
              <Text style={styles.winText}>{w.text}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </LinearGradient>
      {/* Sits outside the card, paws hooked over its top edge. After the card so it draws on top. */}
      <Image source={decorativeAssets.followUpsCat} style={styles.cat} resizeMode="contain" />
    </View>
  );
}

function message(done: number, remaining: number): { title: string; line: string } {
  if (done === 0 && remaining === 0) return { title: "A fresh day", line: "Nothing due yet. New enquiries will land here." };
  if (remaining === 0) return { title: "You cleared today's list!", line: "Every family heard from you today. Brilliant work." };
  if (done === 0) return { title: "Let's get going", line: `${remaining} ${remaining === 1 ? "family is" : "families are"} waiting to hear from you.` };
  if (done / (done + remaining) >= 0.5) return { title: "More than halfway!", line: `Only ${remaining} left. You're doing great.` };
  return { title: "Nice start", line: `${done} done, ${remaining} to go. Keep it up!` };
}

// The artwork is 3:2 and its flat bottom edge (above the paws) is 86% down.
const CAT_WIDTH = 56;
const CAT_HEIGHT = CAT_WIDTH / 1.5;
const CAT_EDGE = Math.round(CAT_HEIGHT * 0.86);

const styles = StyleSheet.create({
  card: { borderRadius: 22, padding: 18, overflow: "hidden", gap: 14 },
  // Room above the card for the part of the cat that sticks out.
  wrap: { marginTop: CAT_EDGE - 14 },
  cat: { position: "absolute", right: 14, top: -CAT_EDGE, width: CAT_WIDTH, height: CAT_HEIGHT },
  text: { gap: 4 },
  kicker: { color: "rgba(255,255,255,0.78)", fontSize: 10, fontWeight: "800", letterSpacing: 1.1 },
  title: { color: "#FFFFFF", fontSize: 20, lineHeight: 25, fontWeight: "800", letterSpacing: -0.55 },
  line: { color: "rgba(255,255,255,0.84)", fontSize: 12, lineHeight: 17, fontWeight: "500" },
  barRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  track: { flex: 1, height: 8, borderRadius: 4, backgroundColor: "rgba(255,255,255,0.25)", overflow: "hidden" },
  fill: { height: 8, borderRadius: 4, backgroundColor: brandPalette.amber },
  barLabel: { color: "#FFFFFF", fontSize: 13, fontWeight: "800" },
  wins: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  win: { flexDirection: "row", alignItems: "center", gap: 5, backgroundColor: "rgba(255,255,255,0.16)", borderRadius: 12, paddingHorizontal: 10, paddingVertical: 5 },
  winText: { color: "#FFFFFF", fontSize: 11.5, fontWeight: "700" },
});
