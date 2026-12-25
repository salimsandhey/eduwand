import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useTheme } from "../../theme/ThemeContext";
import type {
  EnrolmentBySource,
  EnrolmentCounsellorPerformance,
  EnrolmentFunnel,
  EnrolmentGradeDemand,
  EnrolmentLostReasons,
  EnrolmentStageVelocity,
  EnrolmentTaskOutcomes,
  EnrolmentTrend,
  EnrolmentYearlyTrend,
  PipelineStage,
} from "../../api/client";
import { capitalizeFirst } from "../../utils/text";
import { SOURCE_LABEL } from "../../utils/leads";
import { Columns, EmptyNote, ReportCard, Ring, ShareList, Sparkline, TrendArea, useSeriesColors } from "./ReportCharts";

export interface Reports {
  funnel: EnrolmentFunnel;
  bySource: EnrolmentBySource;
  team: EnrolmentCounsellorPerformance[];
  trend: EnrolmentTrend;
  velocity: EnrolmentStageVelocity[];
  lost: EnrolmentLostReasons;
  tasks: EnrolmentTaskOutcomes;
  grades: EnrolmentGradeDemand;
  yearly: EnrolmentYearlyTrend;
}

const TABS = [
  { key: "overview", label: "Overview" },
  { key: "pipeline", label: "Pipeline" },
  { key: "team", label: "Team" },
] as const;

type Tab = (typeof TABS)[number]["key"];

