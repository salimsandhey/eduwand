import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, FlatList, Image, Pressable, RefreshControl, StyleSheet, Text, TextInput, View } from "react-native";
import { useFocusEffect } from "@react-navigation/native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { RootStackParamList } from "../../navigation/types";
import { useAuth } from "../../context/AuthContext";
import { useTheme } from "../../theme/ThemeContext";
import { Screen } from "../../components/Screen";
import { Dropdown } from "../../components/Dropdown";
import { EdgeFadeScroll } from "../../components/EdgeFadeScroll";
import { LeadRow } from "../../components/leads/LeadRow";
import { LogCallSheet } from "../../components/leads/LogCallSheet";
import { useKeyboardOverlap } from "../../hooks/useKeyboardOverlap";
import { usePipelineStages } from "../../hooks/usePipelineStages";
import { api, Enquiry } from "../../api/client";
import { decorativeAssets } from "../../theme/decorativeAssets";
import { softCardShadow } from "../../theme/tokens";
import { todayBounds } from "../../utils/leads";
import { describeError } from "../../utils/errorMessage";
import { capitalizeFirst } from "../../utils/text";

type Props = NativeStackScreenProps<RootStackParamList, "Pipeline">;
type Due = "all" | "late" | "today" | "upcoming";

const PAGE_SIZE = 30;
const DUE_TABS: { key: Due; label: string }[] = [
  { key: "all", label: "All" },
  { key: "late", label: "Late" },
  { key: "today", label: "Today" },
  { key: "upcoming", label: "Upcoming" },
];

// Each stage's picture and card colour, so it is recognised before it is read.
const STAGE_LOOK: Record<string, { art: number; tint: string }> = {
  new: { art: decorativeAssets.idCard, tint: "#F8EAF4" },
  contacted: { art: decorativeAssets.paperPlane, tint: "#FFF3D9" },
  visit_scheduled: { art: decorativeAssets.classBooks, tint: "#E3F8F6" },
  application: { art: decorativeAssets.classNotebook, tint: "#F4F1E8" },
  admitted: { art: decorativeAssets.badgeRibbon, tint: "#FFE9EE" },
  enrolled: { art: decorativeAssets.cap, tint: "#EFE9FB" },
  lost: { art: decorativeAssets.classBookmark, tint: "#F1EEEC" },
};
// For a stage a school added itself.
const FALLBACK_LOOK = { art: decorativeAssets.starburst, tint: "#F7F5F1" };

const format = (n: number) => n.toLocaleString("en-IN");

/**
 * The admission journey, one stage at a time: pick a stage card, then
 * narrow it (late / today, my leads, class, search). The list loads in pages,
 * so it works the same with ten families or ten thousand.
 */
