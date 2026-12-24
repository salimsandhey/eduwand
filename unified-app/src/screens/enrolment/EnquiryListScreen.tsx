import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Animated, FlatList, Image, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useFocusEffect } from "@react-navigation/native";
import type { CompositeScreenProps } from "@react-navigation/native";
import type { BottomTabScreenProps } from "@react-navigation/bottom-tabs";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { Ionicons } from "@expo/vector-icons";
import { EnrolmentTabParamList, RootStackParamList } from "../../navigation/types";
import { useAuth } from "../../context/AuthContext";
import { useTheme } from "../../theme/ThemeContext";
import { Screen } from "../../components/Screen";
import { LeadRow } from "../../components/leads/LeadRow";
import { LogCallSheet } from "../../components/leads/LogCallSheet";
import { Chip } from "../../components/leads/Chip";
import { usePipelineStages } from "../../hooks/usePipelineStages";
import { useTabBarScrollHandler } from "../../navigation/TabBarScrollContext";
import { useTabBarClearance, useTabBarTop } from "../../navigation/useTabBarClearance";
import { TypewriterText } from "../../components/TypewriterText";
import { decorativeAssets } from "../../theme/decorativeAssets";
import { softCardShadow } from "../../theme/tokens";
import { api, Enquiry } from "../../api/client";
import { describeError } from "../../utils/errorMessage";
import { capitalizeFirst } from "../../utils/text";

type Props = CompositeScreenProps<BottomTabScreenProps<EnrolmentTabParamList, "Enquiries">, NativeStackScreenProps<RootStackParamList>>;

const PAGE_SIZE = 40;

const QUICK_MENU: { route: "NewEnquiryForm" | "BulkUpload" | "Pipeline"; label: string; icon: keyof typeof Ionicons.glyphMap }[] = [
  { route: "Pipeline", label: "Board view", icon: "grid-outline" },
  { route: "BulkUpload", label: "Bulk upload", icon: "cloud-upload-outline" },
  { route: "NewEnquiryForm", label: "New enquiry", icon: "add" },
];

