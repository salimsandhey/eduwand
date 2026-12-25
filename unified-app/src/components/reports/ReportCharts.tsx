import { ReactNode, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Svg, { Circle, Defs, Line, LinearGradient, Path, Stop } from "react-native-svg";
import { useTheme } from "../../theme/ThemeContext";

// One colour per meaning across Reports: an enquiry, a family that joined, one that was lost.
export function useSeriesColors() {
  const { colors, mode } = useTheme();
  // Enquiries carry the brand colour; green is kept for admissions so the two never blur together.
  return { enquiries: colors.accent, joined: "#1F9D6C", lost: mode === "dark" ? "#6E686C" : "#C9C3C7" };
}

export function ReportCard({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  const { colors, cardShadow } = useTheme();
  return (
    <View style={[styles.card, { backgroundColor: colors.surface }, cardShadow]}>
      <View style={styles.cardHead}>
        <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>{title}</Text>
        {note ? <Text style={[styles.cardNote, { color: colors.textMuted }]}>{note}</Text> : null}
      </View>
      {children}
    </View>
  );
}

export function EmptyNote({ text }: { text: string }) {
  const { colors } = useTheme();
  return <Text style={[styles.empty, { color: colors.textMuted }]}>{text}</Text>;
}

/** A ring split into parts, with anything you like in the middle. */
export function Ring({
  size,
  thickness,
  parts,
  total,
  children,
}: {
  size: number;
  thickness: number;
  parts: { key: string; value: number; color: string }[];
  /** What a full circle stands for. */
  total: number;
  children?: ReactNode;
}) {
  const { colors } = useTheme();
  const radius = (size - thickness) / 2;
  const around = 2 * Math.PI * radius;
  const shown = parts.filter((part) => part.value > 0);
  const gap = shown.length > 1 ? 3 : 0;
  let before = 0;

  return (
    <View style={{ width: size, height: size }}>
      <Svg width={size} height={size} style={styles.ringTurn}>
        <Circle cx={size / 2} cy={size / 2} r={radius} stroke={colors.border} strokeWidth={thickness} opacity={0.6} fill="none" />
        {shown.map((part) => {
          const length = (part.value / total) * around;
          const offset = -before;
          before += length;
          return (
            <Circle
              key={part.key}
              cx={size / 2}
              cy={size / 2}
              r={radius}
              stroke={part.color}
              strokeWidth={thickness}
              strokeDasharray={`${Math.max(0, length - gap)} ${around}`}
              strokeDashoffset={offset}
              fill="none"
            />
          );
        })}
      </Svg>
      <View style={styles.ringCentre}>{children}</View>
    </View>
  );
}

/** A curve through the points that never overshoots them. */
function smoothPath(points: { x: number; y: number }[]): string {
  return points
    .map((point, i) => {
      if (i === 0) return `M ${point.x} ${point.y}`;
      const previous = points[i - 1];
      const middle = (previous.x + point.x) / 2;
      return `C ${middle} ${previous.y} ${middle} ${point.y} ${point.x} ${point.y}`;
    })
    .join(" ");
}

export function Sparkline({ values, color }: { values: number[]; color: string }) {
  const [width, setWidth] = useState(0);
  const height = 30;
  const max = Math.max(1, ...values);
  const points = values.map((value, i) => ({
    x: 4 + (i * (width - 8)) / Math.max(1, values.length - 1),
    y: height - 4 - (value / max) * (height - 8),
  }));
  const last = points[points.length - 1];

  return (
    <View style={{ height }} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      {width > 0 && last ? (
        <Svg width={width} height={height}>
          <Path d={smoothPath(points)} stroke={color} strokeWidth={2} fill="none" strokeLinecap="round" />
          <Circle cx={last.x} cy={last.y} r={3.5} fill={color} />
        </Svg>
      ) : null}
    </View>
  );
}

export interface TrendPoint {
  key: string;
  label: string;
  enquiries: number;
  joined: number;
}

const PLOT_HEIGHT = 140;
const PLOT_TOP = 10;
const AXIS_WIDTH = 22;

/** Enquiries and joinings over time. Tap a period to read its numbers; the latest shows first. */
export function TrendArea({ points }: { points: TrendPoint[] }) {
  const { colors } = useTheme();
  const series = useSeriesColors();
  const [width, setWidth] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);

  if (points.length === 0) return <EmptyNote text="No enquiries in this period yet." />;

  const selected = points.find((p) => p.key === picked) ?? points[points.length - 1];
  const selectedIndex = points.indexOf(selected);
  // An even top value keeps the middle gridline on a whole number.
  const max = Math.ceil(Math.max(2, ...points.flatMap((p) => [p.enquiries, p.joined])) / 2) * 2;
  const column = Math.max(0, width - AXIS_WIDTH) / points.length;
  const x = (i: number) => AXIS_WIDTH + column * (i + 0.5);
  const y = (value: number) => PLOT_TOP + (1 - value / max) * (PLOT_HEIGHT - PLOT_TOP);
  const curve = (field: "enquiries" | "joined") => smoothPath(points.map((p, i) => ({ x: x(i), y: y(p[field]) })));
  const area = (field: "enquiries" | "joined") => `${curve(field)} L ${x(points.length - 1)} ${PLOT_HEIGHT} L ${x(0)} ${PLOT_HEIGHT} Z`;

  return (
    <View style={styles.trend}>
      <View style={styles.readout}>
        {(
          [
            ["enquiries", "Enquiries"],
            ["joined", "Admitted"],
          ] as const
        ).map(([field, label]) => (
          <View key={field}>
            <View style={styles.readoutLabel}>
              <View style={[styles.dot, { backgroundColor: series[field] }]} />
              <Text style={[styles.cardNote, { color: colors.textMuted }]}>{label}</Text>
            </View>
            <Text style={[styles.readoutValue, { color: colors.textPrimary }]}>{selected[field]}</Text>
          </View>
        ))}
        <Text style={[styles.readoutPeriod, { color: colors.textMuted }]}>{selected.label}</Text>
      </View>

      <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
        <View style={{ height: PLOT_HEIGHT + 2 }}>
          {width > 0 ? (
            <Svg width={width} height={PLOT_HEIGHT + 2}>
              <Defs>
                {(["enquiries", "joined"] as const).map((field) => (
                  <LinearGradient key={field} id={`trend-${field}`} x1="0" y1="0" x2="0" y2="1">
                    <Stop offset="0" stopColor={series[field]} stopOpacity={0.18} />
                    <Stop offset="1" stopColor={series[field]} stopOpacity={0} />
                  </LinearGradient>
                ))}
              </Defs>
              {[0, max / 2, max].map((value) => (
                <Line key={value} x1={AXIS_WIDTH} x2={width} y1={y(value)} y2={y(value)} stroke={colors.border} strokeWidth={1} strokeDasharray={value === 0 ? undefined : "2,4"} />
              ))}
              {(["enquiries", "joined"] as const).map((field) => (
                <Path key={`a-${field}`} d={area(field)} fill={`url(#trend-${field})`} />
              ))}
              {(["enquiries", "joined"] as const).map((field) => (
                <Path key={field} d={curve(field)} stroke={series[field]} strokeWidth={2.5} fill="none" strokeLinecap="round" />
              ))}
              {(["enquiries", "joined"] as const).map((field) => (
                <Circle key={`c-${field}`} cx={x(selectedIndex)} cy={y(selected[field])} r={4.5} fill={series[field]} stroke={colors.surface} strokeWidth={2} />
              ))}
            </Svg>
          ) : null}
          {[0, max / 2, max].map((value) => (
            <Text key={value} style={[styles.axis, { color: colors.textMuted, top: y(value) - 8 }]}>
              {value}
            </Text>
          ))}
        </View>
        <View style={styles.months}>
          {points.map((p) => (
            <Text
              key={p.key}
              numberOfLines={1}
              style={[styles.month, { color: p.key === selected.key ? colors.textPrimary : colors.textMuted, fontWeight: p.key === selected.key ? "800" : "600" }]}
            >
              {p.label}
            </Text>
          ))}
        </View>
        {/* Full-height columns over plot and labels, so a period is easy to hit. */}
        <View style={styles.hitRow}>
          {points.map((p) => (
            <Pressable
              key={p.key}
              style={styles.hit}
              onPress={() => setPicked(p.key)}
              accessibilityRole="button"
              accessibilityLabel={`${p.label}: ${p.enquiries} enquiries, ${p.joined} admitted`}
            />
          ))}
        </View>
      </View>
    </View>
  );
}

/** Ranked list where each row is shaded in proportion to its value. */
export function ShareList({ rows, color }: { rows: { key: string; label: string; value: number }[]; color: string }) {
  const { colors } = useTheme();
  const top = Math.max(1, ...rows.map((row) => row.value));
  const total = rows.reduce((sum, row) => sum + row.value, 0) || 1;
  return (
    <View style={styles.shareList}>
      {rows.map((row) => (
        <View key={row.key} style={styles.shareRow}>
          <View style={styles.shareHead}>
            <Text style={[styles.shareLabel, { color: colors.textPrimary }]} numberOfLines={1}>
              {row.label}
            </Text>
            <Text style={[styles.shareValue, { color: colors.textPrimary }]}>{row.value}</Text>
            <Text style={[styles.sharePercent, { color: colors.textMuted }]}>{Math.round((row.value / total) * 100)}%</Text>
          </View>
          <View style={[styles.shareTrack, { backgroundColor: colors.border }]}>
            <View style={[styles.shareFill, { width: `${(row.value / top) * 100}%`, backgroundColor: color }]} />
          </View>
        </View>
      ))}
    </View>
  );
}

/** Upright columns for a handful of categories. */
export function Columns({ rows, color }: { rows: { key: string; label: string; value: number }[]; color: string }) {
  const { colors } = useTheme();
  const top = Math.max(1, ...rows.map((row) => row.value));
  return (
    <View style={styles.columns}>
      {rows.map((row) => (
        <View key={row.key} style={styles.column} accessible accessibilityLabel={`${row.label}: ${row.value}`}>
          <Text style={[styles.columnValue, { color: colors.textPrimary }]}>{row.value}</Text>
          <View style={[styles.columnBar, { height: Math.max(4, (row.value / top) * 96), backgroundColor: color }]} />
          <Text style={[styles.columnLabel, { color: colors.textMuted }]} numberOfLines={2}>
            {row.label}
          </Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 22, padding: 18, gap: 18 },
  cardHead: { gap: 2 },
  cardTitle: { fontSize: 15, fontWeight: "800", letterSpacing: -0.2 },
  cardNote: { fontSize: 12, fontWeight: "500", lineHeight: 17 },
  empty: { fontSize: 13, fontWeight: "500", textAlign: "center", paddingVertical: 10 },
  // Starts the ring at twelve o'clock.
  ringTurn: { transform: [{ rotate: "-90deg" }] },
  ringCentre: { position: "absolute", left: 0, top: 0, right: 0, bottom: 0, alignItems: "center", justifyContent: "center" },
  trend: { gap: 12 },
  readout: { flexDirection: "row", gap: 24, alignItems: "flex-start" },
  readoutLabel: { flexDirection: "row", alignItems: "center", gap: 6 },
  readoutValue: { fontSize: 24, fontWeight: "800", letterSpacing: -0.5 },
  readoutPeriod: { marginLeft: "auto", fontSize: 12, fontWeight: "800" },
  dot: { width: 8, height: 8, borderRadius: 4 },
  axis: { position: "absolute", left: 0, fontSize: 10, fontWeight: "600" },
  months: { flexDirection: "row", paddingLeft: AXIS_WIDTH, marginTop: 6 },
  month: { flex: 1, textAlign: "center", fontSize: 11 },
  hitRow: { position: "absolute", left: AXIS_WIDTH, right: 0, top: 0, bottom: 0, flexDirection: "row" },
  hit: { flex: 1 },
  shareList: { gap: 14 },
  shareRow: { gap: 7 },
  shareHead: { flexDirection: "row", alignItems: "center", gap: 10 },
  shareLabel: { flex: 1, fontSize: 13, fontWeight: "700" },
  shareValue: { fontSize: 13, fontWeight: "800" },
  sharePercent: { width: 38, textAlign: "right", fontSize: 12, fontWeight: "600" },
  shareTrack: { height: 6, borderRadius: 3, overflow: "hidden" },
  shareFill: { height: 6, borderRadius: 3 },
  columns: { flexDirection: "row", alignItems: "flex-end", justifyContent: "space-around", gap: 8 },
  column: { flex: 1, maxWidth: 64, alignItems: "center", gap: 6 },
  columnValue: { fontSize: 13, fontWeight: "800" },
  columnBar: { width: 28, borderTopLeftRadius: 8, borderTopRightRadius: 8, borderBottomLeftRadius: 2, borderBottomRightRadius: 2 },
  columnLabel: { fontSize: 10.5, fontWeight: "600", textAlign: "center", height: 28 },
});
