import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { View, Text, TextInput, Pressable, StyleSheet, ScrollView, FlatList, ActivityIndicator, Alert, RefreshControl } from "react-native";
import { useFocusEffect } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { RootStackParamList } from "../../navigation/types";
import { useAuth } from "../../context/AuthContext";
import { useToast } from "../../context/ToastContext";
import { describeError } from "../../utils/errorMessage";
import { useTheme } from "../../theme/ThemeContext";
import { spacing, softCardShadow } from "../../theme/tokens";
import { Screen } from "../../components/Screen";
import { StudentAvatar } from "../../components/StudentAvatar";
import { SheetModal } from "../../components/SheetModal";
import { classSectionLabel } from "../../components/EditStudentSheet";
import { api, ClassSection, StudentSort, StudentStub } from "../../api/client";
import { openLink, smsUrl } from "../../utils/studentContact";
import { distinctPhones } from "../../utils/phoneNumbers";
import { csvRow } from "../../utils/csv";
import { shareTextFile } from "../../utils/shareFile";

// One roster across every class the teacher teaches - not nested inside a single class. Matches how
// institutional schools already manage students (admin-dashboard's SchoolStudentsTab.tsx: one
// school-wide list, class as a filter/field, not a navigation boundary). Available to every teacher,
// individual or institutional, for their own classes only (the backend scopes GET/PATCH/DELETE
// /students to classes the caller actually teaches).
//
// The list is searched, sorted and paged by the server (30 at a time) so a large school doesn't
// download every student on each visit. Tapping a student opens their profile.

type Props = NativeStackScreenProps<RootStackParamList, "Students">;

const PAGE_SIZE = 30;
const SEARCH_DEBOUNCE_MS = 350;

function formatCount(n: number): string {
  return `${n} student${n === 1 ? "" : "s"}`;
}

