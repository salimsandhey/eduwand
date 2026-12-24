import { useCallback, useEffect, useRef, useState } from "react";
import {
  View,
  Text,
  Pressable,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  Animated,
  Image,
  ImageSourcePropType,
  NativeScrollEvent,
  NativeSyntheticEvent,
  useWindowDimensions,
  LayoutAnimation, type ViewInstance, type ScrollViewInstance } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { LinearGradient } from "expo-linear-gradient";
import { useAuth } from "../../context/AuthContext";
import { useSplashDone } from "../../context/SplashContext";
import { useTheme } from "../../theme/ThemeContext";
import { ThemeColors, softCardShadow } from "../../theme/tokens";
import { Screen } from "../../components/Screen";
import {
  api,
  TeacherDashboardSummary,
  TeacherNudge,
  TeacherDashboardActivityItem,
  EnrolmentTrend,
} from "../../api/client";
import { usePipelineStages } from "../../hooks/usePipelineStages";
import { decorativeAssets } from "../../theme/decorativeAssets";
import { resolveUserImageSource, userImageFillsFrame } from "../../theme/avatars";
import { capitalizeFirst } from "../../utils/text";
import { useTabBarScrollHandler } from "../../navigation/TabBarScrollContext";
import { TeacherTourModal } from "../../components/onboarding/TeacherTourModal";
import { CompleteProfileModal } from "../../components/onboarding/CompleteProfileModal";
import { ProfileProgressRing } from "../../components/ProfileProgressRing";
import { getProfileCompletion } from "../../utils/profileCompletion";
import { useWelcomeMascot } from "../../context/WelcomeMascotContext";
import { TeacherOnboardingTasksResult } from "../../api/client";
import { TypewriterText } from "../../components/TypewriterText";
import { TeacherCalendar } from "../../components/TeacherCalendar";
import { TeacherNotificationsSheet, NUDGE_TYPE_COLORS, renderNudgeText } from "../../components/TeacherNotificationsSheet";
import { useTabBarClearance } from "../../navigation/useTabBarClearance";
import { MadeWithLoveFooter } from "../../components/MadeWithLoveFooter";
import { SegmentedControl } from "../../components/SegmentedControl";
import { AppreciationCard } from "../../components/leads/AppreciationCard";
import { LeadRow } from "../../components/leads/LeadRow";
import { LogCallSheet } from "../../components/leads/LogCallSheet";
import { VisitResultSheet } from "../../components/leads/VisitResultSheet";
import { useTodayWork } from "../../hooks/useTodayWork";
import type { TodayLead } from "../../api/client";

const ENROLMENT_ROLES = ["front_desk", "counsellor", "admin", "leadership"];

const ENROLMENT_SUMMARY = {
  late: { kicker: "OVERDUE", title: "Late calls", icon: "alert-circle-outline" as const, accent: "#E5484D", graphic: decorativeAssets.teacherAssignment },
  today: { kicker: "TO CALL", title: "Calls today", icon: "call-outline" as const, accent: "#6E56CF", graphic: decorativeAssets.teacherLessonCat },
  visits: { kicker: "COMING IN", title: "Visits today", icon: "walk-outline" as const, accent: "#D9890B", graphic: decorativeAssets.classBooks },
  joined: { kicker: "LAST 30 DAYS", title: "Joined", icon: "school-outline" as const, accent: "#2FA678", graphic: decorativeAssets.checkCircle },
};

type WorkSection = "late" | "today" | "visits";
const WORK_SECTION_TITLE: Record<WorkSection, string> = { visits: "Visits today", late: "Late calls", today: "Call today" };
const WORK_SECTION_TONE: Record<WorkSection, string> = { visits: "#E5A72D", late: "#F2675B", today: "#7359D9" };

// TESTING ONLY - while the "Complete your profile" popup is still being
// polished: show it on every app launch, ignoring a saved Skip (Skip still
// hides it for the rest of that session). __DEV__ keeps it out of release
// builds; set to false once the popup work is signed off.
const PROFILE_PROMPT_SHOW_EVERY_LAUNCH = __DEV__ && true;

// "Help & support" quick-action cat: hidden (tucked behind the card, moved
// down from its peek spot) until the counsellor has scrolled this far through
// the page, then it animates up into its normal peeking position.
const CAT_REVEAL_SCROLL_PROGRESS = 0.12;
const CAT_HIDDEN_OFFSET = 100;

const TEACHER_SUMMARY_CARD_CONFIG = [
  {
    key: "lessons",
    kicker: "LEARNING MATERIAL",
    title: "Lessons",
    icon: "book-outline" as const,
    graphic: decorativeAssets.teacherLessonCat,
    lightAccent: "#2563EB",
    darkAccent: "#60A5FA",
    lightBorder: "rgba(37, 99, 235, 0.28)",
    darkBorder: "rgba(96, 165, 250, 0.38)",
    lightTint: "rgba(37, 99, 235, 0.08)",
    darkTint: "rgba(96, 165, 250, 0.16)",
  },
  {
    key: "assignments",
    kicker: "ASSESSMENT",
    title: "Assignments",
    icon: "clipboard-outline" as const,
    graphic: decorativeAssets.teacherAssignment,
    lightAccent: "#EA580C",
    darkAccent: "#FB923C",
    lightBorder: "rgba(234, 88, 12, 0.28)",
    darkBorder: "rgba(251, 146, 60, 0.38)",
    lightTint: "rgba(234, 88, 12, 0.08)",
    darkTint: "rgba(251, 146, 60, 0.16)",
  },
] as const;

function getActivityTypeConfig(type: TeacherDashboardActivityItem["type"], colors: ThemeColors) {
  const map: Record<TeacherDashboardActivityItem["type"], { icon: keyof typeof Ionicons.glyphMap; color: string; bg: string }> = {
    generation: { icon: "document-text-outline", color: colors.accent, bg: colors.accentSoft },
    observation: { icon: "chatbox-ellipses-outline", color: colors.accent, bg: colors.accentSoft },
    assignment_published: { icon: "clipboard-outline", color: colors.warning, bg: colors.accentSoft },
  };
  return map[type] ?? { icon: "document-text-outline", color: colors.accent, bg: colors.accentSoft };
}

function greeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