export function PipelineBoardScreen({ navigation }: Props) {
  const { accessToken, user } = useAuth();
  const { colors, pressedOpacity } = useTheme();
  const { stages } = usePipelineStages();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardOverlap({ bottomInset: insets.bottom });

  const [stageKey, setStageKey] = useState<string | null>(null);
  const [due, setDue] = useState<Due>("all");
  const [mineOnly, setMineOnly] = useState(false);
  const [grade, setGrade] = useState("");
  const [grades, setGrades] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");

  const [items, setItems] = useState<Enquiry[]>([]);
  const [stageCounts, setStageCounts] = useState<Record<string, number>>({});
  const [dueCounts, setDueCounts] = useState<Record<string, number>>({});
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [callLead, setCallLead] = useState<Enquiry | null>(null);
  const requestId = useRef(0);

  const stage = stages.find((s) => s.key === stageKey) ?? stages[0];
  const isClosedStage = stage?.key === "lost" || stage?.key === "enrolled";
  const activeDue: Due = isClosedStage ? "all" : due;

  useEffect(() => {
    const timer = setTimeout(() => setSearch(query.trim()), 350);
    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    if (!accessToken) return;
    api
      .listClassSections(accessToken)
      .then((sections) => setGrades([...new Set(sections.map((s) => s.className))]))
      .catch(() => undefined);
  }, [accessToken]);

  const params = useMemo(
    () => ({
      status: stage?.key,
      due: activeDue === "all" ? undefined : activeDue,
      ownerUserId: mineOnly ? user?.id : undefined,
      gradeInterest: grade || undefined,
      q: search || undefined,
      sort: isClosedStage ? undefined : ("due" as const),
      pageSize: String(PAGE_SIZE),
    }),
    [stage?.key, activeDue, mineOnly, user?.id, grade, search, isClosedStage]
  );

  const load = useCallback(async () => {
    if (!accessToken || !params.status) return;
    const id = ++requestId.current;
    setIsLoading(true);
    setError(null);
    try {
      const res = await api.listEnquiries(accessToken, { ...params, ...todayBounds(), page: "1" });
      if (id !== requestId.current) return;
      setItems(res.data ?? []);
      setTotal((res.meta?.totalCount as number) ?? 0);
      setStageCounts((res.meta?.stageCounts as Record<string, number>) ?? {});
      setDueCounts((res.meta?.dueCounts as Record<string, number>) ?? {});
      setPage(1);
    } catch (err) {
      if (id === requestId.current) {
        setItems([]);
        setError(describeError(err, "Couldn't load the pipeline"));
      }
    } finally {
      if (id === requestId.current) setIsLoading(false);
    }
  }, [accessToken, params]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  async function loadMore() {
    if (!accessToken || isLoading || isLoadingMore || items.length >= total) return;
    const id = requestId.current;
    setIsLoadingMore(true);
    try {
      const res = await api.listEnquiries(accessToken, { ...params, ...todayBounds(), page: String(page + 1) });
      // A filter changed while this page was on its way - drop it.
      if (id !== requestId.current) return;
      setItems((list) => [...list, ...(res.data ?? []).filter((e) => !list.some((x) => x.id === e.id))]);
      setPage((p) => p + 1);
    } catch {
      // Keep what's shown; pulling down retries.
    } finally {
      setIsLoadingMore(false);
    }
  }

  const allCount = stages.reduce((sum, s) => sum + (stageCounts[s.key] ?? 0), 0);
  const joinedKey = stages.find((s) => s.isConverted)?.key;
  const joined = joinedKey ? stageCounts[joinedKey] ?? 0 : 0;
  const stageTotal = stage ? stageCounts[stage.key] ?? 0 : 0;
  const filtered = activeDue !== "all" || mineOnly || !!grade || !!search;

  const header = (
    <View style={styles.listHeader}>
      {/* One illustrated card per stage, in journey order. */}
      <EdgeFadeScroll bleed={16} contentContainerStyle={styles.stageRail}>
        {stages.map((s) => {
          const selected = s.key === stage?.key;
          const look = STAGE_LOOK[s.key] ?? FALLBACK_LOOK;
          return (
            <Pressable
              key={s.key}
              onPress={() => {
                setStageKey(s.key);
                setDue("all");
              }}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              accessibilityLabel={`${s.label}, ${stageCounts[s.key] ?? 0}`}
              style={({ pressed }) => [
                styles.stageCard,
                { backgroundColor: selected ? colors.accent : look.tint },
                pressed && { opacity: pressedOpacity },
              ]}
            >
              {/* The picture sits on white when selected, so its plum lines stay visible. */}
              {/* A background is always set: adding one later can square off the corners on Android. */}
              <View collapsable={false} style={[styles.stageArtWrap, { backgroundColor: selected ? colors.surface : "transparent" }]}>
                <Image source={look.art} style={[styles.stageArt, selected && styles.stageArtOn]} resizeMode="contain" />
              </View>
              <View>
                <Text style={[styles.stageCount, { color: selected ? colors.accentOn : colors.textPrimary }]} numberOfLines={1}>
                  {format(stageCounts[s.key] ?? 0)}
                </Text>
                <Text style={[styles.stageName, { color: selected ? colors.accentOn : colors.textMuted }]} numberOfLines={1}>
                  {s.label}
                </Text>
              </View>
            </Pressable>
          );
        })}
      </EdgeFadeScroll>

      <View style={[styles.search, { backgroundColor: colors.surfaceRaised, borderColor: colors.border }]}>
        <Ionicons name="search-outline" size={18} color={colors.textMuted} />
        <TextInput
          style={[styles.searchInput, { color: colors.textPrimary }]}
          value={query}
          onChangeText={setQuery}
          placeholder={`Search in ${stage?.label ?? "this stage"}`}
          placeholderTextColor={colors.textMuted}
          returnKeyType="search"
          autoCorrect={false}
        />
        {query ? (
          <Pressable onPress={() => setQuery("")} hitSlop={8} accessibilityLabel="Clear search">
            <Ionicons name="close-circle" size={18} color={colors.textMuted} />
          </Pressable>
        ) : null}
      </View>

      {!isClosedStage ? (
        <View style={[styles.dueTabs, { borderBottomColor: colors.border }]}>
          {DUE_TABS.map((tab) => {
            const selected = activeDue === tab.key;
            const count = tab.key === "all" ? stageTotal : dueCounts[tab.key] ?? 0;
            const late = tab.key === "late" && count > 0;
            return (
              <Pressable
                key={tab.key}
                onPress={() => setDue(tab.key)}
                accessibilityRole="tab"
                accessibilityState={{ selected }}
                accessibilityLabel={`${tab.label}, ${count}`}
                style={[styles.dueTab, { borderBottomColor: selected ? colors.accent : "transparent" }]}
              >
                <Text style={[styles.dueLabel, { color: selected ? colors.accent : colors.textMuted }]} numberOfLines={1}>
                  {tab.label}
                </Text>
                <Text style={[styles.dueCount, { color: late ? colors.danger : selected ? colors.accent : colors.textMuted }]} numberOfLines={1}>
                  {format(count)}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}

      <View style={styles.filterRow}>
        <Pressable
          onPress={() => setMineOnly((v) => !v)}
          accessibilityRole="switch"
          accessibilityState={{ checked: mineOnly }}
          style={({ pressed }) => [
            styles.mine,
            { backgroundColor: mineOnly ? colors.accentSoft : colors.surfaceRaised, borderColor: mineOnly ? colors.accent : colors.border },
            pressed && { opacity: pressedOpacity },
          ]}
        >
          <Ionicons name={mineOnly ? "person" : "person-outline"} size={14} color={mineOnly ? colors.accent : colors.textSecondary} />
          <Text style={[styles.mineText, { color: mineOnly ? colors.accent : colors.textSecondary }]}>My leads</Text>
        </Pressable>
        {grades.length > 0 ? (
          <Dropdown
            title="Class"
            options={[{ key: "", label: "All classes" }, ...grades.map((g) => ({ key: g, label: capitalizeFirst(g) }))]}
            selectedKey={grade}
            onSelect={setGrade}
            triggerLabel={grade ? capitalizeFirst(grade) : "All classes"}
            hue={colors.accent}
            active={!!grade}
          />
        ) : null}
        <Text style={[styles.resultCount, { color: colors.textMuted }]} numberOfLines={1}>
          {isLoading ? "" : `${format(total)} shown`}
        </Text>
      </View>
    </View>
  );

  return (
    <Screen edges={["top", "bottom"]}>
      <View style={styles.topBar}>
        <Pressable
          onPress={() => navigation.goBack()}
          style={({ pressed }) => [styles.roundButton, { backgroundColor: colors.backgroundMuted }, pressed && { opacity: pressedOpacity }]}
          accessibilityRole="button"
          accessibilityLabel="Go back"
        >
          <Ionicons name="arrow-back" size={20} color={colors.textPrimary} />
        </Pressable>
        <View style={styles.flex}>
          <Text style={[styles.title, { color: colors.textPrimary }]}>Pipeline</Text>
          <Text style={[styles.subtitle, { color: colors.textMuted }]} numberOfLines={1}>
            {format(allCount)} {allCount === 1 ? "family" : "families"}
            {allCount ? ` · ${Math.round((joined / allCount) * 100)}% joined` : ""}
          </Text>
        </View>
      </View>

      <View ref={keyboard.ref} collapsable={false} onLayout={keyboard.onLayout} style={[styles.flex, keyboard.keyboardVisible && { paddingBottom: keyboard.overlap }]}>
        <FlatList
          data={items}
          keyExtractor={(item) => item.id}
          ListHeaderComponent={header}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={isLoading && items.length > 0} onRefresh={load} tintColor={colors.accent} />}
          onEndReached={loadMore}
          onEndReachedThreshold={0.4}
          renderItem={({ item }) => (
            <LeadRow
              lead={item}
              showOwner={!mineOnly}
              onPress={() => navigation.navigate("EnquiryDetail", { enquiryId: item.id })}
              action={item.status !== "lost" && item.status !== "enrolled" ? { label: "Log call", onPress: () => setCallLead(item) } : undefined}
            />
          )}
          ListEmptyComponent={
            isLoading ? (
              <ActivityIndicator color={colors.accent} style={{ marginTop: 32 }} />
            ) : error ? (
              <View style={styles.empty}>
                <Text style={[styles.emptyText, { color: colors.danger }]}>{error}</Text>
                <Pressable onPress={load} style={[styles.retry, { borderColor: colors.accent }]} accessibilityRole="button">
                  <Text style={[styles.retryText, { color: colors.accent }]}>Try again</Text>
                </Pressable>
              </View>
            ) : (
              <View style={[styles.empty, styles.emptyCard, { backgroundColor: colors.surface }]}>
                <Image source={decorativeAssets.idCard} style={styles.emptyGraphic} resizeMode="contain" />
                <Text style={[styles.emptyTitle, { color: colors.textPrimary }]}>{filtered ? "No match" : "No one here yet"}</Text>
                <Text style={[styles.emptyText, { color: colors.textMuted }]}>
                  {filtered ? "Try another filter or search." : `No family is at ${stage?.label ?? "this stage"} right now.`}
                </Text>
              </View>
            )
          }
          ListFooterComponent={isLoadingMore ? <ActivityIndicator color={colors.accent} style={{ marginVertical: 16 }} /> : undefined}
        />

        {/* Out of the way while typing, so it never covers the results. */}
        {!keyboard.keyboardVisible ? (
          <Pressable
            onPress={() => navigation.navigate("NewEnquiryForm")}
            style={({ pressed }) => [styles.fab, { backgroundColor: colors.accent }, softCardShadow, pressed && { opacity: pressedOpacity }]}
            accessibilityRole="button"
            accessibilityLabel="Add lead"
          >
            <Ionicons name="add" size={28} color={colors.accentOn} />
          </Pressable>
        ) : null}
      </View>

      <LogCallSheet
        visible={!!callLead}
        onClose={() => setCallLead(null)}
        onSaved={load}
        enquiryId={callLead?.id ?? null}
        childName={callLead ? capitalizeFirst(callLead.studentName || callLead.contactName) : ""}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  topBar: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 8 },
  roundButton: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  title: { fontSize: 22, fontWeight: "800", letterSpacing: -0.4 },
  subtitle: { marginTop: 1, fontSize: 12.5, fontWeight: "500" },
  content: { paddingHorizontal: 16, paddingBottom: 96 },
  fab: { position: "absolute", left: 20, bottom: 16, width: 56, height: 56, borderRadius: 28, alignItems: "center", justifyContent: "center" },
  listHeader: { gap: 14, marginTop: 6, marginBottom: 14 },
  stageRail: { gap: 8 },
  stageCard: { flexDirection: "row", alignItems: "center", gap: 8, height: 54, borderRadius: 27, paddingLeft: 7, paddingRight: 18 },
  stageArtWrap: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  stageArt: { width: 30, height: 30 },
  stageArtOn: { transform: [{ rotate: "-8deg" }] },
  stageCount: { fontSize: 17, lineHeight: 21, fontWeight: "800", letterSpacing: -0.3 },
  stageName: { fontSize: 11, lineHeight: 14, fontWeight: "700" },
  search: { flexDirection: "row", alignItems: "center", gap: 8, height: 48, borderWidth: 1, borderRadius: 14, paddingHorizontal: 12 },
  searchInput: { flex: 1, height: "100%", fontSize: 14, paddingVertical: 0 },
  dueTabs: { flexDirection: "row", borderBottomWidth: 1 },
  // The underline sits on the row's own hairline.
  dueTab: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5, height: 42, borderBottomWidth: 3, marginBottom: -1 },
  dueLabel: { fontSize: 13, fontWeight: "800" },
  dueCount: { fontSize: 12, fontWeight: "700" },
  filterRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  mine: { flexDirection: "row", alignItems: "center", gap: 6, borderWidth: 1, borderRadius: 999, paddingHorizontal: 14, height: 38 },
  mineText: { fontSize: 12.5, fontWeight: "700" },
  resultCount: { flex: 1, textAlign: "right", fontSize: 12, fontWeight: "600" },
  empty: { alignItems: "center", gap: 8, paddingVertical: 24 },
  emptyCard: { ...softCardShadow, borderRadius: 22, paddingHorizontal: 20 },
  emptyGraphic: { width: 76, height: 76 },
  emptyTitle: { fontSize: 17, fontWeight: "800" },
  emptyText: { textAlign: "center", fontSize: 13, lineHeight: 19 },
  retry: { borderWidth: 1.5, borderRadius: 20, paddingHorizontal: 18, paddingVertical: 8 },
  retryText: { fontWeight: "700" },
});