export function StudentsScreen({ navigation, route }: Props) {
  const { accessToken } = useAuth();
  const toast = useToast();
  const { colors, cardShadow, pressedOpacity } = useTheme();

  const [classSections, setClassSections] = useState<ClassSection[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [students, setStudents] = useState<StudentStub[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [classFilter, setClassFilter] = useState<string | null>(route.params?.classSectionId ?? null);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<StudentSort>("newest");

  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [showBulkAssign, setShowBulkAssign] = useState(false);
  const [bulkAssignClassId, setBulkAssignClassId] = useState<string | null>(null);
  const [isBulkBusy, setIsBulkBusy] = useState(false);
  const [isExporting, setIsExporting] = useState(false);

  // Search runs on the server, so wait for a pause in typing instead of querying every keystroke.
  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchInput.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchInput]);

  // A newer request (new filter, refresh) makes any still-running older one stale; its answer is dropped.
  const requestId = useRef(0);
  const pageRef = useRef(1);
  const loadingMoreRef = useRef(false);

  const fetchPage = useCallback(
    async (page: number, mode: "replace" | "append") => {
      if (!accessToken) return;
      const id = ++requestId.current;
      try {
        const res = await api.listStudentsPage(accessToken, { classSectionId: classFilter ?? undefined, q: search, sort, page, pageSize: PAGE_SIZE });
        if (id !== requestId.current) return;
        const items = res.data ?? [];
        setStudents((prev) => {
          if (mode === "replace") return items;
          const have = new Set(prev.map((s) => s.id));
          return [...prev, ...items.filter((s) => !have.has(s.id))];
        });
        setTotalCount((res.meta?.totalCount as number | undefined) ?? items.length);
        pageRef.current = page;
        setError(null);
      } catch (err) {
        if (id === requestId.current) setError(err instanceof Error ? err.message : "Failed to load students");
      } finally {
        if (id === requestId.current) {
          setIsLoading(false);
          setIsRefreshing(false);
          setIsLoadingMore(false);
          loadingMoreRef.current = false;
        }
      }
    },
    [accessToken, classFilter, search, sort]
  );

  // First load, and again whenever the class, search or sort changes.
  useEffect(() => {
    setIsLoading(true);
    setSelectedIds(new Set());
    fetchPage(1, "replace");
  }, [fetchPage]);

  const loadClassInfo = useCallback(async () => {
    if (!accessToken) return;
    try {
      const [sections, perClass] = await Promise.all([api.listClassSections(accessToken), api.getStudentCounts(accessToken)]);
      setClassSections(sections);
      setCounts(perClass);
    } catch {
      // The roster itself still works without the class chips' counts.
    }
  }, [accessToken]);

  // Coming back from a profile or Add Student: the roster and counts may have changed.
  const firstFocus = useRef(true);
  useFocusEffect(
    useCallback(() => {
      loadClassInfo();
      if (firstFocus.current) firstFocus.current = false;
      else fetchPage(1, "replace");
    }, [loadClassInfo, fetchPage])
  );

  function loadMore() {
    if (isLoading || loadingMoreRef.current || students.length >= totalCount) return;
    loadingMoreRef.current = true;
    setIsLoadingMore(true);
    fetchPage(pageRef.current + 1, "append");
  }

  function refresh() {
    setIsRefreshing(true);
    loadClassInfo();
    fetchPage(1, "replace");
  }

  const sectionById = useMemo(() => new Map(classSections.map((c) => [c.id, c])), [classSections]);
  const allClassesCount = useMemo(() => Object.values(counts).reduce((sum, n) => sum + n, 0), [counts]);
  const selectedStudents = useMemo(() => students.filter((s) => selectedIds.has(s.id)), [students, selectedIds]);

  function toggleSelected(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function exitSelectionMode() {
    setSelectionMode(false);
    setSelectedIds(new Set());
  }

  const allLoadedSelected = students.length > 0 && selectedIds.size === students.length;

  async function submitBulkAssign() {
    if (!accessToken || !bulkAssignClassId || selectedIds.size === 0) return;
    setIsBulkBusy(true);
    try {
      const res = await api.bulkReassignStudents(accessToken, bulkAssignClassId, Array.from(selectedIds));
      toast.success(`${res.updated} student${res.updated === 1 ? "" : "s"} moved`);
      setShowBulkAssign(false);
      exitSelectionMode();
      refresh();
      if (res.skipped.length > 0) Alert.alert("Some students weren't moved", `${res.updated} moved, ${res.skipped.length} skipped.`);
    } catch (err) {
      toast.error(describeError(err, "Failed to assign class"));
    } finally {
      setIsBulkBusy(false);
    }
  }

  function confirmBulkRemove() {
    if (!accessToken || selectedIds.size === 0) return;
    const n = selectedIds.size;
    Alert.alert(`Remove ${formatCount(n)}?`, "They will be removed from your roster. Their past grades and submissions stay on record.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Remove",
        style: "destructive",
        onPress: async () => {
          setIsBulkBusy(true);
          try {
            const res = await api.bulkRemoveStudents(accessToken, Array.from(selectedIds));
            toast.success(`${res.removed} student${res.removed === 1 ? "" : "s"} removed`);
            exitSelectionMode();
            refresh();
            if (res.skipped.length > 0) Alert.alert("Some students weren't removed", `${res.removed} removed, ${res.skipped.length} skipped.`);
          } catch (err) {
            toast.error(describeError(err, "Failed to remove students"));
          } finally {
            setIsBulkBusy(false);
          }
        },
      },
    ]);
  }

  async function messageGuardians() {
    const numbers = distinctPhones(selectedStudents.map((s) => s.guardianContact));
    if (numbers.length === 0) {
      Alert.alert("No phone numbers", "None of the selected students has a guardian phone number.");
      return;
    }
    if (!(await openLink(smsUrl(numbers)))) setError("Couldn't open your messaging app.");
  }

  async function exportCsv(list: StudentStub[], label: string) {
    setIsExporting(true);
    setError(null);
    try {
      const header = csvRow(["Name", "Class", "Guardian", "Guardian phone", "Student email", "Last signed in"]);
      const lines = list.map((s) =>
        csvRow([
          s.fullName,
          classSectionLabel(sectionById.get(s.classSectionId) ?? s.classSection),
          s.guardianName,
          s.guardianContact,
          s.email,
          s.lastLoginAt ? new Date(s.lastLoginAt).toLocaleDateString("en-IN") : "Never",
        ])
      );
      const fileName = `students-${label}-${new Date().toISOString().slice(0, 10)}.csv`.replace(/[^\w.-]+/g, "-");
      await shareTextFile(fileName, [header, ...lines].join("\n"), "text/csv", "Share student list");
    } catch (err) {
      toast.error(describeError(err, "Failed to export the student list"));
    } finally {
      setIsExporting(false);
    }
  }

  // Header export: the whole class (or every class), not just the 30 on screen.
  async function exportWholeRoster() {
    if (!accessToken) return;
    setIsExporting(true);
    try {
      const all = await api.listStudents(accessToken, classFilter ?? undefined);
      const label = classFilter ? classSectionLabel(sectionById.get(classFilter)) || "class" : "all-classes";
      await exportCsv(all.data ?? [], label);
    } catch (err) {
      toast.error(describeError(err, "Failed to export the student list"));
      setIsExporting(false);
    }
  }

  const renderItem = useCallback(
    ({ item }: { item: StudentStub }) => (
      <StudentRow
        student={item}
        section={sectionById.get(item.classSectionId) ?? item.classSection}
        selectionMode={selectionMode}
        selected={selectedIds.has(item.id)}
        onPress={() => (selectionMode ? toggleSelected(item.id) : navigation.navigate("StudentProfile", { studentId: item.id }))}
        onLongPress={() => {
          setSelectionMode(true);
          setSelectedIds((prev) => new Set(prev).add(item.id));
        }}
        colors={colors}
        cardShadow={cardShadow}
      />
    ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sectionById, selectionMode, selectedIds, colors, cardShadow, navigation]
  );

  const filtersActive = !!search || !!classFilter;

  function renderEmpty() {
    if (isLoading) return <ActivityIndicator color={colors.accent} style={{ marginTop: 30 }} />;
    if (error && students.length === 0) return null;
    if (search) {
      return <Text style={[styles.emptyText, { color: colors.textMuted }]}>{`No students match "${search}".`}</Text>;
    }
    return (
      <View style={styles.emptyBox}>
        <Ionicons name="people-outline" size={40} color={colors.textMuted} />
        <Text style={[styles.emptyTitle, { color: colors.textPrimary }]}>{filtersActive ? "No students in this class yet" : "No students yet"}</Text>
        <Text style={[styles.emptyText, { color: colors.textMuted, marginTop: 4 }]}>Add a student one at a time, or import a whole class from a CSV file.</Text>
        <Pressable
          onPress={() => navigation.navigate("AddStudent", classFilter ? { classSectionId: classFilter } : undefined)}
          style={({ pressed }) => [styles.emptyButton, { backgroundColor: colors.accent }, pressed && { opacity: pressedOpacity }]}
          accessibilityRole="button"
        >
          <Ionicons name="add" size={18} color={colors.accentOn} />
          <Text style={{ color: colors.accentOn, fontWeight: "700" }}>Add students</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <Screen edges={["top", "bottom"]}>
      <View style={styles.topBar}>
        <Pressable
          onPress={() => navigation.goBack()}
          style={({ pressed }) => [styles.backButton, { backgroundColor: colors.surface, borderColor: colors.border }, pressed && { opacity: pressedOpacity }]}
          accessibilityRole="button"
          accessibilityLabel="Go back"
        >
          <Ionicons name="arrow-back" size={22} color={colors.textPrimary} />
        </Pressable>
        <Text style={[styles.title, { color: colors.textPrimary }]}>Students</Text>
        {selectionMode ? (
          <Pressable onPress={exitSelectionMode} style={styles.headerAction} accessibilityRole="button">
            <Text style={{ color: colors.accent, fontWeight: "700" }}>Cancel</Text>
          </Pressable>
        ) : (
          <>
            <Pressable onPress={exportWholeRoster} disabled={isExporting} hitSlop={6} style={styles.headerAction} accessibilityRole="button" accessibilityLabel="Export student list">
              {isExporting ? <ActivityIndicator size="small" color={colors.accent} /> : <Ionicons name="download-outline" size={20} color={colors.accent} />}
            </Pressable>
            <Pressable onPress={() => setSelectionMode(true)} style={styles.headerAction} accessibilityRole="button">
              <Text style={{ color: colors.accent, fontWeight: "700" }}>Select</Text>
            </Pressable>
          </>
        )}
      </View>

      <View style={styles.filterRow}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
          <FilterChip label={`All classes${allClassesCount ? ` (${allClassesCount})` : ""}`} active={classFilter === null} onPress={() => setClassFilter(null)} colors={colors} />
          {classSections.map((c) => (
            <FilterChip
              key={c.id}
              label={`${classSectionLabel(c)}${counts[c.id] !== undefined ? ` (${counts[c.id]})` : ""}`}
              active={classFilter === c.id}
              onPress={() => setClassFilter(c.id)}
              colors={colors}
            />
          ))}
        </ScrollView>
      </View>

      <View style={styles.searchRow}>
        <View style={[styles.searchBox, { borderColor: colors.border, backgroundColor: colors.surface }]}>
          <Ionicons name="search-outline" size={18} color={colors.textMuted} />
          <TextInput
            style={[styles.searchInput, { color: colors.textPrimary }]}
            placeholder="Search name, guardian or email"
            placeholderTextColor={colors.textMuted}
            value={searchInput}
            onChangeText={setSearchInput}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            maxLength={80}
          />
          {searchInput ? (
            <Pressable onPress={() => setSearchInput("")} hitSlop={8} accessibilityRole="button" accessibilityLabel="Clear search">
              <Ionicons name="close-circle" size={18} color={colors.textMuted} />
            </Pressable>
          ) : null}
        </View>
      </View>

      <View style={styles.summaryRow}>
        <Text style={[styles.summaryText, { color: colors.textMuted }]}>{isLoading ? " " : formatCount(totalCount)}</Text>
        <View style={styles.sortRow}>
          {(["newest", "name"] as StudentSort[]).map((value) => (
            <Pressable
              key={value}
              onPress={() => setSort(value)}
              style={[styles.sortChip, { backgroundColor: sort === value ? colors.accentSoft : "transparent" }]}
              accessibilityRole="button"
              accessibilityState={{ selected: sort === value }}
            >
              <Text style={{ color: sort === value ? colors.accent : colors.textMuted, fontWeight: "700", fontSize: 12 }}>{value === "newest" ? "Newest" : "A–Z"}</Text>
            </Pressable>
          ))}
        </View>
      </View>

      {error ? <Text style={[styles.error, { color: colors.danger }]}>{error}</Text> : null}

      <FlatList
        data={students}
        keyExtractor={(s) => s.id}
        renderItem={renderItem}
        contentContainerStyle={[styles.list, selectionMode && selectedIds.size > 0 && { paddingBottom: 170 }]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        onEndReached={loadMore}
        onEndReachedThreshold={0.5}
        refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={refresh} tintColor={colors.accent} colors={[colors.accent]} />}
        ListEmptyComponent={renderEmpty() ?? undefined}
        ListFooterComponent={isLoadingMore ? <ActivityIndicator color={colors.accent} style={{ marginVertical: 16 }} /> : undefined}
      />

      {!selectionMode ? (
        <Pressable
          onPress={() => navigation.navigate("AddStudent", classFilter ? { classSectionId: classFilter } : undefined)}
          style={[styles.fab, { backgroundColor: colors.accent }, cardShadow]}
          accessibilityRole="button"
          accessibilityLabel="Add student"
        >
          <Ionicons name="add" size={26} color={colors.accentOn} />
        </Pressable>
      ) : selectedIds.size > 0 ? (
        <View style={[styles.selectionBar, { backgroundColor: colors.surface }, cardShadow]}>
          <View style={styles.selectionTop}>
            <Text style={{ color: colors.textPrimary, fontWeight: "700" }}>{selectedIds.size} selected</Text>
            <Pressable
              onPress={() => setSelectedIds(allLoadedSelected ? new Set() : new Set(students.map((s) => s.id)))}
              hitSlop={8}
              accessibilityRole="button"
            >
              <Text style={{ color: colors.accent, fontWeight: "700", fontSize: 13 }}>{allLoadedSelected ? "Clear" : `Select all ${students.length}`}</Text>
            </Pressable>
          </View>
          <View style={styles.selectionActions}>
            <BarAction
              icon="swap-horizontal-outline"
              label="Move"
              onPress={() => {
                setBulkAssignClassId(classSections[0]?.id ?? null);
                setShowBulkAssign(true);
              }}
              colors={colors}
            />
            <BarAction icon="chatbubble-outline" label="Message" onPress={messageGuardians} colors={colors} />
            <BarAction icon="download-outline" label="Export" onPress={() => exportCsv(selectedStudents, "selected")} disabled={isExporting} colors={colors} />
            <BarAction icon="trash-outline" label="Remove" onPress={confirmBulkRemove} disabled={isBulkBusy} danger colors={colors} />
          </View>
        </View>
      ) : null}

      <SheetModal visible={showBulkAssign} onClose={() => setShowBulkAssign(false)} closeLabel="Close bulk assign" maxHeightRatio={0.75}>
        <View style={styles.sheetHeader}>
          <Text style={[styles.sheetTitle, { color: colors.textPrimary }]}>Move {formatCount(selectedIds.size)} to</Text>
          <Pressable onPress={() => setShowBulkAssign(false)} hitSlop={8}>
            <Ionicons name="close" size={22} color={colors.textMuted} />
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={{ gap: 8 }}>
          {classSections.map((c) => (
            <Pressable
              key={c.id}
              onPress={() => setBulkAssignClassId(c.id)}
              style={[styles.classOption, { backgroundColor: bulkAssignClassId === c.id ? colors.accentSoft : "transparent", borderColor: colors.border }]}
            >
              <Text style={{ color: colors.textPrimary, fontWeight: "700" }}>{classSectionLabel(c)}</Text>
              {bulkAssignClassId === c.id ? <Ionicons name="checkmark" size={18} color={colors.accent} /> : null}
            </Pressable>
          ))}
        </ScrollView>
        <Pressable
          onPress={submitBulkAssign}
          disabled={isBulkBusy || !bulkAssignClassId}
          style={[styles.saveButton, { backgroundColor: colors.accent }, (isBulkBusy || !bulkAssignClassId) && { opacity: 0.6 }]}
          accessibilityRole="button"
        >
          {isBulkBusy ? <ActivityIndicator color={colors.accentOn} /> : <Text style={[styles.saveButtonText, { color: colors.accentOn }]}>Move</Text>}
        </Pressable>
      </SheetModal>
    </Screen>
  );
}