function titleCase(value: string): string {
  return value.replace(/_/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
}

function monthLabel(period: string): string {
  const [year, month] = period.split("-").map(Number);
  if (!year || !month) return period;
  return new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString("en-IN", { month: "short" });
}

function percent(part: number, whole: number): number {
  return whole === 0 ? 0 : Math.round((part / whole) * 100);
}

/** Largest first. */
function ranked(record: Record<string, number>): { key: string; value: number }[] {
  return Object.entries(record)
    .filter(([, value]) => value > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([key, value]) => ({ key, value }));
}

export function ReportsView({ data, stages }: { data: Reports; stages: PipelineStage[] }) {
  const { colors } = useTheme();
  const [tab, setTab] = useState<Tab>("overview");

  return (
    <View style={styles.section}>
      <Summary data={data} />

      <View style={[styles.tabs, { borderBottomColor: colors.border }]}>
        {TABS.map(({ key, label }) => {
          const active = key === tab;
          return (
            <Pressable key={key} onPress={() => setTab(key)} style={styles.tab} accessibilityRole="tab" accessibilityState={{ selected: active }}>
              <Text style={[styles.tabLabel, { color: active ? colors.textPrimary : colors.textMuted }]}>{label}</Text>
              <View style={[styles.tabLine, { backgroundColor: active ? colors.accent : "transparent" }]} />
            </Pressable>
          );
        })}
      </View>

      {tab === "overview" ? <Overview data={data} /> : tab === "pipeline" ? <Pipeline data={data} stages={stages} /> : <Team data={data} />}
    </View>
  );
}

/** Where every enquiry ended up, then how this month compares with the last. */
function Summary({ data }: { data: Reports }) {
  const { colors, cardShadow } = useTheme();
  const series = useSeriesColors();
  const { funnel, trend } = data;
  // The server counts a lead as converted from the moment a seat is offered, hence "admitted" rather than "joined".

  const lost = funnel.byStatus.lost ?? 0;
  const open = Math.max(0, funnel.totalCount - funnel.convertedCount - lost);
  const parts = [
    { key: "joined", label: "Admitted", value: funnel.convertedCount, color: series.joined },
    { key: "open", label: "Still open", value: open, color: series.enquiries },
    { key: "lost", label: "Lost", value: lost, color: series.lost },
  ];

  return (
    <View style={styles.summary}>
      <View style={[styles.overall, { backgroundColor: colors.surface }, cardShadow]}>
        <Ring size={128} thickness={14} parts={parts} total={funnel.totalCount || 1}>
          <Text style={[styles.rate, { color: colors.textPrimary }]}>{percent(funnel.convertedCount, funnel.totalCount)}%</Text>
          <Text style={[styles.rateLabel, { color: colors.textMuted }]}>admitted</Text>
        </Ring>
        <View style={styles.legend}>
          <Text style={[styles.total, { color: colors.textPrimary }]}>
            {funnel.totalCount} <Text style={[styles.totalLabel, { color: colors.textMuted }]}>{funnel.totalCount === 1 ? "enquiry" : "enquiries"}</Text>
          </Text>
          {parts.map((part) => (
            <View key={part.key} style={styles.legendRow}>
              <View style={[styles.dot, { backgroundColor: part.color }]} />
              <Text style={[styles.legendLabel, { color: colors.textSecondary }]}>{part.label}</Text>
              <Text style={[styles.legendValue, { color: colors.textPrimary }]}>{part.value}</Text>
            </View>
          ))}
        </View>
      </View>

      <View style={styles.tiles}>
        <MonthTile label="New this month" values={trend.periods.map((p) => p.newEnquiries)} color={series.enquiries} />
        <MonthTile label="Admitted this month" values={trend.periods.map((p) => p.converted)} color={series.joined} />
      </View>
    </View>
  );
}

function MonthTile({ label, values, color }: { label: string; values: number[]; color: string }) {
  const { colors, cardShadow } = useTheme();
  const now = values[values.length - 1] ?? 0;
  const change = now - (values[values.length - 2] ?? 0);
  return (
    <View style={[styles.tile, { backgroundColor: colors.surface }, cardShadow]}>
      <Text style={[styles.tileLabel, { color: colors.textMuted }]}>{label}</Text>
      <Text style={[styles.tileValue, { color: colors.textPrimary }]}>{now}</Text>
      <Text style={[styles.tileChange, { color: colors.textMuted }]}>
        {change === 0 ? "Same as last month" : `${Math.abs(change)} ${change > 0 ? "more" : "fewer"} than last month`}
      </Text>
      <Sparkline values={values} color={color} />
    </View>
  );
}

function Overview({ data }: { data: Reports }) {
  const { colors } = useTheme();
  const series = useSeriesColors();
  const [range, setRange] = useState<"months" | "years">("months");

  const points =
    range === "months"
      ? data.trend.periods.map((p) => ({ key: p.period, label: monthLabel(p.period), enquiries: p.newEnquiries, joined: p.converted }))
      : data.yearly.years.map((y) => ({ key: y.year, label: y.year, enquiries: y.newEnquiries, joined: y.converted }));

  const sources = ranked(data.bySource.bySource).map((s) => ({ ...s, label: SOURCE_LABEL[s.key] ?? titleCase(s.key) }));
  const grades = ranked(data.grades.byGrade)
    .slice(0, 6)
    .map((g) => ({ ...g, label: g.key === "Not specified" ? "Not given" : capitalizeFirst(g.key) }));

  return (
    <View style={styles.section}>
      <ReportCard title="Trend">
        <View style={[styles.switch, { backgroundColor: colors.border + "80" }]}>
          {(["months", "years"] as const).map((key) => (
            <Pressable
              key={key}
              onPress={() => setRange(key)}
              style={[styles.switchItem, range === key && { backgroundColor: colors.surface }]}
              accessibilityRole="button"
              accessibilityState={{ selected: range === key }}
            >
              <Text style={[styles.switchText, { color: range === key ? colors.accent : colors.textMuted }]}>
                {key === "months" ? "6 months" : "By year"}
              </Text>
            </Pressable>
          ))}
        </View>
        <TrendArea key={range} points={points} />
      </ReportCard>

      <ReportCard title="Where enquiries come from">
        {sources.length ? <ShareList rows={sources} color={series.enquiries} /> : <EmptyNote text="No enquiries yet." />}
      </ReportCard>

      <ReportCard title="Classes in demand">
        {grades.length ? <Columns rows={grades} color={series.enquiries} /> : <EmptyNote text="No enquiries yet." />}
      </ReportCard>
    </View>
  );
}

function Pipeline({ data, stages }: { data: Reports; stages: PipelineStage[] }) {
  const { colors } = useTheme();
  const series = useSeriesColors();
  const { funnel, velocity, lost } = data;

  const waits = velocity.filter((s): s is typeof s & { avgDays: number } => s.avgDays !== null);
  const reasons = ranked(lost.byReason)
    .slice(0, 6)
    .map((r) => ({ ...r, label: r.key }));
  const most = Math.max(1, ...stages.map((s) => funnel.byStatus[s.key] ?? 0));

  return (
    <View style={styles.section}>
      <ReportCard title="Leads by stage" note="Where every enquiry stands today">
        {stages.length ? (
          <View>
            {stages.map((stage, index) => {
              const value = funnel.byStatus[stage.key] ?? 0;
              const color = stage.isConverted ? series.joined : stage.key === "lost" ? series.lost : series.enquiries;
              return (
                <View key={stage.key} style={styles.stageRow}>
                  <View style={styles.rail}>
                    <View style={[styles.railLine, { backgroundColor: index === 0 ? "transparent" : colors.border }]} />
                    <View style={[styles.railDot, { borderColor: color, backgroundColor: value ? color : colors.surface }]} />
                    <View style={[styles.railLine, { backgroundColor: index === stages.length - 1 ? "transparent" : colors.border }]} />
                  </View>
                  <Text style={[styles.stageName, { color: value ? colors.textPrimary : colors.textMuted }]} numberOfLines={1}>
                    {stage.label}
                  </Text>
                  <View style={styles.stageTrack}>
                    <View style={[styles.stageBar, { width: `${(value / most) * 100}%`, backgroundColor: color }]} />
                  </View>
                  <Text style={[styles.stageValue, { color: value ? colors.textPrimary : colors.textMuted }]}>{value}</Text>
                </View>
              );
            })}
          </View>
        ) : (
          <EmptyNote text="No stages set up yet." />
        )}
      </ReportCard>

      <ReportCard title="Days in each stage" note="Average before a lead moves on">
        {waits.length ? (
          <View style={styles.waits}>
            {waits.map((s) => (
              <View key={s.stageKey} style={[styles.wait, { borderColor: colors.accentSoft, backgroundColor: colors.accentSoft }]}>
                <Text style={[styles.waitValue, { color: colors.accent }]}>{s.avgDays === 0 ? "<1" : s.avgDays}</Text>
                <Text style={[styles.waitLabel, { color: colors.textMuted }]} numberOfLines={1}>
                  {s.stageLabel}
                </Text>
              </View>
            ))}
          </View>
        ) : (
          <EmptyNote text="Not enough stage movement yet." />
        )}
      </ReportCard>

      <ReportCard title="Why families did not join">
        {reasons.length ? <ShareList rows={reasons} color={colors.textMuted} /> : <EmptyNote text="No lost leads recorded." />}
      </ReportCard>
    </View>
  );
}

function Team({ data }: { data: Reports }) {
  const { colors } = useTheme();
  const series = useSeriesColors();
  const { team, tasks } = data;

  return (
    <View style={styles.section}>
      <ReportCard title="Counsellors" note="Share of each person's enquiries that were admitted">
        {team.length ? (
          team.slice(0, 5).map((person) => (
            <View key={person.ownerUserId} style={styles.person}>
              <View style={[styles.initial, { backgroundColor: colors.accentSoft }]}>
                <Text style={[styles.initialText, { color: colors.accent }]}>{person.fullName.trim().charAt(0).toUpperCase()}</Text>
              </View>
              <View style={styles.personBody}>
                <Text style={[styles.personName, { color: colors.textPrimary }]} numberOfLines={1}>
                  {capitalizeFirst(person.fullName)}
                </Text>
                <Text style={[styles.personDetail, { color: colors.textMuted }]}>
                  {person.convertedCount} of {person.totalCount} admitted
                </Text>
              </View>
              <Ring size={48} thickness={5} total={1} parts={[{ key: "rate", value: person.conversionRate, color: series.joined }]}>
                <Text style={[styles.personRate, { color: colors.textPrimary }]}>{Math.round(person.conversionRate * 100)}%</Text>
              </Ring>
            </View>
          ))
        ) : (
          <EmptyNote text="No enquiries are assigned to anyone yet." />
        )}
      </ReportCard>

      {tasks.totalCount ? (
        <ReportCard title="Follow-ups sent" note={`${tasks.totalCount} ${tasks.totalCount === 1 ? "task" : "tasks"} in total`}>
          <View style={styles.waits}>
            {tasks.channelEffectiveness.map((c) => (
              <View key={c.channel} style={[styles.wait, { borderColor: colors.border }]}>
                <Text style={[styles.waitValue, { color: colors.textPrimary }]}>
                  {c.sent}/{c.total}
                </Text>
                <Text style={[styles.waitLabel, { color: colors.textMuted }]} numberOfLines={1}>
                  {titleCase(c.channel)}
                </Text>
              </View>
            ))}
          </View>
        </ReportCard>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: 16 },
  summary: { gap: 12 },
  overall: { borderRadius: 22, padding: 18, flexDirection: "row", alignItems: "center", gap: 20 },
  rate: { fontSize: 28, fontWeight: "800", letterSpacing: -0.8 },
  rateLabel: { fontSize: 11, fontWeight: "600", marginTop: -2 },
  legend: { flex: 1, gap: 9 },
  total: { fontSize: 22, fontWeight: "800", marginBottom: 2 },
  totalLabel: { fontSize: 12, fontWeight: "600" },
  legendRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  dot: { width: 9, height: 9, borderRadius: 5 },
  legendLabel: { flex: 1, fontSize: 12.5, fontWeight: "600" },
  legendValue: { fontSize: 13, fontWeight: "800" },
  tiles: { flexDirection: "row", gap: 12 },
  tile: { flex: 1, borderRadius: 20, padding: 14, gap: 2 },
  tileLabel: { fontSize: 11.5, fontWeight: "700" },
  tileValue: { fontSize: 30, fontWeight: "800", letterSpacing: -1 },
  tileChange: { fontSize: 10.5, fontWeight: "500", marginBottom: 6 },
  tabs: { flexDirection: "row", borderBottomWidth: 1 },
  tab: { flex: 1, alignItems: "center", gap: 10, paddingTop: 4 },
  tabLabel: { fontSize: 13.5, fontWeight: "800" },
  tabLine: { height: 3, width: 44, borderTopLeftRadius: 3, borderTopRightRadius: 3 },
  switch: { flexDirection: "row", alignSelf: "flex-start", borderRadius: 10, padding: 3 },
  switchItem: { paddingHorizontal: 14, paddingVertical: 6, borderRadius: 8 },
  switchText: { fontSize: 12, fontWeight: "700" },
  stageRow: { flexDirection: "row", alignItems: "center", gap: 10, height: 36 },
  rail: { width: 12, alignSelf: "stretch", alignItems: "center" },
  railLine: { flex: 1, width: 2 },
  railDot: { width: 12, height: 12, borderRadius: 6, borderWidth: 2 },
  stageName: { width: 78, fontSize: 13, fontWeight: "700" },
  stageTrack: { flex: 1 },
  stageBar: { height: 10, borderRadius: 5 },
  stageValue: { width: 30, textAlign: "right", fontSize: 14, fontWeight: "800" },
  waits: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  wait: { flexGrow: 1, flexBasis: "28%", borderWidth: 1, borderRadius: 14, paddingVertical: 12, alignItems: "center", gap: 2 },
  waitValue: { fontSize: 20, fontWeight: "800" },
  waitLabel: { fontSize: 11, fontWeight: "600" },
  person: { flexDirection: "row", alignItems: "center", gap: 12 },
  initial: { width: 42, height: 42, borderRadius: 21, alignItems: "center", justifyContent: "center" },
  initialText: { fontSize: 16, fontWeight: "800" },
  personBody: { flex: 1, gap: 2 },
  personName: { fontSize: 14, fontWeight: "800" },
  personDetail: { fontSize: 12, fontWeight: "500" },
  personRate: { fontSize: 11, fontWeight: "800" },
});