/** Every lead, searchable, filtered by stage with live counts. */
export function EnquiryListScreen({ navigation }: Props) {
  const { accessToken } = useAuth();
  const { colors, cardShadow, pressedOpacity } = useTheme();
  const { stages } = usePipelineStages();
  const tabBarClearance = useTabBarClearance(18);
  // The + button floats just above the tab bar (and its AI button); the menu opens above it.
  const fabBottom = useTabBarTop(46);
  const [searchFocused, setSearchFocused] = useState(false);
  const [quickMenuOpen, setQuickMenuOpen] = useState(false);
  const quickMenuAnim = useRef(new Animated.Value(0)).current;

  function setQuickMenu(open: boolean) {
    setQuickMenuOpen(open);
    Animated.spring(quickMenuAnim, { toValue: open ? 1 : 0, useNativeDriver: true, tension: 190, friction: 16 }).start();
  }

  function quickGo(route: "NewEnquiryForm" | "BulkUpload" | "Pipeline") {
    setQuickMenu(false);
    navigation.navigate(route);
  }
  const handleTabBarScroll = useTabBarScrollHandler();

  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [stage, setStage] = useState<string | null>(null);
  const [items, setItems] = useState<Enquiry[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [callLead, setCallLead] = useState<Enquiry | null>(null);
  const requestId = useRef(0);

  // Search runs a moment after typing stops.
  useEffect(() => {
    const timer = setTimeout(() => setSearch(query.trim()), 350);
    return () => clearTimeout(timer);
  }, [query]);

  const load = useCallback(async () => {
    if (!accessToken) return;
    const id = ++requestId.current;
    setIsLoading(true);
    setError(null);
    try {
      const res = await api.listEnquiries(accessToken, {
        status: stage ?? undefined,
        q: search || undefined,
        page: "1",
        pageSize: String(PAGE_SIZE),
      });
      if (id !== requestId.current) return;
      setItems(res.data ?? []);
      setCounts((res.meta?.stageCounts as Record<string, number>) ?? {});
      setTotal((res.meta?.totalCount as number) ?? 0);
      setPage(1);
    } catch (err) {
      if (id === requestId.current) setError(describeError(err, "Couldn't load leads"));
    } finally {
      if (id === requestId.current) setIsLoading(false);
    }
  }, [accessToken, stage, search]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  async function loadMore() {
    if (!accessToken || isLoading || isLoadingMore || items.length >= total) return;
    setIsLoadingMore(true);
    try {
      const res = await api.listEnquiries(accessToken, {
        status: stage ?? undefined,
        q: search || undefined,
        page: String(page + 1),
        pageSize: String(PAGE_SIZE),
      });
      setItems((list) => [...list, ...(res.data ?? []).filter((e) => !list.some((x) => x.id === e.id))]);
      setPage((p) => p + 1);
    } catch {
      // Keep what's shown; pulling down retries.
    } finally {
      setIsLoadingMore(false);
    }
  }

  const allCount = Object.values(counts).reduce((sum, n) => sum + n, 0);
  const stageLabel = (key: string) => stages.find((s) => s.key === key)?.label;

  const header = (
    <View>
      <View style={styles.header}>
        <TypewriterText text="Leads" style={[styles.pageTitle, { color: colors.textPrimary }]} cursorColor={colors.primaryBrand} />
        <Text style={[styles.pageSubtitle, { color: colors.textMuted }]}>Every family that enquired, by stage.</Text>
      </View>

      <View style={[styles.searchCard, { backgroundColor: colors.surfaceRaised, borderColor: searchFocused ? colors.accent : colors.border }]}>
        <Ionicons name="search-outline" size={18} color={searchFocused ? colors.accent : colors.textMuted} />
        <TextInput
          style={[styles.searchInput, { color: colors.textPrimary }]}
          value={query}
          onChangeText={setQuery}
          onFocus={() => setSearchFocused(true)}
          onBlur={() => setSearchFocused(false)}
          placeholder="Search name or phone"
          placeholderTextColor={colors.textMuted}
          returnKeyType="search"
          autoCorrect={false}
        />
        {query ? (
          <Pressable onPress={() => setQuery("")} hitSlop={8} accessibilityLabel="Clear search">
            <Ionicons name="close-circle" size={18} color={colors.textMuted} />
          </Pressable>
        ) : null}
        <Image source={decorativeAssets.searchMascotThinking} style={styles.searchMascot} resizeMode="contain" />
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        <Chip label={`All ${allCount}`} selected={stage === null} onPress={() => setStage(null)} />
        {stages.map((s) => (
          <Chip key={s.key} label={`${s.label} ${counts[s.key] ?? 0}`} selected={stage === s.key} onPress={() => setStage(s.key)} />
        ))}
      </ScrollView>

      <View style={styles.listHeaderRow}>
        <Text style={[styles.listCount, { color: colors.textPrimary }]}>
          {total} {total === 1 ? "lead" : "leads"}
        </Text>
        <Pressable
          onPress={() => navigation.navigate("Pipeline")}
          hitSlop={8}
          accessibilityRole="button"
          style={({ pressed }) => [styles.boardLink, pressed && { opacity: pressedOpacity }]}
        >
          <Ionicons name="grid-outline" size={14} color={colors.accent} />
          <Text style={[styles.boardLinkText, { color: colors.accent }]}>Board view</Text>
        </Pressable>
      </View>
    </View>
  );

  return (
    <Screen>
      <FlatList
        data={isLoading && items.length === 0 ? [] : items}
        keyExtractor={(item) => item.id}
        contentContainerStyle={[styles.list, { paddingBottom: tabBarClearance }]}
        ListHeaderComponent={header}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={isLoading && items.length > 0} onRefresh={load} tintColor={colors.accent} />}
        onScroll={handleTabBarScroll}
        scrollEventThrottle={16}
        onEndReached={loadMore}
        onEndReachedThreshold={0.4}
        renderItem={({ item }) => {
          const open = item.status !== "lost" && item.status !== "enrolled";
          return (
            <LeadRow
              lead={item}
              stageLabel={stageLabel(item.status)}
              showOwner
              onPress={() => navigation.navigate("EnquiryDetail", { enquiryId: item.id })}
              action={open ? { label: "Log call", onPress: () => setCallLead(item) } : undefined}
            />
          );
        }}
        ListEmptyComponent={
          isLoading ? (
            <ActivityIndicator color={colors.accent} style={{ marginTop: 40 }} />
          ) : error ? (
            <View style={styles.empty}>
              <Text style={[styles.emptyText, { color: colors.danger }]}>{error}</Text>
              <Pressable onPress={load} style={[styles.retry, { borderColor: colors.accent }]}>
                <Text style={{ color: colors.accent, fontWeight: "700" }}>Try again</Text>
              </Pressable>
            </View>
          ) : (
            <View style={[styles.emptyState, { backgroundColor: colors.surface }]}>
              <Image source={decorativeAssets.idCard} style={styles.emptyGraphic} resizeMode="contain" />
              <Text style={[styles.emptyTitle, { color: colors.textPrimary }]}>{search ? "No match" : "No leads here yet"}</Text>
              <Text style={[styles.emptyText, { color: colors.textMuted }]}>
                {search ? "Try another name or number." : "Tap + to add your first enquiry."}
              </Text>
            </View>
          )
        }
        ListFooterComponent={isLoadingMore ? <ActivityIndicator color={colors.accent} style={{ marginVertical: 16 }} /> : undefined}
      />

      <LogCallSheet
        visible={!!callLead}
        onClose={() => setCallLead(null)}
        onSaved={load}
        enquiryId={callLead?.id ?? null}
        childName={callLead ? capitalizeFirst(callLead.studentName || callLead.contactName) : ""}
      />

      {quickMenuOpen ? <Pressable style={StyleSheet.absoluteFill} onPress={() => setQuickMenu(false)} accessibilityLabel="Close menu" /> : null}

      <Animated.View
        pointerEvents={quickMenuOpen ? "auto" : "none"}
        style={[
          styles.quickMenuPanel,
          { bottom: fabBottom + 68, backgroundColor: colors.surface },
          cardShadow,
          {
            opacity: quickMenuAnim,
            transform: [
              { translateY: quickMenuAnim.interpolate({ inputRange: [0, 1], outputRange: [18, 0] }) },
              { scaleY: quickMenuAnim.interpolate({ inputRange: [0, 1], outputRange: [0.15, 1] }) },
            ],
          },
        ]}
      >
        {QUICK_MENU.map((item, index) => (
          <View key={item.route}>
            {index > 0 ? <View style={[styles.quickMenuDivider, { backgroundColor: colors.border }]} /> : null}
            <Pressable
              onPress={() => quickGo(item.route)}
              style={({ pressed }) => [styles.quickMenuRow, pressed && { opacity: pressedOpacity }]}
              accessibilityRole="button"
            >
              <View style={[styles.quickMenuIcon, { backgroundColor: colors.accentSoft }]}>
                <Ionicons name={item.icon} size={17} color={colors.accent} />
              </View>
              <Text style={[styles.quickMenuLabel, { color: colors.textPrimary }]}>{item.label}</Text>
            </Pressable>
          </View>
        ))}
      </Animated.View>

      <Pressable
        onPress={() => setQuickMenu(!quickMenuOpen)}
        style={({ pressed }) => [styles.primaryFab, { bottom: fabBottom, backgroundColor: colors.accent }, cardShadow, pressed && { opacity: pressedOpacity }]}
        accessibilityRole="button"
        accessibilityLabel="Add"
        accessibilityState={{ expanded: quickMenuOpen }}
      >
        <Animated.View style={{ transform: [{ rotate: quickMenuAnim.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "45deg"] }) }] }}>
          <Ionicons name="add" size={26} color={colors.accentOn} />
        </Animated.View>
      </Pressable>
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: { paddingHorizontal: 18, paddingTop: 14 },
  header: { marginBottom: 4 },
  pageTitle: { fontSize: 28, fontWeight: "800", letterSpacing: -0.6 },
  pageSubtitle: { marginTop: 6, fontSize: 13, fontWeight: "500", lineHeight: 18 },
  searchCard: {
    ...softCardShadow,
    marginTop: 16,
    minHeight: 52,
    borderRadius: 26,
    borderWidth: 1,
    paddingHorizontal: 18,
    paddingRight: 52,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  searchInput: { flex: 1, fontSize: 14, paddingVertical: 0 },
  searchMascot: { position: "absolute", right: 6, top: 4, width: 44, height: 44 },
  chips: { gap: 8, paddingTop: 16, paddingBottom: 4 },
  listHeaderRow: { marginTop: 14, marginBottom: 12, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  listCount: { fontSize: 20, fontWeight: "800", letterSpacing: -0.4 },
  boardLink: { flexDirection: "row", alignItems: "center", gap: 4 },
  boardLinkText: { fontSize: 13, fontWeight: "800" },
  empty: { alignItems: "center", marginTop: 40, gap: 6 },
  emptyState: { ...softCardShadow, marginTop: 6, borderRadius: 24, paddingVertical: 28, paddingHorizontal: 20, alignItems: "center" },
  emptyGraphic: { width: 84, height: 84, marginBottom: 10 },
  emptyTitle: { fontSize: 18, fontWeight: "800" },
  emptyText: { marginTop: 8, textAlign: "center", fontSize: 13, lineHeight: 20 },
  retry: { marginTop: 8, borderWidth: 1.5, borderRadius: 20, paddingHorizontal: 18, paddingVertical: 8 },
  primaryFab: { position: "absolute", right: 20, width: 56, height: 56, borderRadius: 28, alignItems: "center", justifyContent: "center" },
  quickMenuPanel: { position: "absolute", right: 20, width: 186, borderRadius: 20, paddingVertical: 6, transformOrigin: "bottom" },
  quickMenuRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12, paddingVertical: 10 },
  quickMenuIcon: { width: 30, height: 30, borderRadius: 15, alignItems: "center", justifyContent: "center" },
  quickMenuLabel: { fontSize: 13, fontWeight: "700" },
  quickMenuDivider: { height: 1, marginHorizontal: 12 },
});