type Colors = ReturnType<typeof useTheme>["colors"];

function FilterChip({ label, active, onPress, colors }: { label: string; active: boolean; onPress: () => void; colors: Colors }) {
  return (
    <Pressable onPress={onPress} style={[styles.filterChip, { backgroundColor: active ? colors.accent : colors.surfaceAccent }]} accessibilityRole="button" accessibilityState={{ selected: active }}>
      <Text style={{ color: active ? colors.accentOn : colors.textPrimary, fontWeight: "700", fontSize: 12 }}>{label}</Text>
    </Pressable>
  );
}

function BarAction({ icon, label, onPress, colors, disabled, danger }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; colors: Colors; disabled?: boolean; danger?: boolean }) {
  const tint = danger ? colors.danger : colors.accent;
  return (
    <Pressable onPress={onPress} disabled={disabled} style={({ pressed }) => [styles.barAction, { backgroundColor: tint + "14" }, (disabled || pressed) && { opacity: 0.6 }]} accessibilityRole="button" accessibilityLabel={label}>
      <Ionicons name={icon} size={18} color={tint} />
      <Text style={{ color: tint, fontWeight: "700", fontSize: 11 }}>{label}</Text>
    </Pressable>
  );
}

interface RowProps {
  student: StudentStub;
  section: { className: string; sectionName: string } | undefined;
  selectionMode: boolean;
  selected: boolean;
  onPress: () => void;
  onLongPress: () => void;
  colors: Colors;
  cardShadow: object;
}