function formatRelativeTime(dateString: string): string {
  const now = new Date();
  const past = new Date(dateString);
  const diffMs = now.getTime() - past.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  if (diffMins < 1) return "Just now";
  if (diffMins < 60) return `${diffMins} min${diffMins === 1 ? "" : "s"} ago`;
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `${diffHours} hour${diffHours === 1 ? "" : "s"} ago`;
  return past.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

function teacherFirstName(fullName?: string) {
  if (!fullName) return "Teacher";
  return capitalizeFirst(fullName.trim().split(/\s+/)[0] ?? "Teacher");
}

export function HomeScreen() {
  const { user, accessToken, markOnboardingTourSeen, dismissProfilePrompt } = useAuth();
  const splashDone = useSplashDone();
  // undefined outside the enrolment tab navigator's TabBarScrollProvider - the
  // teacher branch below intentionally doesn't wire this into its own scroll
  // view, so its tab bar keeps its fixed size for now.
  const handleTabBarScroll = useTabBarScrollHandler();
  const { colors, mode, cardShadow, pressedOpacity } = useTheme();
  const tabBarClearance = useTabBarClearance();
  const { stages } = usePipelineStages();
  const navigation = useNavigation<any>();
  const { width: windowWidth } = useWindowDimensions();

  const isEnrolmentRole = user ? ENROLMENT_ROLES.includes(user.role) : false;
  const isTeacher = user?.role === "teacher";
  const teacherProfileImage = user
    ? resolveUserImageSource({
        id: user.id,
        fullName: user.fullName,
        role: user.role,
        avatarKey: user.avatarKey,
        hasPhoto: !!user.photoMimeType,
        photoUrl: accessToken ? api.myPhotoUrl(accessToken) : null,
      })
    : null;
  const profileImageFillsFrame = user ? userImageFillsFrame(user) : false;

  // Admissions home: today's calls / visits / progress.
  const todayWork = useTodayWork(isEnrolmentRole);
  const todayRemaining = todayWork.counts.late + todayWork.counts.today + todayWork.counts.visits;
  const [workFilter, setWorkFilter] = useState<WorkSection | null>(null);
  const toggleWorkFilter = (key: WorkSection) => setWorkFilter((current) => (current === key ? null : key));
  const [callLead, setCallLead] = useState<TodayLead | null>(null);
  const [visitLead, setVisitLead] = useState<TodayLead | null>(null);

  const [teacherSummary, setTeacherSummary] = useState<TeacherDashboardSummary | null>(null);
  const [nudges, setNudges] = useState<TeacherNudge[] | null>(null);
  // Bumped to ask the calendar to open today's agenda sheet (tapping the
  // "TODAY" nudge) - the calendar and ticker are siblings, so a counter prop
  // is the lightest link between them.
  const [openAgendaSignal, setOpenAgendaSignal] = useState(0);
  const [isCalendarDragging, setIsCalendarDragging] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  // Getting-started already has its own dot on the avatar, so the bell badge
  // counts only the things that need action.
  const alertCount = (nudges ?? []).filter((n) => n.type !== "onboarding").length;
  const [isLoadingTeacherSummary, setIsLoadingTeacherSummary] = useState(false);

  const [onboardingTasks, setOnboardingTasks] = useState<TeacherOnboardingTasksResult | null>(null);
  // Getting-started lives in the More menu now (not a banner on home); this
  // just puts a small dot on the profile avatar while steps are outstanding.
  const setupIncomplete = !!onboardingTasks && onboardingTasks.completedCount < onboardingTasks.totalCount;
  // dockCoordinates = the AI button where the welcome cat docks - the profile
  // popup's entrance orb launches from there, as if the cat delivers it.
  const { isWelcomeSequenceComplete, dockCoordinates } = useWelcomeMascot();
  // Shows once per teacher, on first login only - hasSeenOnboardingTour is
  // persisted server-side (set by markOnboardingTourSeen below) and never
  // resets itself. splashDone keeps it from popping up over the splash
  // animation, which runs in its own native layer always on top.
  // isWelcomeSequenceComplete keeps it from popping up UNDER/over the
  // full-screen mascot welcome too - for a brand-new account both start
  // out "not seen" at once, and without this the tour's slides and the
  // cat's full-screen intro would render on screen simultaneously.
  const showTour = isTeacher && !!user && splashDone && isWelcomeSequenceComplete && !user.hasSeenOnboardingTour;

  // "Complete your profile" prompt. Waits its turn behind everything else
  // that greets the user on open (splash, the whole cat welcome - intro,
  // flight and the post-dock spotlight - and the teacher's first-login tour)
  // so two overlays never stack. Skip is
  // permanent (saved server-side); "Complete profile" and Android back only
  // hide it for this session, so an abandoned profile gets one more nudge on
  // a later launch. A complete profile never qualifies, so no flag is needed.
  const [profilePromptHiddenThisSession, setProfilePromptHiddenThisSession] = useState(false);
  const [showProfilePrompt, setShowProfilePrompt] = useState(false);
  // Separate from the popup: the progress ring around the header avatar stays
  // until the profile is actually complete, Skip or not.
  const profileCompletion = user ? getProfileCompletion(user) : null;
  const showProfileProgress = (isTeacher || isEnrolmentRole) && !!profileCompletion && profileCompletion.percent < 100;
  // The header avatar is where Skip "lands" the popup (the card shrinks into
  // it), so the user sees where the reminder lives from then on.
  const profileAvatarRef = useRef<ViewInstance>(null);
  const screenOriginRef = useRef<ViewInstance>(null);
  const profilePromptEligible =
    !!user &&
    showProfileProgress &&
    (PROFILE_PROMPT_SHOW_EVERY_LAUNCH || !user.hasDismissedProfilePrompt) &&
    !profilePromptHiddenThisSession;
  // The ring stays hidden while the popup is still due this session and draws
  // itself in once it's resolved - on Skip, the instant the popup's orb lands
  // on the avatar. When no popup is coming, it simply draws in on open.
  const profileRingRevealed = !profilePromptEligible;
  // Bumped when the popup's orb lands on the avatar - the avatar "catches" it.
  const [avatarCatchSignal, setAvatarCatchSignal] = useState(0);
  // Both the tour and the profile prompt are native Modals. If the prompt opens
  // while the tour is still animating out, iOS has two modals mid-transition
  // and the home screen stops responding - so the prompt waits until the tour
  // has fully gone, plus a beat for the native dismissal to finish.
  const [tourClosing, setTourClosing] = useState(false);
  useEffect(() => {
    if (showTour) setTourClosing(true);
  }, [showTour]);
  const handleTourExited = useCallback(() => {
    setTimeout(() => setTourClosing(false), 350);
  }, []);
  const profilePromptReady = profilePromptEligible && splashDone && isWelcomeSequenceComplete && !showTour && !tourClosing;

  useEffect(() => {
    if (!profilePromptReady) {
      setShowProfilePrompt(false);
      return;
    }
    // Straight in, as the cat's spotlight starts leaving - the popup's backdrop
    // fades up while the spotlight's dim fades out, so they cross-fade.
    setShowProfilePrompt(true);
  }, [profilePromptReady]);
  useEffect(() => {
    if (!isTeacher || !accessToken) return;
    api.getOnboardingTasks(accessToken).then(setOnboardingTasks).catch(() => {});
  }, [isTeacher, accessToken]);

  const [enrolmentTrend, setEnrolmentTrend] = useState<EnrolmentTrend | null>(null);
  const [isLoadingAnalytics, setIsLoadingAnalytics] = useState(false);
  const notificationBellAnimation = useRef(new Animated.Value(0)).current;
  const notificationBadgeScale = useRef(new Animated.Value(1)).current;
  const heroBulbPulse = useRef(new Animated.Value(0)).current;
  const submissionMotion = useRef(new Animated.Value(0)).current;
  const catRevealAnim = useRef(new Animated.Value(0)).current;
  const catRevealedRef = useRef(false);
  const [catRevealed, setCatRevealed] = useState(false);

  const handleEnrolmentScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      handleTabBarScroll?.(event);

      const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
      const scrollableHeight = contentSize.height - layoutMeasurement.height;
      if (scrollableHeight <= 0) return;

      const scrollProgress = contentOffset.y / scrollableHeight;
      const shouldReveal = scrollProgress >= CAT_REVEAL_SCROLL_PROGRESS;
      if (shouldReveal === catRevealedRef.current) return;

      catRevealedRef.current = shouldReveal;
      setCatRevealed(shouldReveal);
      Animated.spring(catRevealAnim, {
        toValue: shouldReveal ? 1 : 0,
        useNativeDriver: true,
        friction: 8,
        tension: 60,
      }).start();
    },
    [handleTabBarScroll, catRevealAnim]
  );
  const heroCarouselRef = useRef<ScrollViewInstance>(null);
  const heroAutoAdvanceResumeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const notificationCount = teacherSummary?.ungradedSubmissionCount ?? 0;
  const heroWidth = Math.max(windowWidth - 32, 0);
  const [activeHeroPage, setActiveHeroPage] = useState(0);
  const [heroAutoAdvancePaused, setHeroAutoAdvancePaused] = useState(false);
  const notificationBellRotation = notificationBellAnimation.interpolate({
    inputRange: [0, 0.25, 0.5, 0.75, 1],
    outputRange: ["0deg", "-12deg", "10deg", "-6deg", "0deg"],
  });
  const heroBulbScale = heroBulbPulse.interpolate({ inputRange: [0, 1], outputRange: [0.94, 1.12] });
  const heroBulbGlowScale = heroBulbPulse.interpolate({ inputRange: [0, 1], outputRange: [0.75, 1.55] });
  const heroBulbGlowOpacity = heroBulbPulse.interpolate({ inputRange: [0, 1], outputRange: [0.08, 0.52] });
  const heroBulbRayOpacity = heroBulbPulse.interpolate({ inputRange: [0, 1], outputRange: [0.28, 1] });
  const submissionGraphicLift = submissionMotion.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0, -3, 0] });

  const teacherDisplayName = teacherFirstName(user?.fullName);
  const [typedTeacherName, setTypedTeacherName] = useState("");

  useEffect(() => {
    if (!isTeacher && !isEnrolmentRole) return;
    setTypedTeacherName("");
    let index = 0;
    const interval = setInterval(() => {
      index += 1;
      setTypedTeacherName(teacherDisplayName.slice(0, index));
      if (index >= teacherDisplayName.length) {
        clearInterval(interval);
      }
    }, 70);
    return () => clearInterval(interval);
  }, [teacherDisplayName, isTeacher, isEnrolmentRole]);

  // Bell badge on the admissions home = calls that are already late.
  const followUpCount = todayWork.counts.late;

  useEffect(() => {
    if (!isTeacher) return;
    heroBulbPulse.setValue(0);
    const animation = Animated.loop(
      Animated.sequence([
        Animated.timing(heroBulbPulse, { toValue: 1, duration: 850, useNativeDriver: true }),
        Animated.timing(heroBulbPulse, { toValue: 0, duration: 850, useNativeDriver: true }),
      ])
    );
    animation.start();
    return () => animation.stop();
  }, [heroBulbPulse, isTeacher]);

  useEffect(() => {
    if (!isTeacher || activeHeroPage !== 0) {
      submissionMotion.stopAnimation();
      submissionMotion.setValue(0);
      return;
    }

    submissionMotion.setValue(0);
    const animation = Animated.loop(
      Animated.sequence([
        Animated.timing(submissionMotion, { toValue: 1, duration: 1500, useNativeDriver: true }),
        Animated.timing(submissionMotion, { toValue: 0, duration: 1500, useNativeDriver: true }),
      ])
    );
    animation.start();
    return () => animation.stop();
  }, [activeHeroPage, isTeacher, submissionMotion]);

  useEffect(() => {
    if (!isTeacher || heroAutoAdvancePaused || heroWidth === 0) return;
    const timer = setInterval(() => {
      setActiveHeroPage((currentPage) => {
        const nextPage = currentPage === 0 ? 1 : 0;
        heroCarouselRef.current?.scrollTo({ x: nextPage * heroWidth, animated: true });
        return nextPage;
      });
    }, 7000);
    return () => clearInterval(timer);
  }, [heroAutoAdvancePaused, heroWidth, isTeacher]);

  useEffect(() => {
    return () => {
      if (heroAutoAdvanceResumeTimer.current) clearTimeout(heroAutoAdvanceResumeTimer.current);
    };
  }, []);

  const loadTeacherSummary = useCallback(async () => {
    if (!accessToken || !isTeacher) return;
    setIsLoadingTeacherSummary(true);
    try {
      const summary = await api.getTeacherDashboardSummary(accessToken);
      setTeacherSummary(summary);
    } catch {
      setTeacherSummary(null);
    } finally {
      setIsLoadingTeacherSummary(false);
    }
  }, [accessToken, isTeacher]);

  const loadNudges = useCallback(async () => {
    if (!accessToken || !isTeacher) return;
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    try {
      setNudges(
        await api.getTeacherNudges(
          accessToken,
          `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
          `${pad(now.getHours())}:${pad(now.getMinutes())}`
        )
      );
    } catch {
      setNudges(null);
    }
  }, [accessToken, isTeacher]);

  function handleNudgePress(nudge: TeacherNudge) {
    const { action } = nudge;
    if (action.kind === "assignment") navigation.navigate("AssignmentDetail", { assignmentId: action.assignmentId });
    else if (action.kind === "topic") navigation.navigate("TopicDetail", { topicId: action.topicId });
    else if (action.kind === "getting_started") navigation.navigate("GettingStarted");
    else setOpenAgendaSignal((n) => n + 1);
  }

  const loadEnrolmentAnalytics = useCallback(async () => {
    if (!accessToken || !isEnrolmentRole) return;
    setIsLoadingAnalytics(true);
    try {
      const trend = await api.getEnrolmentTrend(accessToken, 6);
      setEnrolmentTrend(trend);
    } catch {
      setEnrolmentTrend(null);
    } finally {
      setIsLoadingAnalytics(false);
    }
  }, [accessToken, isEnrolmentRole]);

  useFocusEffect(
    useCallback(() => {
      todayWork.load();
      loadTeacherSummary();
      loadNudges();
      loadEnrolmentAnalytics();
    }, [todayWork.load, loadTeacherSummary, loadNudges, loadEnrolmentAnalytics])
  );

  if (!user) return null;

  return (
    <>
    <Screen>
      {isEnrolmentRole ? (
        <View style={styles.teacherWrap}>
          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={[styles.teacherHomeScroll, { paddingBottom: tabBarClearance }]}
            showsVerticalScrollIndicator={false}
            onScroll={handleEnrolmentScroll}
            scrollEventThrottle={16}
            scrollEnabled={!isCalendarDragging}
          >
            {/* Same header as the teacher home: greeting + name on one line, icon pill, calendar. */}
            <View style={styles.teacherFixedHeader}>
              <View style={styles.teacherTopRow}>
                <View style={styles.teacherGreetingBlock}>
                  <Text style={[styles.teacherGreeting, { color: colors.textMuted }]}>
                    {greeting()}, <Text style={[styles.teacherGreetingName, { color: colors.accent }]}>{typedTeacherName}</Text>
                  </Text>
                </View>
                <View style={[styles.teacherTopActions, { backgroundColor: colors.surface }, softCardShadow]}>
                  <Pressable
                    onPress={() => navigation.navigate("Notifications")}
                    style={({ pressed }) => [styles.teacherIconButton, { backgroundColor: colors.surface }, pressed && { opacity: pressedOpacity }]}
                    accessibilityRole="button"
                    accessibilityLabel={followUpCount > 0 ? `Open notifications, ${followUpCount} late calls` : "Open notifications"}
                  >
                    <Ionicons name="notifications" size={18} color={colors.accent} />
                    {followUpCount > 0 ? (
                      <View style={[styles.teacherNotificationDot, { backgroundColor: colors.danger, borderColor: colors.surface }]}>
                        <Text style={styles.teacherNotificationCount}>{followUpCount > 9 ? "9+" : followUpCount}</Text>
                      </View>
                    ) : null}
                  </Pressable>
                  <Pressable
                    onPress={() => navigation.navigate("NewEnquiryForm")}
                    style={({ pressed }) => [styles.teacherIconButton, { backgroundColor: colors.surface }, pressed && { opacity: pressedOpacity }]}
                    accessibilityRole="button"
                    accessibilityLabel="New enquiry"
                  >
                    <Ionicons name="person-add" size={18} color={colors.accent} />
                  </Pressable>
                  <Pressable
                    ref={profileAvatarRef}
                    collapsable={false}
                    style={({ pressed }) => [
                      styles.teacherAvatarRing,
                      { backgroundColor: colors.surface, borderColor: colors.border },
                      showProfileProgress && styles.teacherAvatarRingProgress,
                      pressed && { opacity: pressedOpacity },
                    ]}
                    onPress={() => navigation.navigate("More")}
                    accessibilityRole="button"
                    accessibilityLabel={showProfileProgress && profileCompletion ? `Open more menu, profile ${profileCompletion.percent}% complete` : "Open more menu"}
                  >
                    {(() => {
                      const avatar = (
                        <View style={[styles.teacherAvatarFrame, showProfileProgress && styles.teacherAvatarFrameInRing, { backgroundColor: colors.accentSoft }]}>
                          {teacherProfileImage ? (
                            <Image source={teacherProfileImage} style={profileImageFillsFrame ? styles.teacherAvatarPhoto : styles.teacherAvatar} resizeMode={profileImageFillsFrame ? "cover" : "contain"} />
                          ) : null}
                        </View>
                      );
                      return showProfileProgress && profileCompletion ? (
                        <ProfileProgressRing percent={profileCompletion.percent} size={40} color={colors.accent} trackColor={colors.border} revealed={profileRingRevealed} catchSignal={avatarCatchSignal}>
                          {avatar}
                        </ProfileProgressRing>
                      ) : (
                        avatar
                      );
                    })()}
                  </Pressable>
                </View>
              </View>
              <TeacherCalendar onDragStateChange={setIsCalendarDragging} />
            </View>

            <AppreciationCard progress={todayWork.progress} remaining={todayRemaining} />

            <View style={styles.teacherSectionHeader}>
              <View>
                <Text style={[styles.teacherSectionTitle, { color: colors.textPrimary }]}>Your day</Text>
                <Text style={[styles.teacherSectionHint, { color: colors.textMuted }]}>Tap a card to see just that list.</Text>
              </View>
              <Pressable onPress={() => navigation.navigate("Enquiries")}>
                <Text style={[styles.teacherSeeAll, { color: colors.accent }]}>See all</Text>
              </Pressable>
            </View>

            <View style={styles.enrolmentSummaryGrid}>
              <View style={styles.teacherSummaryRow}>
                <EnrolmentSummaryCard
                  {...ENROLMENT_SUMMARY.late}
                  value={todayWork.counts.late}
                  meta={todayWork.counts.late > 0 ? "Call these first" : "Nothing overdue"}
                  selected={workFilter === "late"}
                  onPress={() => toggleWorkFilter("late")}
                />
                <EnrolmentSummaryCard
                  {...ENROLMENT_SUMMARY.today}
                  value={todayWork.counts.today}
                  meta={`${todayWork.progress?.callsToday ?? 0} logged today`}
                  selected={workFilter === "today"}
                  onPress={() => toggleWorkFilter("today")}
                />
              </View>
              <View style={styles.teacherSummaryRow}>
                <EnrolmentSummaryCard
                  {...ENROLMENT_SUMMARY.visits}
                  value={todayWork.counts.visits}
                  meta={`${todayWork.progress?.visitsDoneToday ?? 0} already came`}
                  selected={workFilter === "visits"}
                  onPress={() => toggleWorkFilter("visits")}
                />
                <EnrolmentSummaryCard
                  {...ENROLMENT_SUMMARY.joined}
                  value={todayWork.progress?.joinedLast30Days ?? 0}
                  meta={`${todayWork.progress?.newToday ?? 0} new enquiries today`}
                  onPress={() => navigation.navigate("Enquiries")}
                />
              </View>
            </View>

            <View style={styles.teacherSectionHeader}>
              <View>
                <Text style={[styles.teacherSectionTitle, { color: colors.textPrimary }]}>Today&apos;s work</Text>
                <Text style={[styles.teacherSectionHint, { color: colors.textMuted }]}>Calls and visits due today.</Text>
              </View>
              {workFilter ? (
                <Pressable onPress={() => setWorkFilter(null)} accessibilityRole="button">
                  <Text style={[styles.teacherSeeAll, { color: colors.accent }]}>Show all</Text>
                </Pressable>
              ) : null}
            </View>

            {todayWork.canSeeAll ? (
              <SegmentedControl
                options={[
                  { key: "mine", label: "My leads" },
                  { key: "all", label: "Everyone" },
                ]}
                activeKey={todayWork.scope}
                onChange={(key) => todayWork.setScope(key as "mine" | "all")}
              />
            ) : null}

            {todayWork.isLoading && !todayWork.list ? (
              <ActivityIndicator color={colors.accent} style={{ marginVertical: 16 }} />
            ) : todayWork.error ? (
              <View style={[styles.workEmpty, { backgroundColor: colors.surface }, softCardShadow]}>
                <Text style={[styles.workEmptyText, { color: colors.danger }]}>{todayWork.error}</Text>
                <Pressable onPress={todayWork.load} style={({ pressed }) => [styles.workEmptyButton, { borderColor: colors.accent }, pressed && { opacity: pressedOpacity }]}>
                  <Text style={[styles.viewAllText, { color: colors.accent }]}>Try again</Text>
                </Pressable>
              </View>
            ) : todayRemaining === 0 ? (
              <View style={[styles.workEmpty, { backgroundColor: colors.surface }, softCardShadow]}>
                <Image source={decorativeAssets.badgeRibbon} style={styles.workEmptyGraphic} resizeMode="contain" />
                <Text style={[styles.workEmptyTitle, { color: colors.textPrimary }]}>Nothing due right now</Text>
                <Text style={[styles.workEmptyText, { color: colors.textMuted }]}>
                  Calls and visits you plan will show up here on their day.
                </Text>
                <Pressable
                  onPress={() => navigation.navigate("NewEnquiryForm")}
                  style={({ pressed }) => [styles.workEmptyButton, { borderColor: colors.accent }, pressed && { opacity: pressedOpacity }]}
                >
                  <Text style={[styles.viewAllText, { color: colors.accent }]}>Add an enquiry</Text>
                </Pressable>
              </View>
            ) : todayWork.list ? (
              (["visits", "late", "today"] as const).map((key) => {
                const leads = todayWork.list![key];
                if (leads.length === 0 || (workFilter && workFilter !== key)) return null;
                return (
                  <View key={key}>
                    <View style={styles.workSectionHead}>
                      <View style={[styles.workSectionDot, { backgroundColor: WORK_SECTION_TONE[key] }]} />
                      <Text style={[styles.workSectionTitle, { color: key === "late" ? colors.danger : colors.textSecondary }]}>
                        {WORK_SECTION_TITLE[key]}
                      </Text>
                      <Text style={[styles.workSectionCount, { color: colors.textMuted }]}>{leads.length}</Text>
                    </View>
                    {leads.map((lead) => (
                      <LeadRow
                        key={lead.id}
                        lead={lead}
                        stageLabel={stages.find((st) => st.key === lead.status)?.label}
                        showOwner={todayWork.scope === "all"}
                        onPress={() => navigation.navigate("EnquiryDetail", { enquiryId: lead.id })}
                        action={
                          key === "visits"
                            ? { label: "Came?", onPress: () => setVisitLead(lead) }
                            : { label: "Log call", onPress: () => setCallLead(lead) }
                        }
                      />
                    ))}
                  </View>
                );
              })
            ) : null}


            <View style={styles.teacherSectionHeader}>
              <View>
                <Text style={[styles.teacherSectionTitle, { color: colors.textPrimary }]}>Quick actions</Text>
                <Text style={[styles.teacherSectionHint, { color: colors.textMuted }]}>Jump straight to what you need.</Text>
              </View>
            </View>

            <View style={styles.actionGrid}>
              <ActionCard
                icon="add"
                label="New enquiry"
                hint="Add a family"
                tone="#7C005A"
                colors={colors}
                pressedOpacity={pressedOpacity}
                onPress={() => navigation.navigate("NewEnquiryForm")}
              />
              <ActionCard
                icon="people-outline"
                label="All leads"
                hint="Search & filter"
                tone="#5B3FD6"
                colors={colors}
                pressedOpacity={pressedOpacity}
                onPress={() => navigation.navigate("Enquiries")}
              />
              <ActionCard
                icon="grid-outline"
                label="Board"
                hint="By stage"
                tone="#E5A72D"
                colors={colors}
                pressedOpacity={pressedOpacity}
                onPress={() => navigation.navigate("Pipeline")}
              />
            </View>

            <EnrolmentAnalyticsSection
              trend={enrolmentTrend}
              isLoading={isLoadingAnalytics}
              colors={colors}
              cardShadow={softCardShadow}
            />

            <MadeWithLoveFooter />
          </ScrollView>
        </View>
      ) : isTeacher ? (
        <View style={styles.teacherWrap}>
          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={[styles.teacherHomeScroll, { paddingBottom: tabBarClearance }]}
            showsVerticalScrollIndicator={false}
            onScroll={handleTabBarScroll}
            scrollEventThrottle={16}
            scrollEnabled={!isCalendarDragging}
          >
            <View style={styles.teacherFixedHeader}>
              <View style={styles.teacherTopRow}>
                <View style={styles.teacherGreetingBlock}>
                  <Text style={[styles.teacherGreeting, { color: colors.textMuted }]}>
                    {greeting()}, <Text style={[styles.teacherGreetingName, { color: colors.accent }]}>{typedTeacherName}</Text>
                  </Text>
                </View>
                <View style={[styles.teacherTopActions, { backgroundColor: colors.surface }, softCardShadow]}>
                  <Pressable
                    onPress={() => setShowNotifications(true)}
                    style={({ pressed }) => [
                      styles.teacherIconButton,
                      { backgroundColor: colors.surface },
                      pressed && { opacity: pressedOpacity },
                    ]}
                    accessibilityRole="button"
                    accessibilityLabel={alertCount > 0 ? `Open notifications, ${alertCount} need attention` : "Open notifications"}
                  >
                    <Ionicons name="notifications" size={18} color={colors.accent} />
                    {alertCount > 0 ? (
                      <View style={[styles.teacherNotificationDot, { backgroundColor: colors.danger, borderColor: colors.surface }]}>
                        <Text style={styles.teacherNotificationCount}>{alertCount > 9 ? "9+" : alertCount}</Text>
                      </View>
                    ) : null}
                  </Pressable>
                  <Pressable
                    onPress={() => navigation.navigate("CommunicationHub")}
                    style={({ pressed }) => [
                      styles.teacherIconButton,
                      { backgroundColor: colors.surface },
                      pressed && { opacity: pressedOpacity },
                    ]}
                    accessibilityRole="button"
                    accessibilityLabel="Open messages"
                  >
                    <Ionicons name="chatbubble-ellipses" size={18} color={colors.accent} />
                  </Pressable>
                  <Pressable
                    ref={profileAvatarRef}
                    collapsable={false}
                    style={({ pressed }) => [
                      styles.teacherAvatarRing,
                      { backgroundColor: colors.surface, borderColor: colors.border },
                      // The progress ring replaces the plain outline while the profile is incomplete.
                      showProfileProgress && styles.teacherAvatarRingProgress,
                      pressed && { opacity: pressedOpacity },
                    ]}
                    onPress={() => navigation.navigate("More")}
                    accessibilityRole="button"
                    accessibilityLabel={[
                      "Open more menu",
                      setupIncomplete ? "setup not finished" : null,
                      showProfileProgress && profileCompletion ? `profile ${profileCompletion.percent}% complete` : null,
                    ].filter(Boolean).join(", ")}
                  >
                    {(() => {
                      const avatar = (
                        <View style={[styles.teacherAvatarFrame, showProfileProgress && styles.teacherAvatarFrameInRing, { backgroundColor: colors.accentSoft }]}>
                          {teacherProfileImage ? <Image source={teacherProfileImage} style={profileImageFillsFrame ? styles.teacherAvatarPhoto : styles.teacherAvatar} resizeMode={profileImageFillsFrame ? "cover" : "contain"} /> : null}
                        </View>
                      );
                      return showProfileProgress && profileCompletion ? (
                        <ProfileProgressRing percent={profileCompletion.percent} size={40} color={colors.accent} trackColor={colors.border} revealed={profileRingRevealed} catchSignal={avatarCatchSignal}>
                          {avatar}
                        </ProfileProgressRing>
                      ) : (
                        avatar
                      );
                    })()}
                    {setupIncomplete ? <View style={[styles.avatarSetupDot, { backgroundColor: colors.danger, borderColor: colors.surface }]} /> : null}
                  </Pressable>
                </View>
              </View>
              <TeacherCalendar
                openAgendaSignal={openAgendaSignal}
                onDragStateChange={setIsCalendarDragging}
              />
              <TeacherNotificationsSheet
                visible={showNotifications}
                onClose={() => setShowNotifications(false)}
                notifications={nudges ?? []}
                onPressNotification={(nudge) => {
                  setShowNotifications(false);
                  handleNudgePress(nudge);
                }}
              />
            </View>
            <View style={styles.teacherHeroCarousel}>
              <ScrollView
                ref={heroCarouselRef}
                horizontal
                pagingEnabled
                showsHorizontalScrollIndicator={false}
                onScrollBeginDrag={() => {
                  if (heroAutoAdvanceResumeTimer.current) clearTimeout(heroAutoAdvanceResumeTimer.current);
                  setHeroAutoAdvancePaused(true);
                }}
                onMomentumScrollEnd={(event) => {
                  setActiveHeroPage(Math.round(event.nativeEvent.contentOffset.x / heroWidth));
                  heroAutoAdvanceResumeTimer.current = setTimeout(() => setHeroAutoAdvancePaused(false), 4000);
                }}
                scrollEventThrottle={16}
              >
                <LinearGradient
                  colors={["#5C42C6", "#32266F"]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={[styles.teacherHeroCard, { width: heroWidth - 12, marginRight: 12 }]}
                >
                  <View style={styles.teacherHeroGlow} />
                  <View style={styles.teacherHeroCopy}>
                    <View style={styles.teacherHeroTextGroup}>
                      <Text style={styles.teacherHeroEyebrow}>ASSIGNMENTS</Text>
                      <Text style={styles.teacherHeroTitle} numberOfLines={2}>
                        Review Student Submissions
                      </Text>
                      <Text style={styles.teacherHeroSubtitle} numberOfLines={2}>
                        Track test submissions, evaluate student answers, and send quick feedback.
                      </Text>
                    </View>
                    <View style={styles.teacherHeroPanel}>
                      <Pressable
                        onPress={() => navigation.navigate("Assignment")}
                        style={({ pressed }) => [styles.teacherHeroPanelButton, pressed && { opacity: pressedOpacity }]}
                      >
                        <Text style={[styles.teacherHeroPanelButtonText, { color: colors.textPrimary }]}>
                          {notificationCount > 0 ? "Review submissions" : "Open assignments"}
                        </Text>
                        <Ionicons name="arrow-forward" size={15} color={colors.textPrimary} />
                      </Pressable>
                    </View>
                  </View>
                  <Animated.Image source={decorativeAssets.teacherSubmissionsNoStars} style={[styles.teacherHeroGraphic, { transform: [{ translateY: submissionGraphicLift }] }]} resizeMode="contain" />
                </LinearGradient>

                <LinearGradient
                  colors={[colors.accent, colors.accentDark]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={[styles.teacherHeroCard, { width: heroWidth - 12, marginRight: 12 }]}
                >
                  <View style={styles.teacherHeroGlow} />
                  <View style={styles.teacherHeroBulb} pointerEvents="none">
                    <Animated.View style={[styles.teacherHeroBulbGlow, { opacity: heroBulbGlowOpacity, transform: [{ scale: heroBulbGlowScale }] }]} />
                    <Animated.View style={[styles.teacherHeroBulbRay, styles.teacherHeroBulbRayTop, { opacity: heroBulbRayOpacity }]} />
                    <Animated.View style={[styles.teacherHeroBulbRay, styles.teacherHeroBulbRayLeft, { opacity: heroBulbRayOpacity }]} />
                    <Animated.View style={[styles.teacherHeroBulbRay, styles.teacherHeroBulbRayRight, { opacity: heroBulbRayOpacity }]} />
                    <Animated.View style={{ transform: [{ scale: heroBulbScale }] }}>
                      <Ionicons name="bulb" size={31} color="#FFE26B" />
                    </Animated.View>
                  </View>
                  <View style={styles.teacherHeroCopy}>
                    <View style={styles.teacherHeroTextGroup}>
                      <Text style={styles.teacherHeroEyebrow}>LESSON STUDIO</Text>
                      <Text style={styles.teacherHeroTitle} numberOfLines={2}>
                        Generate Lessons with AI
                      </Text>
                      <Text style={styles.teacherHeroSubtitle} numberOfLines={2}>
                        Create structured lesson plans, slides, and study material in seconds.
                      </Text>
                    </View>
                    <View style={styles.teacherHeroPanel}>
                      <Pressable
                        onPress={() => navigation.navigate(teacherSummary?.continueTopic ? "TopicDetail" : "Studio", teacherSummary?.continueTopic ? { topicId: teacherSummary.continueTopic.id } : undefined)}
                        style={({ pressed }) => [styles.teacherHeroPanelButton, pressed && { opacity: pressedOpacity }]}
                      >
                        <Text style={[styles.teacherHeroPanelButtonText, { color: colors.textPrimary }]}>
                          {teacherSummary?.continueTopic ? "Continue topic" : "Get started"}
                        </Text>
                        <Ionicons name="arrow-forward" size={15} color={colors.textPrimary} />
                      </Pressable>
                    </View>
                  </View>
                  <Image source={decorativeAssets.teacherHeroNoBulb} style={styles.teacherHeroGraphic} resizeMode="contain" />
                </LinearGradient>
              </ScrollView>
              <View style={styles.teacherHeroPageDots} accessibilityLabel={`Hero card ${activeHeroPage + 1} of 2`}>
                {[0, 1].map((page) => <View key={page} style={[styles.teacherHeroPageDot, { backgroundColor: page === activeHeroPage ? colors.accent : colors.border }]} />)}
              </View>
            </View>

            <TeacherInsightTicker colors={colors} nudges={nudges ? nudges.slice(0, TICKER_MAX_ITEMS) : null} onPressNudge={handleNudgePress} />

            <View style={styles.teacherSectionHeader}>
              <View>
                <Text style={[styles.teacherSectionTitle, { color: colors.textPrimary }]}>Your Workspace</Text>
                <Text style={[styles.teacherSectionHint, { color: colors.textMuted }]}>Your lesson and assessment workspace.</Text>
              </View>
              <Pressable onPress={() => navigation.navigate("Analytics")}>
                <Text style={[styles.teacherSeeAll, { color: colors.accent }]}>See all</Text>
              </Pressable>
            </View>

            <View style={styles.teacherSummaryRow}>
              {TEACHER_SUMMARY_CARD_CONFIG.map((card) => {
                const isLessons = card.key === "lessons";
                const value = isLessons ? teacherSummary?.topicCount ?? 0 : teacherSummary?.assignmentCount ?? 0;
                const metaTop = isLessons ? "Updated this week" : "Draft";
                const metaTopValue = isLessons ? teacherSummary?.topicsUpdatedThisWeek ?? 0 : teacherSummary?.draftAssignmentCount ?? 0;
                const metaBottom = isLessons ? null : "Published";
                const metaBottomValue = isLessons ? null : teacherSummary?.publishedAssignmentCount ?? 0;
                const accentColor = mode === "dark" ? card.darkAccent : card.lightAccent;
                const tintBg = mode === "dark" ? card.darkTint : card.lightTint;
                const borderColor = mode === "dark" ? card.darkBorder : card.lightBorder;
                return (
                  <Pressable
                    key={card.key}
                    onPress={() => navigation.navigate(isLessons ? "Studio" : "Assignment")}
                    style={({ pressed }) => [
                      styles.teacherSummaryCard,
                      {
                        backgroundColor: colors.surface,
                        borderColor,
                      },
                      cardShadow,
                      pressed && { opacity: pressedOpacity },
                    ]}
                  >
                    <View style={styles.teacherSummaryHeader}>
                      <View style={[styles.teacherSummaryIcon, { backgroundColor: tintBg }]}>
                        <Ionicons name={card.icon} size={15} color={accentColor} />
                      </View>
                      <Text style={[styles.teacherSummaryKicker, { color: accentColor }]} numberOfLines={1}>
                        {card.kicker}
                      </Text>
                      <Ionicons name="chevron-forward" size={13} color={colors.textMuted} style={styles.teacherSummaryChevron} />
                    </View>

                    <View style={styles.teacherSummaryBody}>
                      <Text style={[styles.teacherSummaryValue, { color: colors.textPrimary }]}>{value}</Text>
                      <Text style={[styles.teacherSummaryTitle, { color: colors.textSecondary }]}>{card.title}</Text>
                    </View>

                    <View style={styles.teacherSummaryStatusRow}>
                      <View style={[styles.teacherSummaryStatusDot, { backgroundColor: accentColor }]} />
                      <Text style={[styles.teacherSummaryMetaLabel, { color: colors.textMuted }]} numberOfLines={1}>
                        {metaTopValue} {metaTop.toLowerCase()}{metaBottom ? ` · ${metaBottomValue} ${metaBottom.toLowerCase()}` : ""}
                      </Text>
                    </View>

                    <Image source={card.graphic} style={[styles.teacherSummaryGraphic, { opacity: mode === "dark" ? 0.12 : 0.08 }]} resizeMode="contain" />
                  </Pressable>
                );
              })}
            </View>

            <Pressable
              onPress={() => navigation.navigate("Assignment")}
              style={({ pressed }) => [
                styles.teacherHighlightCard,
                { backgroundColor: colors.accentSoft },
                softCardShadow,
                pressed && { opacity: pressedOpacity },
              ]}
            >
              <View style={styles.teacherHighlightTopRow}>
                <View style={[styles.teacherHighlightIcon, { backgroundColor: colors.accent }]}>
                  <Ionicons name="clipboard-outline" size={18} color={colors.accentOn} />
                </View>
                <Text style={[styles.teacherHighlightEyebrow, { color: colors.accent }]}>SUBMISSION REVIEW</Text>
              </View>
              <View style={styles.teacherHighlightBody}>
                <View style={styles.teacherHighlightCopy}>
                  <Text style={[styles.teacherHighlightTitle, { color: colors.textPrimary }]}>
                    {(teacherSummary?.ungradedSubmissionCount ?? 0) > 0 ? "Check submissions" : "All caught up"}
                  </Text>
                  <Text
                    style={[styles.teacherHighlightSubtitle, { color: colors.textMuted }]}
                  >
                    {(teacherSummary?.ungradedSubmissionCount ?? 0) > 0
                      ? `${teacherSummary?.ungradedSubmissionCount} student submission${teacherSummary?.ungradedSubmissionCount === 1 ? " is" : "s are"} ready for review.`
                      : "Every submitted assignment has been reviewed."}
                  </Text>
                </View>
                <View style={styles.teacherHighlightSide}>
                  <View style={styles.teacherHighlightCount}>
                    <Text style={[styles.teacherHighlightCountValue, { color: mode === "dark" ? "#A855F7" : "#7C005A" }]}>
                      {teacherSummary?.ungradedSubmissionCount ?? 0}
                    </Text>
                    <Text style={[styles.teacherHighlightCountLabel, { color: mode === "dark" ? "#A855F7" : "#7C005A" }]}>
                      TO REVIEW
                    </Text>
                  </View>
                  <View style={[styles.teacherHighlightArrow, { backgroundColor: colors.accent }]}>
                    <Ionicons name="arrow-forward" size={18} color={colors.accentOn} />
                  </View>
                </View>
              </View>
            </Pressable>

            <View style={styles.teacherActivityHeading}>
              <View>
                <Text style={[styles.teacherSectionTitle, { color: colors.textPrimary }]}>Recent activity</Text>
                <Text style={[styles.teacherSectionHint, { color: colors.textMuted }]}>Latest updates across your workspace.</Text>
              </View>
            </View>
            <View style={[styles.teacherTimelineCard, { backgroundColor: colors.surface }, softCardShadow]}>
              {!teacherSummary || teacherSummary.recentActivity.length === 0 ? (
                <Text style={[styles.emptyText, { color: colors.textMuted }]}>
                  {isLoadingTeacherSummary ? "Loading…" : "No recent activity yet."}
                </Text>
              ) : (
                teacherSummary.recentActivity.map((item, index) => {
                  const config = getActivityTypeConfig(item.type, colors);
                  const canOpen = item.type === "assignment_published" || Boolean(item.topicId);
                  return (
                    <Pressable
                      key={`${item.type}-${item.id}`}
                      style={({ pressed }) => [styles.teacherTimelineRow, canOpen && pressed && { opacity: pressedOpacity }]}
                      disabled={!canOpen}
                      onPress={() => {
                        if (item.type === "assignment_published") {
                          navigation.navigate("AssignmentDetail", { assignmentId: item.id });
                        } else if (item.topicId) {
                          navigation.navigate("TopicDetail", { topicId: item.topicId });
                        }
                      }}
                    >
                      <View style={[styles.teacherActivityIcon, { backgroundColor: config.bg }]}>
                        <Ionicons name={config.icon} size={17} color={config.color} />
                      </View>
                      <View style={styles.teacherTimelineMain}>
                        <Text style={[styles.teacherTimelineTitle, { color: colors.textSecondary }]} numberOfLines={1}>
                          {item.label}
                        </Text>
                        <Text style={[styles.teacherTimelineSubtitle, { color: colors.textMuted }]}>{formatRelativeTime(item.timestamp)}</Text>
                      </View>
                      {canOpen ? <Ionicons name="chevron-forward" size={17} color={colors.textMuted} /> : null}
                    </Pressable>
                  );
                })
              )}
            </View>

            <MadeWithLoveFooter />
          </ScrollView>
        </View>
      ) : (
        <Text style={[styles.emptyText, { color: colors.textMuted }]}>No dashboard is configured for this role yet.</Text>
      )}
    </Screen>
    {isEnrolmentRole ? (
      <>
        <LogCallSheet
          visible={!!callLead}
          onClose={() => setCallLead(null)}
          onSaved={todayWork.load}
          enquiryId={callLead?.id ?? null}
          childName={callLead ? capitalizeFirst(callLead.studentName || callLead.contactName) : ""}
        />
        <VisitResultSheet
          visible={!!visitLead}
          onClose={() => setVisitLead(null)}
          onSaved={todayWork.load}
          enquiryId={visitLead?.id ?? null}
          childName={visitLead ? capitalizeFirst(visitLead.studentName || visitLead.contactName) : ""}
        />
      </>
    ) : null}
    {/* Invisible marker at this screen's top-left - gives the popup's Skip
        animation a zero point in the app's coordinate space to measure the
        avatar and the AI button against (see CompleteProfileModal's hostOriginRef). */}
    <View ref={screenOriginRef} collapsable={false} pointerEvents="none" style={styles.screenOriginMarker} />
    <TeacherTourModal visible={showTour} onDone={markOnboardingTourSeen} onExited={handleTourExited} />
    {teacherProfileImage ? (
      <CompleteProfileModal
        visible={showProfilePrompt}
        user={user}
        imageSource={teacherProfileImage}
        imageFillsFrame={profileImageFillsFrame}
        skipTargetRef={profileAvatarRef}
        hostOriginRef={screenOriginRef}
        enterFromPoint={dockCoordinates}
        onComplete={() => {
          setProfilePromptHiddenThisSession(true);
          navigation.navigate("Profile");
        }}
        onSkip={() => {
          setAvatarCatchSignal((n) => n + 1);
          setProfilePromptHiddenThisSession(true);
          dismissProfilePrompt();
        }}
        onLater={() => setProfilePromptHiddenThisSession(true)}
      />
    ) : null}
    </>
  );
}

/** Same card as the teacher home's workspace cards, tinted per metric. */
function EnrolmentSummaryCard({
  kicker,
  title,
  icon,
  accent,
  graphic,
  value,
  meta,
  selected,
  onPress,
}: {
  kicker: string;
  title: string;
  icon: keyof typeof Ionicons.glyphMap;
  accent: string;
  graphic: ImageSourcePropType;
  value: number;
  meta: string;
  selected?: boolean;
  onPress: () => void;
}) {
  const { colors, mode, cardShadow, pressedOpacity } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected }}
      accessibilityLabel={`${title}: ${value}. ${meta}`}
      style={({ pressed }) => [
        styles.teacherSummaryCard,
        { backgroundColor: selected ? accent + "14" : colors.surface, borderColor: selected ? accent : accent + "47" },
        cardShadow,
        pressed && { opacity: pressedOpacity },
      ]}
    >
      <View style={styles.teacherSummaryHeader}>
        <View style={[styles.teacherSummaryIcon, { backgroundColor: accent + (mode === "dark" ? "29" : "14") }]}>
          <Ionicons name={icon} size={15} color={accent} />
        </View>
        <Text style={[styles.teacherSummaryKicker, { color: accent }]} numberOfLines={1}>
          {kicker}
        </Text>
        <Ionicons name="chevron-forward" size={13} color={colors.textMuted} style={styles.teacherSummaryChevron} />
      </View>
      <View style={styles.teacherSummaryBody}>
        <Text style={[styles.teacherSummaryValue, { color: colors.textPrimary }]}>{value}</Text>
        <Text style={[styles.teacherSummaryTitle, { color: colors.textSecondary }]}>{title}</Text>
      </View>
      <View style={styles.teacherSummaryStatusRow}>
        <View style={[styles.teacherSummaryStatusDot, { backgroundColor: accent }]} />
        <Text style={[styles.teacherSummaryMetaLabel, { color: colors.textMuted }]} numberOfLines={1}>
          {meta}
        </Text>
      </View>
      <Image source={graphic} style={[styles.teacherSummaryGraphic, { opacity: mode === "dark" ? 0.12 : 0.08 }]} resizeMode="contain" />
    </Pressable>
  );
}

function ActionCard({
  icon,
  label,
  hint,
  tone,
  image,
  revealAnim,
  revealed,
  colors,
  pressedOpacity,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  hint: string;
  tone: string;
  image?: ImageSourcePropType;
  revealAnim?: Animated.Value;
  revealed?: boolean;
  colors: ReturnType<typeof useTheme>["colors"];
  pressedOpacity: number;
  onPress: () => void;
}) {
  const isShowing = Boolean(revealed);
  // In hidden state: cat-image z-index: 1, card z-index: 2
  // In showing state: cat-image z-index: 2, card z-index: 1
  const imageZIndex = isShowing ? 2 : 1;
  const cardZIndex = isShowing ? 1 : 2;

  const card = (
    <Pressable
      onPress={onPress}
      collapsable={false}
      style={({ pressed }) => [
        styles.actionCard,
        {
          backgroundColor: colors.background,
          borderColor: tone + "40",
          zIndex: image ? cardZIndex : 1,
          elevation: image ? cardZIndex : 1,
        },
        pressed && { opacity: pressedOpacity },
      ]}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, { backgroundColor: tone + "1F", borderRadius: 20 }]}
      />
      <View style={styles.actionTopRow}>
        <View style={[styles.actionIconBg, { backgroundColor: tone }]}>
          <Ionicons name={icon} size={19} color="#FFFFFF" />
        </View>
        <Ionicons name="arrow-forward" size={13} color={tone} style={styles.actionArrow} />
      </View>
      <Text
        style={[styles.actionLabel, { color: colors.textPrimary }]}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.75}
      >
        {label}
      </Text>
      <Text style={[styles.actionHint, { color: tone }]} numberOfLines={1}>
        {hint}
      </Text>
    </Pressable>
  );

  const catImageHidden = image ? (
    <Animated.View
      key="cat-hidden"
      collapsable={false}
      pointerEvents="none"
      style={[
        styles.actionPeek,
        {
          zIndex: 1,
          elevation: 1,
          transform: [
            {
              translateY: revealAnim
                ? revealAnim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [CAT_HIDDEN_OFFSET, 0],
                  })
                : CAT_HIDDEN_OFFSET,
            },
          ],
        },
      ]}
    >
      <Image source={image} style={styles.actionPeekImage} resizeMode="contain" />
    </Animated.View>
  ) : null;

  const catImageShowing = image ? (
    <Animated.View
      key="cat-showing"
      collapsable={false}
      pointerEvents="none"
      style={[
        styles.actionPeek,
        {
          zIndex: 2,
          elevation: 2,
          transform: [
            {
              translateY: revealAnim
                ? revealAnim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [CAT_HIDDEN_OFFSET, 0],
                  })
                : 0,
            },
          ],
        },
      ]}
    >
      <Image source={image} style={styles.actionPeekImage} resizeMode="contain" />
    </Animated.View>
  ) : null;

  return (
    <View style={styles.actionCardWrap} collapsable={false}>
      {/* Cat's peek image temporarily commented out - will be solved later */}
      {/* {!isShowing && catImageHidden} */}
      {card}
      {/* {isShowing && catImageShowing} */}
    </View>
  );
}

function monthLabel(period: string): string {
  const [year, month] = period.split("-").map(Number);
  if (!year || !month) return period;
  return new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString("en-IN", { month: "short" });
}

function EnrolmentAnalyticsSection({
  trend,
  isLoading,
  colors,
  cardShadow,
}: {
  trend: EnrolmentTrend | null;
  isLoading: boolean;
  colors: ThemeColors;
  cardShadow: ReturnType<typeof useTheme>["cardShadow"];
}) {
  return (
    <View style={[styles.analyticsCard, { backgroundColor: colors.surface }, cardShadow]}>
      <Text style={[styles.analyticsCaption, { color: colors.textSecondary }]}>Monthly enquiry trend</Text>
      {isLoading && !trend ? (
        <ActivityIndicator color={colors.accent} style={{ marginVertical: 24 }} />
      ) : (
        <View style={styles.chartArea}>
          <TrendChart trend={trend} colors={colors} />
        </View>
      )}
    </View>
  );
}

function TrendChart({ trend, colors }: { trend: EnrolmentTrend | null; colors: ThemeColors }) {
  const periods = trend?.periods ?? [];
  if (periods.length === 0) {
    return <Text style={[styles.chartEmpty, { color: colors.textMuted }]}>No trend data yet.</Text>;
  }
  const maxValue = Math.max(1, ...periods.flatMap((p) => [p.newEnquiries, p.converted]));
  return (
    <>
      <View style={styles.chartRow}>
        {periods.map((p) => (
          <View key={p.period} style={styles.chartCol}>
            <View style={styles.chartGroupTrack}>
              <View style={[styles.chartTrack, styles.chartTrackNarrow, { backgroundColor: colors.surfaceRaised }]}>
                <View
                  style={[
                    styles.chartFill,
                    { height: `${Math.max(4, (p.newEnquiries / maxValue) * 100)}%`, backgroundColor: "#7359D9" },
                  ]}
                />
              </View>
              <View style={[styles.chartTrack, styles.chartTrackNarrow, { backgroundColor: colors.surfaceRaised }]}>
                <View
                  style={[
                    styles.chartFill,
                    { height: `${Math.max(4, (p.converted / maxValue) * 100)}%`, backgroundColor: "#2FA678" },
                  ]}
                />
              </View>
            </View>
            <Text style={[styles.chartLabel, { color: colors.textMuted }]}>{monthLabel(p.period)}</Text>
          </View>
        ))}
      </View>
      <View style={styles.chartLegendRow}>
        <LegendDot color="#7359D9" label="New" colors={colors} />
        <LegendDot color="#2FA678" label="Converted" colors={colors} />
      </View>
    </>
  );
}

function LegendDot({ color, label, colors }: { color: string; label: string; colors: ThemeColors }) {
  return (
    <View style={styles.legendItem}>
      <View style={[styles.legendDot, { backgroundColor: color }]} />
      <Text style={[styles.legendLabel, { color: colors.textMuted }]}>{label}</Text>
    </View>
  );
}

const NUDGE_ROTATE_MS = 4500;
// The ticker rotates through only the first few; the bell's sheet shows all.
const TICKER_MAX_ITEMS = 4;

// Live "needs your attention" ticker. nudges === null means still loading (or
// failed) - render nothing rather than flash placeholder text; an empty list
// means genuinely nothing to do.
function TeacherInsightTicker({
  colors,
  nudges,
  onPressNudge,
}: {
  colors: ThemeColors;
  nudges: TeacherNudge[] | null;
  onPressNudge: (nudge: TeacherNudge) => void;
}) {
  const [messageIndex, setMessageIndex] = useState(0);
  const translateY = useRef(new Animated.Value(0)).current;
  const opacity = useRef(new Animated.Value(1)).current;
  const count = nudges?.length ?? 0;

  useEffect(() => {
    if (count < 2) return;
    const timer = setInterval(() => {
      Animated.parallel([
        Animated.timing(translateY, { toValue: -14, duration: 260, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 0, duration: 220, useNativeDriver: true }),
      ]).start(() => {
        LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
        setMessageIndex((current) => (current + 1) % count);
        translateY.setValue(14);
        Animated.parallel([
          Animated.timing(translateY, { toValue: 0, duration: 280, useNativeDriver: true }),
          Animated.timing(opacity, { toValue: 1, duration: 280, useNativeDriver: true }),
        ]).start();
      });
    }, NUDGE_ROTATE_MS);
    return () => clearInterval(timer);
  }, [count, opacity, translateY]);

  if (nudges === null) return null;

  const current = count > 0 ? nudges[messageIndex % count] : null;
  const label = current?.label ?? "ALL CAUGHT UP";
  const text = current?.text ?? "Nothing needs your attention right now.";
  const typeColor = current ? NUDGE_TYPE_COLORS[current.type] : colors.textMuted;

  return (
    <Pressable
      onPress={() => current && onPressNudge(current)}
      disabled={!current}
      style={({ pressed }) => [styles.tickerWrap, pressed && { opacity: 0.6 }]}
      accessibilityRole={current ? "button" : "text"}
      accessibilityLabel={`${label}. ${text.replace(/"/g, "")}`}
    >
      <View style={[styles.tickerBar, { backgroundColor: typeColor }]} />
      <View style={styles.tickerBody}>
        <Text style={[styles.tickerLabel, { color: typeColor }]} numberOfLines={1}>
          {label}
        </Text>
        <View style={styles.tickerTextClip}>
          <Animated.Text style={[styles.tickerText, { color: colors.textSecondary, opacity, transform: [{ translateY }] }]} numberOfLines={2}>
            {renderNudgeText(text, colors.textPrimary)}
          </Animated.Text>
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 132,
  },
  heroCard: {
    borderRadius: 24,
    padding: 16,
    gap: 0,
    overflow: "hidden",
  },
  enrolmentHeader: { paddingTop: 18 },
  heroTopRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: 14,
  },
  profileBlock: {
    flex: 1,
  },
  profileTextBlock: {
    flex: 1,
  },
  eyebrow: {
    fontSize: 15,
    fontWeight: "500",
  },
  heroTitle: {
    marginTop: 2,
    fontSize: 24,
    lineHeight: 29,
    fontWeight: "800",
    letterSpacing: -0.5,
  },
  heroSubtitle: {
    marginTop: 8,
    fontSize: 13,
    lineHeight: 18,
    maxWidth: "95%",
  },
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderRadius: 22,
    padding: 4,
  },
  headerBell: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  headerBadge: {
    position: "absolute",
    top: -2,
    right: -2,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    paddingHorizontal: 3,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1.5,
  },
  headerBadgeText: {
    color: "#FFFFFF",
    fontSize: 8,
    fontWeight: "800",
    lineHeight: 10,
  },
  headerAvatar: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  headerAvatarInRing: { width: 30, height: 30, borderRadius: 15 },
  headerAvatarPhoto: {
    width: "100%",
    height: "100%",
  },
  headerAvatarIllustration: {
    width: 40,
    height: 40,
    marginTop: 3,
  },
  analyticsCard: {
    borderRadius: 24,
    padding: 18,
    gap: 16,
  },
  analyticsCaption: {
    fontSize: 13,
    fontWeight: "700",
  },
  chartArea: {
    alignItems: "center",
  },
  chartEmpty: {
    fontSize: 13,
    fontWeight: "500",
    paddingVertical: 24,
  },
  chartRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    alignSelf: "stretch",
    gap: 6,
  },
  chartCol: {
    flex: 1,
    alignItems: "center",
  },
  chartValue: {
    fontSize: 11,
    fontWeight: "800",
    marginBottom: 4,
  },
  chartTrack: {
    width: 22,
    height: 96,
    borderRadius: 8,
    overflow: "hidden",
    justifyContent: "flex-end",
  },
  chartTrackNarrow: {
    width: 10,
  },
  chartGroupTrack: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 3,
    height: 96,
  },
  chartFill: {
    width: "100%",
    borderRadius: 8,
  },
  chartLabel: {
    marginTop: 6,
    fontSize: 10,
    fontWeight: "700",
  },
  chartFootnote: {
    marginTop: 14,
    fontSize: 12,
    fontWeight: "600",
    textAlign: "center",
  },
  chartLegendRow: {
    flexDirection: "row",
    justifyContent: "center",
    gap: 18,
    marginTop: 14,
  },
  legendItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  legendDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  legendLabel: {
    fontSize: 11,
    fontWeight: "700",
  },
  enrolmentSummaryGrid: { gap: 12 },
  kpiCardSelected: { borderWidth: 3, borderColor: "#FFFFFF" },
  workFilterChip: { alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 6, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6, marginTop: -6 },
  workFilterText: { fontSize: 12, fontWeight: "800" },
  workSectionHead: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 8 },
  workSectionDot: { width: 8, height: 8, borderRadius: 4 },
  workSectionTitle: { fontSize: 13, fontWeight: "800", flex: 1 },
  workSectionCount: { fontSize: 12, fontWeight: "800" },
  workEmpty: { borderRadius: 22, paddingVertical: 22, paddingHorizontal: 20, alignItems: "center", gap: 6 },
  workEmptyGraphic: { width: 64, height: 64, marginBottom: 4 },
  workEmptyTitle: { fontSize: 16, fontWeight: "800" },
  workEmptyText: { fontSize: 13, lineHeight: 19, textAlign: "center" },
  workEmptyButton: { marginTop: 8, borderWidth: 1.5, borderRadius: 999, paddingHorizontal: 18, paddingVertical: 8 },
  dashboardBody: {
    marginTop: 22,
    gap: 16,
  },
  sectionRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  sectionTitle: {
    fontSize: 21,
    fontWeight: "800",
    letterSpacing: -0.4,
  },
  viewAll: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  viewAllText: {
    fontSize: 13,
    fontWeight: "800",
  },
  kpiGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  kpiCard: {
    width: "48%",
    borderRadius: 16,
    padding: 10,
    minHeight: 76,
    overflow: "hidden",
  },
  kpiGraphic: {
    position: "absolute",
    right: -14,
    bottom: -14,
    width: 52,
    height: 52,
    opacity: 0.55,
  },
  kpiTopRow: {
    flexDirection: "row",
    justifyContent: "flex-start",
    alignItems: "center",
    gap: 6,
  },
  kpiIconWrap: {
    width: 22,
    height: 22,
    borderRadius: 8,
    backgroundColor: "rgba(255,255,255,0.18)",
    alignItems: "center",
    justifyContent: "center",
  },
  kpiTitle: {
    color: "#FFFFFF",
    flex: 1,
    fontSize: 11,
    fontWeight: "800",
  },
  kpiStatList: {
    marginTop: 6,
  },
  kpiStatValue: {
    color: "#FFFFFF",
    fontSize: 15,
    lineHeight: 17,
    fontWeight: "800",
    letterSpacing: -0.3,
  },
  kpiStatLabel: {
    color: "rgba(255,255,255,0.85)",
    marginTop: 1,
    fontSize: 8.5,
    fontWeight: "700",
  },
  actionGrid: {
    flexDirection: "row",
    gap: 10,
  },
  actionCardWrap: {
    flex: 1,
    position: "relative",
  },
  actionCard: {
    flex: 1,
    width: "100%",
    minHeight: 124,
    borderWidth: 1,
    borderRadius: 20,
    paddingVertical: 14,
    paddingHorizontal: 12,
    justifyContent: "space-between",
    gap: 8,
  },
  actionPeek: {
    position: "absolute",
    top: -41,
    right: 8,
    width: 54,
    height: 54,
  },
  actionPeekImage: {
    width: "100%",
    height: "100%",
  },
  actionTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  actionIconBg: {
    width: 40,
    height: 40,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
  },
  actionArrow: {
    transform: [{ rotate: "-45deg" }],
    opacity: 0.75,
  },
  actionLabel: {
    fontSize: 13.5,
    fontWeight: "800",
    lineHeight: 17,
    letterSpacing: -0.2,
  },
  actionHint: {
    fontSize: 11,
    fontWeight: "800",
  },
  splitSection: {
    gap: 16,
  },
  splitColumn: {
    gap: 10,
  },
  panelCard: {
    borderRadius: 24,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  listRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 12,
  },
  rowAvatarWrap: {
    width: 44,
    height: 44,
    borderRadius: 15,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  rowAvatar: {
    width: 34,
    height: 34,
  },
  taskClock: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
  },
  taskTime: {
    width: 62,
    fontSize: 12,
    fontWeight: "800",
  },
  taskAction: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
  },
  rowMain: {
    flex: 1,
  },
  rowTitle: {
    fontSize: 13,
    fontWeight: "800",
  },
  rowMeta: {
    marginTop: 4,
    fontSize: 11,
    fontWeight: "500",
    lineHeight: 16,
  },
  rowBadge: {
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
    maxWidth: 116,
  },
  rowBadgeText: {
    fontSize: 10,
    fontWeight: "800",
  },
  teacherWrap: {
    flex: 1,
  },
  teacherFixedHeader: {
    paddingTop: 2,
    paddingBottom: 2,
  },
  teacherHomeScroll: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 132,
    gap: 18,
  },
  teacherTopRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 12,
  },
  teacherGreetingBlock: {
    flex: 1,
  },
  teacherGreeting: {
    fontSize: 23,
    lineHeight: 29,
    fontWeight: "600",
    letterSpacing: -0.45,
  },
  teacherGreetingName: {
    fontWeight: "800",
  },
  teacherTopActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    borderRadius: 22,
    padding: 3,
  },
  teacherIconButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
  },
  teacherNotificationDot: {
    position: "absolute",
    top: -3,
    right: -3,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "#FFFFFF",
  },
  teacherNotificationCount: { color: "#FFFFFF", fontSize: 8, fontWeight: "800", lineHeight: 10 },
  teacherAvatarRing: {
    width: 40,
    height: 40,
    borderRadius: 20,
    padding: 2,
    borderWidth: 1,
  },
  teacherAvatarFrame: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  teacherAvatar: {
    width: 42,
    height: 42,
    marginTop: 3,
  },
  teacherAvatarPhoto: { width: "100%", height: "100%" },
  teacherAvatarRingProgress: { borderWidth: 0, padding: 0 },
  screenOriginMarker: { position: "absolute", top: 0, left: 0, width: 1, height: 1 },
  teacherAvatarFrameInRing: { width: 32, height: 32, borderRadius: 16 },
  avatarSetupDot: {
    position: "absolute",
    top: -2,
    right: -2,
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 2,
  },
  teacherHeroCarousel: {
    gap: 10,
  },
  teacherHeroCard: {
    height: 206,
    borderRadius: 22,
    padding: 18,
    overflow: "hidden",
  },
  teacherHeroGlow: {
    position: "absolute",
    width: 190,
    height: 190,
    borderRadius: 95,
    right: -55,
    top: -72,
    backgroundColor: "#FFFFFF",
    opacity: 0.12,
  },
  teacherHeroBulb: {
    position: "absolute",
    bottom: 110,
    right: 86,
    width: 36,
    height: 42,
    alignItems: "center",
    justifyContent: "center",
    zIndex: 3,
  },
  teacherHeroBulbGlow: {
    position: "absolute",
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "#F7C948",
  },
  teacherHeroBulbRay: {
    position: "absolute",
    width: 4,
    height: 9,
    borderRadius: 4,
    backgroundColor: "#FFE26B",
  },
  teacherHeroBulbRayTop: {
    top: -6,
  },
  teacherHeroBulbRayLeft: {
    left: -3,
    top: 8,
    transform: [{ rotate: "-48deg" }],
  },
  teacherHeroBulbRayRight: {
    right: -3,
    top: 8,
    transform: [{ rotate: "48deg" }],
  },
  teacherHeroCopy: {
    flex: 1,
    maxWidth: "63%",
    zIndex: 2,
    justifyContent: "space-between",
  },
  teacherHeroTextGroup: {
    gap: 3,
  },
  teacherHeroEyebrow: {
    color: "rgba(255,255,255,0.78)",
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 1.1,
  },
  teacherHeroTitle: {
    marginTop: 2,
    color: "#FFFFFF",
    fontSize: 20,
    lineHeight: 25,
    fontWeight: "800",
    letterSpacing: -0.55,
  },
  teacherHeroSubtitle: {
    marginTop: 2,
    color: "rgba(255,255,255,0.84)",
    fontSize: 12,
    lineHeight: 17,
    fontWeight: "500",
  },
  teacherHeroChip: {
    marginTop: 8,
    alignSelf: "flex-start",
    backgroundColor: "#FFFFFF",
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  teacherHeroChipText: {
    fontSize: 10,
    fontWeight: "700",
  },
  teacherHeroPanel: {
    alignSelf: "flex-start",
    backgroundColor: "rgba(255,255,255,0.12)",
    borderRadius: 14,
    padding: 4,
  },
  teacherHeroPanelButton: {
    backgroundColor: "#FFFFFF",
    borderRadius: 10,
    paddingHorizontal: 13,
    paddingVertical: 8,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
  },
  teacherHeroPanelButtonText: {
    fontSize: 12,
    fontWeight: "800",
  },
  teacherHeroGraphic: {
    position: "absolute",
    right: -30,
    bottom: -6,
    width: 174,
    height: 174,
    opacity: 0.98,
  },
  teacherHeroPageDots: {
    flexDirection: "row",
    alignSelf: "center",
    alignItems: "center",
    gap: 6,
  },
  teacherHeroPageDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  tickerWrap: {
    flexDirection: "row",
    alignItems: "stretch",
    gap: 12,
    marginVertical: 4,
  },
  tickerBar: {
    width: 3,
    borderRadius: 2,
  },
  tickerBody: {
    flex: 1,
    gap: 4,
    paddingVertical: 2,
  },
  tickerLabel: {
    fontSize: 9,
    fontWeight: "800",
    letterSpacing: 0.7,
  },
  tickerTextClip: {
    minHeight: 19,
    overflow: "hidden",
  },
  tickerText: {
    fontSize: 14,
    fontWeight: "500",
    lineHeight: 19,
  },
  teacherSectionHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-end",
  },
  teacherSectionHint: {
    marginTop: 3,
    fontSize: 12,
    lineHeight: 17,
  },
  teacherSeeAll: {
    fontSize: 14,
    fontWeight: "800",
    paddingBottom: 1,
  },
  teacherSummaryRow: {
    flexDirection: "row",
    gap: 12,
  },
  teacherSummaryCard: {
    flex: 1,
    minHeight: 118,
    borderRadius: 18,
    paddingVertical: 12,
    paddingHorizontal: 13,
    borderWidth: 1.5,
    overflow: "hidden",
    justifyContent: "space-between",
  },
  teacherSummaryHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  teacherSummaryIcon: {
    width: 26,
    height: 26,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  teacherSummaryKicker: {
    fontSize: 9,
    fontWeight: "800",
    letterSpacing: 0.5,
    flexShrink: 1,
  },
  teacherSummaryChevron: {
    marginLeft: "auto",
  },
  teacherSummaryBody: {
    flexDirection: "row",
    alignItems: "baseline",
    gap: 6,
    marginTop: 8,
    marginBottom: 4,
  },
  teacherSummaryValue: {
    fontSize: 24,
    lineHeight: 28,
    fontWeight: "800",
  },
  teacherSummaryTitle: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: "600",
  },
  teacherSummaryStatusRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  teacherSummaryStatusDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
  },
  teacherSummaryMetaLabel: {
    fontSize: 10,
    lineHeight: 14,
    fontWeight: "500",
    flexShrink: 1,
  },
  teacherSummaryGraphic: {
    position: "absolute",
    right: -4,
    bottom: -4,
    width: 48,
    height: 48,
  },
  teacherHighlightCard: {
    borderRadius: 22,
    padding: 14,
    overflow: "hidden",
  },
  teacherHighlightTopRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  teacherHighlightIcon: {
    width: 32,
    height: 32,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
  },
  teacherHighlightEyebrow: {
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 0.8,
  },
  teacherHighlightBody: {
    marginTop: 10,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 12,
  },
  teacherHighlightCopy: {
    flex: 1,
  },
  teacherHighlightTitle: {
    fontSize: 19,
    lineHeight: 24,
    fontWeight: "800",
    letterSpacing: -0.5,
  },
  teacherHighlightSubtitle: {
    marginTop: 3,
    fontSize: 11,
    lineHeight: 16,
    fontWeight: "600",
  },
  teacherHighlightSide: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  teacherHighlightCount: {
    alignItems: "center",
    justifyContent: "center",
  },
  teacherHighlightCountValue: {
    fontSize: 34,
    lineHeight: 38,
    fontWeight: "800",
  },
  teacherHighlightCountLabel: {
    marginTop: 0,
    fontSize: 8,
    fontWeight: "800",
    letterSpacing: 0.6,
  },
  teacherHighlightArrow: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  teacherTimelineCard: {
    borderRadius: 22,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  teacherActivityHeading: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    gap: 12,
  },
  teacherActivityLive: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  teacherActivityLiveDot: {
    width: 5,
    height: 5,
    borderRadius: 3,
  },
  teacherActivityLiveText: {
    fontSize: 10,
    fontWeight: "800",
  },
  teacherTimelineRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 13,
  },
  teacherActivityIcon: {
    width: 38,
    height: 38,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
  },
  teacherTimelineMain: {
    flex: 1,
  },
  teacherTimelineTitle: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: "700",
  },
  teacherTimelineSubtitle: {
    marginTop: 2,
    fontSize: 11,
    lineHeight: 16,
  },
  teacherSectionTitle: {
    fontSize: 21,
    fontWeight: "800",
    letterSpacing: -0.4,
  },
  emptyText: {
    paddingVertical: 18,
    textAlign: "center",
    fontSize: 13,
    fontWeight: "500",
    lineHeight: 20,
  },
});