const StudentRow = memo(function StudentRow({ student, section, selectionMode, selected, onPress, onLongPress, colors, cardShadow }: RowProps) {
  const badge = !student.email ? { text: "No email", color: colors.danger } : !student.lastLoginAt ? { text: "Not signed in yet", color: colors.warning } : null;
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      style={[styles.row, { backgroundColor: colors.surface }, cardShadow]}
      accessibilityRole="button"
      accessibilityLabel={student.fullName}
      accessibilityState={{ selected }}
    >
      {selectionMode ? <Ionicons name={selected ? "checkbox" : "square-outline"} size={22} color={selected ? colors.accent : colors.textMuted} /> : null}
      <StudentAvatar studentId={student.id} picture={student} size={40} />
      <View style={{ flex: 1 }}>
        <Text style={[styles.rowName, { color: colors.textPrimary }]} numberOfLines={1}>
          {student.fullName}
        </Text>
        <Text style={[styles.rowMeta, { color: colors.textMuted }]} numberOfLines={1}>
          {classSectionLabel(section)} · {student.guardianName}
        </Text>
        {badge ? <Text style={[styles.rowBadge, { color: badge.color }]}>{badge.text}</Text> : null}
      </View>
      {!selectionMode ? <Ionicons name="chevron-forward" size={18} color={colors.textMuted} /> : null}
    </Pressable>
  );
});

const styles = StyleSheet.create({
  topBar: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingHorizontal: spacing.lg, paddingTop: spacing.md },
  backButton: { width: 40, height: 40, borderRadius: 20, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  title: { fontSize: 20, fontWeight: "800", flex: 1 },
  headerAction: { paddingHorizontal: 4, paddingVertical: 8, minWidth: 28, alignItems: "center" },
  filterRow: { marginTop: 14, paddingLeft: spacing.lg },
  filterChip: { borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8, marginRight: 8 },
  searchRow: { paddingHorizontal: spacing.lg, marginTop: 10 },
  searchBox: { flexDirection: "row", alignItems: "center", gap: 8, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12 },
  searchInput: { flex: 1, paddingVertical: 10, fontSize: 14 },
  summaryRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: spacing.lg, marginTop: 10 },
  summaryText: { fontSize: 12, fontWeight: "600" },
  sortRow: { flexDirection: "row", gap: 4 },
  sortChip: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 },
  error: { marginHorizontal: spacing.lg, marginTop: 10, fontSize: 13 },
  list: { paddingHorizontal: spacing.lg, paddingTop: 8, paddingBottom: 100, gap: 8, flexGrow: 1 },
  emptyBox: { alignItems: "center", marginTop: 50, paddingHorizontal: 20, gap: 4 },
  emptyTitle: { fontSize: 16, fontWeight: "800", marginTop: 8 },
  emptyText: { textAlign: "center", fontSize: 13, lineHeight: 19, marginTop: 30 },
  emptyButton: { flexDirection: "row", alignItems: "center", gap: 6, borderRadius: 12, paddingHorizontal: 18, height: 44, marginTop: 16 },
  row: { ...softCardShadow, flexDirection: "row", alignItems: "center", gap: 12, borderRadius: 14, padding: 14 },
  rowName: { fontSize: 14, fontWeight: "700" },
  rowMeta: { marginTop: 2, fontSize: 12 },
  rowBadge: { marginTop: 3, fontSize: 11, fontWeight: "700" },
  fab: { position: "absolute", right: 20, bottom: 24, width: 52, height: 52, borderRadius: 26, alignItems: "center", justifyContent: "center" },
  selectionBar: { ...softCardShadow, position: "absolute", left: 16, right: 16, bottom: 16, borderRadius: 16, padding: 14, gap: 10 },
  selectionTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  selectionActions: { flexDirection: "row", gap: 8 },
  barAction: { flex: 1, alignItems: "center", justifyContent: "center", gap: 3, borderRadius: 12, minHeight: 52 },
  sheetHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 16 },
  sheetTitle: { fontSize: 17, fontWeight: "800", flex: 1 },
  classOption: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12 },
  saveButton: { marginTop: 20, borderRadius: 14, height: 50, alignItems: "center", justifyContent: "center" },
  saveButtonText: { fontSize: 15, fontWeight: "700" },
});
