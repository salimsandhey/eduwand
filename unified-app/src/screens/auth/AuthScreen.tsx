import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Animated,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View, type TextInputInstance } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { StudentOtpMatch, api } from "../../api/client";
import { useAuth } from "../../context/AuthContext";
import { getCardShadow, lightColors, PRESSED_OPACITY, typography, softCardShadow } from "../../theme/tokens";
import { Screen } from "../../components/Screen";
import { brandAssets } from "../../theme/brandAssets";
import { BlinkingMascot } from "../../components/BlinkingMascot";
import { StudentAvatar } from "../../components/StudentAvatar";
import { capitalizeFirst } from "../../utils/text";
import { BOARDS } from "../../constants/boards";
import { rules } from "../../utils/validation";
import { useFormErrors } from "../../hooks/useForm";
import { FieldError } from "../../components/FieldError";
import { PasswordChecklist } from "../../components/PasswordChecklist";

type AuthTab = "staff" | "student";
type StaffMode = "login" | "forgot-request" | "forgot-reset" | "signup";
type StudentStep = "email" | "code" | "select";

const CODE_LENGTH = 6;

const DEV_QUICK_LOGIN_ACCOUNTS = [
  { label: "Teacher", email: "teacher1@eduwand.com", password: "ZqpM5IMiUXvY", icon: "school-outline" as const },
  { label: "Front Desk", email: "front@eduwand.com", password: "O2d_Z3sb7uvk", icon: "call-outline" as const },
  { label: "Counsellor", email: "counsellor@dev.eduwand.local", password: "Admin@123", icon: "people-outline" as const },
  // Students have no password: they sign in with a code emailed to them (see handleQuickLogin).
  { label: "Student", email: "student@dev.eduwand.local", password: null, icon: "happy-outline" as const },
];

export function AuthScreen() {
  const { login, isLoading, error, clearError, requestTeacherSignupOtp, verifyTeacherSignupOtp, requestStudentOtp, verifyStudentOtp, selectStudent } = useAuth();
  const colors = lightColors;
  const pressedOpacity = PRESSED_OPACITY;
  const cardShadow = getCardShadow("light");

  const [authTab, setAuthTab] = useState<AuthTab>("staff");
  const [toggleWidth, setToggleWidth] = useState(0);
  const toggleAnim = useRef(new Animated.Value(0)).current;
  const buttonScale = useRef(new Animated.Value(1)).current;
  const introOpacity = useRef(new Animated.Value(0)).current;
  const introTranslate = useRef(new Animated.Value(22)).current;
  const formOpacity = useRef(new Animated.Value(1)).current;
  const formTranslate = useRef(new Animated.Value(0)).current;

  // Staff login state
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [emailFocused, setEmailFocused] = useState(false);
  const [passwordFocused, setPasswordFocused] = useState(false);
  const [staffMode, setStaffMode] = useState<StaffMode>("login");
  const [resetEmail, setResetEmail] = useState("");
  const [resetCode, setResetCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [isResetLoading, setIsResetLoading] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  const [resetMessage, setResetMessage] = useState<string | null>(null);
  const [devResetOtp, setDevResetOtp] = useState<string | null>(null);

  // Individual-teacher signup state - board is a one-time, permanent choice
  // for a solo-teacher account (Docs/superpowers/plans/2026-09-09-
  // individual-teacher-onboarding-and-credits.md), so boardConfirmed gates
  // the submit button until the teacher has explicitly acknowledged that.
  const [signupFullName, setSignupFullName] = useState("");
  const [signupEmail, setSignupEmail] = useState("");
  const [signupPassword, setSignupPassword] = useState("");
  const [showSignupPassword, setShowSignupPassword] = useState(false);
  const [signupWorkspaceName, setSignupWorkspaceName] = useState("");
  const [signupBoard, setSignupBoard] = useState<string>(BOARDS[0]);
  const [boardConfirmed, setBoardConfirmed] = useState(false);
  // Step 2 of signup: the code emailed to signupEmail. The account only
  // exists once it's confirmed.
  const [signupStep, setSignupStep] = useState<"form" | "code">("form");
  const [signupCode, setSignupCode] = useState("");
  const [signupDevOtp, setSignupDevOtp] = useState<string | null>(null);

  // Student login state
  const [studentStep, setStudentStep] = useState<StudentStep>("email");
  const [studentEmail, setStudentEmail] = useState("");
  const [digits, setDigits] = useState<string[]>(Array(CODE_LENGTH).fill(""));
  const [devOtp, setDevOtp] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<StudentOtpMatch[]>([]);
  // verify-otp's selection token - the only credential the "which child?"
  // picker has for loading each student's uploaded photo.
  const [pickerToken, setPickerToken] = useState<string | null>(null);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [signupResent, setSignupResent] = useState(false);
  const codeInputs = useRef<Array<TextInputInstance | null>>([]);

  // Inline validation (rules mirror backend/src/lib/validation.ts). The sign-in
  // password is only required, not strength-checked - existing accounts may
  // pre-date the current password rules.
  const loginV = useFormErrors({ email, password }, { email: rules.email(), password: rules.required("Password") });
  const resetRequestV = useFormErrors({ resetEmail }, { resetEmail: rules.email() });
  const resetCodeV = useFormErrors({ resetCode }, { resetCode: rules.otp() });
  const resetV = useFormErrors({ newPassword }, { newPassword: rules.newPassword("New password") });
  const signupV = useFormErrors(
    { signupFullName, signupEmail, signupPassword, signupWorkspaceName },
    {
      signupFullName: rules.personName("Full name"),
      signupEmail: rules.email(),
      signupPassword: rules.newPassword(),
      signupWorkspaceName: rules.label("Workspace name", false, 60),
    }
  );
  const [boardError, setBoardError] = useState(false);
  const signupCodeV = useFormErrors({ signupCode }, { signupCode: rules.otp() });
  const studentEmailV = useFormErrors({ studentEmail }, { studentEmail: rules.email() });

  useEffect(() => {
    Animated.parallel([
      Animated.timing(introOpacity, {
        toValue: 1,
        duration: 360,
        useNativeDriver: true,
      }),
      Animated.spring(introTranslate, {
        toValue: 0,
        tension: 90,
        friction: 10,
        useNativeDriver: true,
      }),
    ]).start();
  }, [introOpacity, introTranslate]);

  function switchAuthTab(target: AuthTab) {
    if (target === authTab) return;
    // A wrong password on the teacher form must not greet the student form (or the other way round).
    clearError();
    const exitOffset = target === "student" ? -24 : 24;
    const enterOffset = target === "student" ? 24 : -24;

    Animated.timing(toggleAnim, { toValue: target === "student" ? 1 : 0, duration: 260, useNativeDriver: true }).start();

    Animated.parallel([
      Animated.timing(formOpacity, { toValue: 0, duration: 140, useNativeDriver: true }),
      Animated.timing(formTranslate, { toValue: exitOffset, duration: 140, useNativeDriver: true }),
    ]).start(() => {
      setAuthTab(target);
      formTranslate.setValue(enterOffset);
      Animated.parallel([
        Animated.timing(formOpacity, { toValue: 1, duration: 220, useNativeDriver: true }),
        Animated.timing(formTranslate, { toValue: 0, duration: 220, useNativeDriver: true }),
      ]).start();
    });
  }

  function goToStudentLogin() {
    switchAuthTab("student");
  }

  function goToStaffLogin() {
    switchAuthTab("staff");
  }

  const handlePressIn = () => {
    Animated.spring(buttonScale, { toValue: 0.96, useNativeDriver: true, tension: 100, friction: 6 }).start();
  };

  const handlePressOut = () => {
    Animated.spring(buttonScale, { toValue: 1, useNativeDriver: true, tension: 100, friction: 6 }).start();
  };

  function renderAuthToggle() {
    const indicatorWidth = (toggleWidth - 10) / 2;
    return (
      <View
        style={[styles.authToggle, { backgroundColor: colors.surfaceAccent }]}
        onLayout={(e) => setToggleWidth(e.nativeEvent.layout.width)}
      >
        {toggleWidth > 0 ? (
          <Animated.View
            style={[
              styles.authToggleIndicator,
              {
                backgroundColor: colors.surface,
                width: indicatorWidth,
                transform: [
                  {
                    translateX: toggleAnim.interpolate({
                      inputRange: [0, 1],
                      outputRange: [0, indicatorWidth],
                    }),
                  },
                ],
              },
            ]}
          />
        ) : null}
        <Pressable
          style={styles.authToggleOption}
          onPress={authTab === "student" ? goToStaffLogin : undefined}
          disabled={authTab === "staff"}
          accessibilityRole="button"
        >
          <Text style={authTab === "staff" ? [styles.authToggleActiveText, { color: colors.accent }] : [styles.authToggleText, { color: colors.textMuted }]}>
            Teacher login
          </Text>
        </Pressable>
        <Pressable
          style={styles.authToggleOption}
          onPress={authTab === "staff" ? goToStudentLogin : undefined}
          disabled={authTab === "student"}
          accessibilityRole="button"
        >
          <Text style={authTab === "student" ? [styles.authToggleActiveText, { color: colors.accent }] : [styles.authToggleText, { color: colors.textMuted }]}>
            Student login
          </Text>
        </Pressable>
      </View>
    );
  }

  // --- Staff login handlers ---

  async function handleRequestReset() {
    if (!resetRequestV.submit()) return;
    setIsResetLoading(true);
    setResetError(null);
    try {
      const result = await api.requestPasswordReset(resetEmail.trim());
      setDevResetOtp(result.devOtp ?? null);
      setResetCode("");
      setStaffMode("forgot-reset");
    } catch (err) {
      setResetError(err instanceof Error ? err.message : "Could not send reset code");
    } finally {
      setIsResetLoading(false);
    }
  }

  // One tap on the single page: verify the emailed code, then change the password.
  async function handleResetPassword() {
    const codeOk = resetCodeV.submit();
    const passwordOk = resetV.submit();
    if (!codeOk || !passwordOk) return;
    setIsResetLoading(true);
    setResetError(null);
    try {
      const { resetToken } = await api.verifyResetCode(resetEmail.trim(), resetCode.trim());
      await api.resetPassword(resetEmail.trim(), resetToken, newPassword);
      setResetMessage("Password updated. You can log in now.");
      setStaffMode("login");
      setPassword("");
      setEmail(resetEmail);
      setResetCode("");
      setNewPassword("");
      setDevResetOtp(null);
    } catch (err) {
      setResetError(err instanceof Error ? err.message : "Could not reset password");
    } finally {
      setIsResetLoading(false);
    }
  }

  function backToLogin() {
    clearError();
    setStaffMode("login");
    setResetError(null);
    setSignupStep("form");
    setSignupCode("");
  }

  async function handleQuickLogin(accountEmail: string, accountPassword: string | null) {
    if (accountPassword === null) {
      // A local backend in dev OTP mode hands the code back, so it can be entered straight away.
      try {
        const code = await requestStudentOtp(accountEmail);
        const { students, selectionToken } = await verifyStudentOtp(accountEmail, code ?? "123456");
        await selectStudent(students[0].id, selectionToken);
      } catch {
        // Shown via the auth context error.
      }
      return;
    }
    setEmail(accountEmail);
    setPassword(accountPassword);
    login(accountEmail, accountPassword);
  }

  async function handleSignup() {
    const boardOk = boardConfirmed;
    setBoardError(!boardOk);
    if (!signupV.submit() || !boardOk) return;
    try {
      const devCode = await requestTeacherSignupOtp({
        fullName: signupFullName.trim(),
        email: signupEmail.trim(),
        password: signupPassword,
        board: signupBoard,
        workspaceName: signupWorkspaceName.trim() || undefined,
      });
      setSignupDevOtp(devCode ?? null);
      setSignupCode("");
      // Asking again while already on the code step is a resend: say so, since nothing else on screen changes.
      setSignupResent(signupStep === "code");
      setSignupStep("code");
      startResendCooldown();
    } catch {
      // The error is already on the auth context and shown under the form.
    }
  }

  async function handleVerifySignup() {
    if (!signupCodeV.submit()) return;
    try {
      await verifyTeacherSignupOtp(signupEmail.trim(), signupCode);
    } catch {
      // Shown via the auth context error.
    }
  }

  // --- Student login handlers ---

  function startResendCooldown() {
    setResendCooldown(30);
    const timer = setInterval(() => {
      setResendCooldown((seconds) => {
        if (seconds <= 1) {
          clearInterval(timer);
          return 0;
        }
        return seconds - 1;
      });
    }, 1000);
  }

  // Back to the email step to use a different address; whatever was typed or fetched for the old one is dropped.
  function backToStudentEmail() {
    clearError();
    setDigits(Array(CODE_LENGTH).fill(""));
    setDevOtp(null);
    setCandidates([]);
    setPickerToken(null);
    setStudentStep("email");
  }

  async function handleRequestOtp() {
    if (!studentEmailV.submit()) return;
    try {
      const code = await requestStudentOtp(studentEmail.trim());
      setDevOtp(code ?? null);
      setDigits(Array(CODE_LENGTH).fill(""));
      setStudentStep("code");
      startResendCooldown();
      setTimeout(() => codeInputs.current[0]?.focus(), 250);
    } catch {
      // Shown via the auth context error.
    }
  }

  function handleDigitChange(index: number, value: string) {
    const clean = value.replace(/[^0-9]/g, "");
    const next = [...digits];
    next[index] = clean ? clean[clean.length - 1] : "";
    setDigits(next);
    if (clean && index < CODE_LENGTH - 1) codeInputs.current[index + 1]?.focus();
  }

  function handleDigitKeyPress(index: number, key: string) {
    if (key === "Backspace" && !digits[index] && index > 0) codeInputs.current[index - 1]?.focus();
  }

  async function handleVerifyOtp() {
    try {
      const { students, selectionToken } = await verifyStudentOtp(studentEmail.trim(), digits.join(""));
      if (students.length === 1) {
        await selectStudent(students[0].id, selectionToken);
        return;
      }
      setCandidates(students);
      setPickerToken(selectionToken);
      setStudentStep("select");
    } catch {
      // Shown via the auth context error.
    }
  }

  const codeComplete = digits.every(Boolean);

  const footerButton =
    authTab === "staff" && staffMode === "login"
      ? { label: "Continue", onPress: () => { if (loginV.submit()) login(email.trim(), password); }, disabled: false }
      : authTab === "student" && studentStep === "email"
      ? { label: "Send code", onPress: handleRequestOtp, disabled: false }
      : authTab === "student" && studentStep === "code"
      ? { label: "Verify and continue", onPress: handleVerifyOtp, disabled: !codeComplete }
      : null;

  const isLandingState = (authTab === "staff" && staffMode === "login") || (authTab === "student" && studentStep === "email");
  const showToggle = !(authTab === "staff" && staffMode !== "login");

  return (
    <Screen edges={["top", "bottom"]} style={{ backgroundColor: colors.background }}>
      <KeyboardAvoidingView style={styles.keyboardAvoidingView} behavior={Platform.OS === "ios" ? "padding" : "height"}>
        <ScrollView
          style={styles.scrollArea}
          contentContainerStyle={styles.container}
          keyboardDismissMode="none"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <Animated.View style={{ opacity: introOpacity, transform: [{ translateY: introTranslate }] }}>
            <View style={styles.simpleHeader}>
              {isLandingState ? (
                <View style={styles.loginHero}>
                  <Image source={brandAssets.logo} style={styles.loginLogo} resizeMode="contain" />
                  <BlinkingMascot style={styles.loginArtworkSmall} />
                </View>
              ) : authTab === "staff" ? (
                <View style={styles.simpleHeaderTop}>
                  <Pressable
                    onPress={backToLogin}
                    hitSlop={10}
                    style={[styles.backButton, { backgroundColor: colors.surface, borderColor: colors.border }]}
                    accessibilityRole="button"
                    accessibilityLabel="Back to login"
                  >
                    <Ionicons name="arrow-back" size={19} color={colors.textPrimary} />
                  </Pressable>
                  {staffMode !== "signup" ? <Text style={[styles.simplePill, { color: colors.accent }]}>Secure reset</Text> : null}
                </View>
              ) : (
                <View style={styles.simpleHeaderTop}>
                  <Pressable
                    onPress={backToStudentEmail}
                    hitSlop={10}
                    style={[styles.backButton, { backgroundColor: colors.surface, borderColor: colors.border }]}
                    accessibilityRole="button"
                    accessibilityLabel="Back to change email"
                  >
                    <Ionicons name="arrow-back" size={19} color={colors.textPrimary} />
                  </Pressable>
                </View>
              )}
              <Text style={[styles.mainTitle, isLandingState && styles.loginTitleSmall, { color: colors.textPrimary }]}>
                {isLandingState
                  ? "Welcome back"
                  : authTab === "staff"
                  ? staffMode === "signup"
                    ? signupStep === "code"
                      ? "Verify your email"
                      : "Create your workspace"
                    : "Reset password"
                  : "Student login"}
              </Text>
              <Text style={[styles.subTitle, isLandingState && styles.loginSubtitle, { color: colors.textMuted }]}>
                {isLandingState
                  ? "Sign in to continue to your school workspace."
                  : authTab === "staff"
                  ? staffMode === "signup"
                    ? signupStep === "code"
                      ? `Enter the 6-digit code we sent to ${signupEmail.trim()}.`
                      : "Set up your own personal classroom - no school invite needed."
                    : staffMode === "forgot-request"
                    ? "Enter your account email and we'll send you a reset code."
                    : `Enter the code sent to ${resetEmail} and choose a new password.`
                  : studentStep === "code"
                  ? `Enter the 6-digit code sent to ${studentEmail.trim()}.`
                  : "Choose your account."}
              </Text>
            </View>

            {resetMessage && isLandingState && authTab === "staff" ? (
              <View style={[styles.successRow, { backgroundColor: colors.accentSoft, borderColor: colors.accentSoftAlt }]}>
                <Ionicons name="checkmark-circle" size={16} color={colors.accent} />
                <Text style={[styles.successText, { color: colors.accent }]}>{resetMessage}</Text>
              </View>
            ) : null}

            {showToggle ? renderAuthToggle() : null}

            <Animated.View style={{ opacity: formOpacity, transform: [{ translateX: formTranslate }] }}>
              {authTab === "staff" ? (
                <>
                  {staffMode === "login" ? (
                    <View style={styles.loginFormContainer}>
                      <Text style={[styles.inputLabel, { color: colors.textPrimary }]}>Email</Text>
                      <View
                        style={[
                          styles.inputRow,
                          {
                            backgroundColor: colors.surface,
                            borderColor: loginV.error("email") ? colors.danger : emailFocused ? colors.accent : colors.border,
                          },
                        ]}
                      >
                        <TextInput
                          style={[styles.input, { color: colors.textPrimary }]}
                          placeholder="you@schoolname.com"
                          placeholderTextColor={colors.textMuted}
                          autoCapitalize="none"
                          autoCorrect={false}
                          autoComplete="email"
                          keyboardType="email-address"
                          maxLength={254}
                          value={email}
                          onChangeText={setEmail}
                          onFocus={() => setEmailFocused(true)}
                          onBlur={() => {
                            setEmailFocused(false);
                            loginV.blur("email");
                          }}
                        />
                        {email.length > 0 && (
                          <Pressable onPress={() => setEmail("")} hitSlop={8} style={styles.clearButton}>
                            <Ionicons name="close-circle" size={18} color={colors.textMuted} />
                          </Pressable>
                        )}
                      </View>
                      <FieldError message={loginV.error("email")} />

                      <Text style={[styles.inputLabel, { color: colors.textPrimary }]}>Password</Text>
                      <View
                        style={[
                          styles.inputRow,
                          {
                            backgroundColor: colors.surface,
                            borderColor: loginV.error("password") ? colors.danger : passwordFocused ? colors.accent : colors.border,
                          },
                        ]}
                      >
                        <TextInput
                          style={[styles.input, { color: colors.textPrimary }]}
                          placeholder="Your password"
                          placeholderTextColor={colors.textMuted}
                          secureTextEntry={!showPassword}
                          autoCapitalize="none"
                          autoCorrect={false}
                          autoComplete="current-password"
                          maxLength={128}
                          value={password}
                          onChangeText={setPassword}
                          onFocus={() => setPasswordFocused(true)}
                          onBlur={() => {
                            setPasswordFocused(false);
                            loginV.blur("password");
                          }}
                        />
                        <Pressable
                          style={({ pressed }) => [styles.eyeButton, pressed && { opacity: pressedOpacity }]}
                          onPress={() => setShowPassword((v) => !v)}
                          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                          accessibilityLabel={showPassword ? "Hide password" : "Show password"}
                          accessibilityRole="button"
                        >
                          <Ionicons name={showPassword ? "eye-off-outline" : "eye-outline"} size={20} color={colors.textMuted} />
                        </Pressable>
                      </View>
                      <FieldError message={loginV.error("password")} />

                      <Pressable hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }} onPress={() => { clearError(); setStaffMode("forgot-request"); }} style={styles.forgotPasswordButton}>
                        <Text style={[styles.forgotPasswordText, { color: colors.accent }]}>Forgot password?</Text>
                      </Pressable>

                      <Pressable hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }} onPress={() => { clearError(); setStaffMode("signup"); }} style={styles.forgotPasswordButton}>
                        <Text style={[styles.forgotPasswordText, { color: colors.accent }]}>New teacher? Create your own workspace</Text>
                      </Pressable>

                      {__DEV__ ? (
                        <View style={styles.quickLoginSection}>
                          <View style={styles.quickLoginHeaderRow}>
                            <View style={[styles.quickLoginDivider, { backgroundColor: colors.border }]} />
                            <Text style={[styles.quickLoginLabel, { color: colors.textMuted }]}>Quick login · dev only</Text>
                            <View style={[styles.quickLoginDivider, { backgroundColor: colors.border }]} />
                          </View>
                          <View style={styles.quickLoginGrid}>
                            {DEV_QUICK_LOGIN_ACCOUNTS.map((account) => (
                              <Pressable
                                key={account.email}
                                onPress={() => handleQuickLogin(account.email, account.password)}
                                disabled={isLoading}
                                style={({ pressed }) => [
                                  styles.quickLoginCard,
                                  { backgroundColor: colors.surface, borderWidth: 0 },
                                  cardShadow,
                                  pressed && { opacity: pressedOpacity },
                                ]}
                                accessibilityRole="button"
                              >
                                <View style={[styles.quickLoginIcon, { backgroundColor: colors.accentSoft }]}>
                                  <Ionicons name={account.icon} size={18} color={colors.accent} />
                                </View>
                                <Text style={[styles.quickLoginTitle, { color: colors.textPrimary }]}>{account.label}</Text>
                                <Text style={[styles.quickLoginEmail, { color: colors.textMuted }]} numberOfLines={1}>
                                  {account.email}
                                </Text>
                              </Pressable>
                            ))}
                          </View>
                        </View>
                      ) : null}
                    </View>
                  ) : null}

                  {staffMode === "forgot-request" ? (
                    <View style={[styles.formContainer, styles.authCard, { backgroundColor: colors.surface }]}>
                      <Text style={[styles.inputLabel, { color: colors.textPrimary }]}>Email</Text>
                      <View style={[styles.inputRow, { backgroundColor: colors.surface, borderColor: resetRequestV.error("resetEmail") ? colors.danger : colors.border }]}>
                        <Ionicons name="mail-outline" size={20} color={colors.accent} style={styles.inputIcon} />
                        <TextInput
                          style={[styles.input, { color: colors.textPrimary }]}
                          placeholder="Enter your account email"
                          placeholderTextColor={colors.textMuted}
                          autoCapitalize="none"
                          autoCorrect={false}
                          autoComplete="email"
                          keyboardType="email-address"
                          maxLength={254}
                          value={resetEmail}
                          onChangeText={setResetEmail}
                          onBlur={() => resetRequestV.blur("resetEmail")}
                        />
                      </View>
                      <FieldError message={resetRequestV.error("resetEmail")} />

                      {resetError ? (
                        <View style={styles.errorRow}>
                          <Ionicons name="alert-circle" size={16} color={colors.danger} />
                          <Text style={[styles.errorText, { color: colors.danger }]}>{resetError}</Text>
                        </View>
                      ) : null}

                      <Pressable
                        onPress={handleRequestReset}
                        disabled={isResetLoading}
                        accessibilityRole="button"
                        style={[styles.saveButton, { backgroundColor: colors.accent }, isResetLoading && styles.buttonDisabled]}
                      >
                        {isResetLoading ? (
                          <ActivityIndicator color={colors.accentOn} />
                        ) : (
                          <Text style={[styles.saveButtonText, { color: colors.accentOn }]}>Send reset code</Text>
                        )}
                      </Pressable>
                    </View>
                  ) : null}

                  {staffMode === "forgot-reset" ? (
                    <View style={[styles.formContainer, styles.authCard, { backgroundColor: colors.surface }]}>
                      <Text style={[styles.inputLabel, { color: colors.textPrimary }]}>Reset code</Text>
                      <View style={[styles.inputRow, { backgroundColor: colors.surface, borderColor: resetCodeV.error("resetCode") ? colors.danger : colors.border }]}>
                        <Ionicons name="key-outline" size={20} color={colors.accent} style={styles.inputIcon} />
                        <TextInput
                          style={[styles.input, { color: colors.textPrimary }]}
                          placeholder="6-digit code"
                          placeholderTextColor={colors.textMuted}
                          keyboardType="number-pad"
                          autoComplete="one-time-code"
                          maxLength={6}
                          value={resetCode}
                          onChangeText={(v) => setResetCode(v.replace(/\D/g, ""))}
                          onBlur={() => resetCodeV.blur("resetCode")}
                        />
                      </View>
                      <FieldError message={resetCodeV.error("resetCode")} />

                      <Text style={[styles.inputLabel, { color: colors.textPrimary }]}>New password</Text>
                      <View style={[styles.inputRow, { backgroundColor: colors.surface, borderColor: resetV.error("newPassword") ? colors.danger : colors.border }]}>
                        <Ionicons name="lock-closed-outline" size={20} color={colors.accent} style={styles.inputIcon} />
                        <TextInput
                          style={[styles.input, { color: colors.textPrimary }]}
                          placeholder="8-64 characters, letters and numbers"
                          placeholderTextColor={colors.textMuted}
                          secureTextEntry={!showNewPassword}
                          autoCapitalize="none"
                          autoCorrect={false}
                          autoComplete="new-password"
                          maxLength={64}
                          value={newPassword}
                          onChangeText={setNewPassword}
                          onBlur={() => resetV.blur("newPassword")}
                        />
                        <Pressable
                          style={({ pressed }) => [styles.eyeButton, pressed && { opacity: pressedOpacity }]}
                          onPress={() => setShowNewPassword((v) => !v)}
                          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                          accessibilityLabel={showNewPassword ? "Hide password" : "Show password"}
                          accessibilityRole="button"
                        >
                          <Ionicons name={showNewPassword ? "eye-off-outline" : "eye-outline"} size={20} color={colors.textMuted} />
                        </Pressable>
                      </View>
                      <PasswordChecklist password={newPassword} colors={colors} />
                      <FieldError message={resetV.error("newPassword")} />

                      {resetError ? (
                        <View style={styles.errorRow}>
                          <Ionicons name="alert-circle" size={16} color={colors.danger} />
                          <Text style={[styles.errorText, { color: colors.danger }]}>{resetError}</Text>
                        </View>
                      ) : null}

                      <Pressable
                        onPress={handleResetPassword}
                        disabled={isResetLoading}
                        accessibilityRole="button"
                        style={[styles.saveButton, { backgroundColor: colors.accent }, isResetLoading && styles.buttonDisabled]}
                      >
                        {isResetLoading ? (
                          <ActivityIndicator color={colors.accentOn} />
                        ) : (
                          <Text style={[styles.saveButtonText, { color: colors.accentOn }]}>Update password</Text>
                        )}
                      </Pressable>

                      {__DEV__ && devResetOtp ? (
                        <Text style={[styles.devDividerText, { color: colors.textMuted, marginTop: 12 }]}>
                          DEV ONLY - code is {devResetOtp}
                        </Text>
                      ) : null}
                    </View>
                  ) : null}

                  {staffMode === "signup" && signupStep === "code" ? (
                    <View style={[styles.formContainer, styles.authCard, { backgroundColor: colors.surface }]}>
                      <Text style={[styles.inputLabel, { color: colors.textPrimary }]}>Verification code</Text>
                      <View style={[styles.inputRow, { backgroundColor: colors.surface, borderColor: signupCodeV.error("signupCode") ? colors.danger : colors.border }]}>
                        <Ionicons name="keypad-outline" size={20} color={colors.accent} style={styles.inputIcon} />
                        <TextInput
                          style={[styles.input, { color: colors.textPrimary, letterSpacing: 6 }]}
                          placeholder="000000"
                          placeholderTextColor={colors.textMuted}
                          keyboardType="number-pad"
                          autoComplete="one-time-code"
                          maxLength={CODE_LENGTH}
                          value={signupCode}
                          onChangeText={(v) => setSignupCode(v.replace(/[^0-9]/g, ""))}
                          onBlur={() => signupCodeV.blur("signupCode")}
                        />
                      </View>
                      <FieldError message={signupCodeV.error("signupCode")} />

                      {/* Deliberately shown to everyone, not just accounts that already
                          exist - the request-otp response can't reveal that without
                          letting this screen be used to check who's registered (see
                          backend/src/routes/auth-signup.ts). A code that never arrives
                          is the one symptom an existing account actually has here. */}
                      <View style={styles.signupCodeHintRow}>
                        <Ionicons name="information-circle-outline" size={14} color={colors.textMuted} />
                        <Text style={[styles.signupCodeHintText, { color: colors.textMuted }]}>
                          Already have an account with this email? We've sent a sign-in reminder there instead of a code - check your inbox.
                        </Text>
                      </View>

                      {error ? (
                        <View style={styles.errorRow}>
                          <Ionicons name="alert-circle" size={16} color={colors.danger} />
                          <Text style={[styles.errorText, { color: colors.danger }]}>{error}</Text>
                        </View>
                      ) : null}

                      <Pressable
                        onPress={handleVerifySignup}
                        disabled={isLoading}
                        accessibilityRole="button"
                        style={[styles.saveButton, { backgroundColor: colors.accent }, isLoading && styles.buttonDisabled]}
                      >
                        {isLoading ? (
                          <ActivityIndicator color={colors.accentOn} />
                        ) : (
                          <Text style={[styles.saveButtonText, { color: colors.accentOn }]}>Verify and create workspace</Text>
                        )}
                      </Pressable>

                      <Text style={[styles.resendHint, { color: colors.textMuted }]}>
                        {signupResent ? "A new code was sent - older codes no longer work. " : `We sent a code to ${signupEmail.trim()}. `}
                        It can take a minute; check your spam or promotions folder too.
                      </Text>
                      <Pressable onPress={handleSignup} disabled={isLoading || resendCooldown > 0} hitSlop={8} style={styles.resendButton}>
                        <Text style={[styles.resendText, { color: resendCooldown > 0 ? colors.textMuted : colors.accent }]}>
                          {resendCooldown > 0 ? `Resend code in ${resendCooldown}s` : "Resend code"}
                        </Text>
                      </Pressable>
                      <Pressable onPress={() => setSignupStep("form")} hitSlop={8} style={styles.resendButton}>
                        <Text style={[styles.resendText, { color: colors.textMuted }]}>Change email</Text>
                      </Pressable>
                      {__DEV__ && signupDevOtp ? (
                        <Pressable onPress={() => setSignupCode(signupDevOtp)} style={[styles.devChip, { backgroundColor: colors.accentSoft, borderColor: colors.accentSoftAlt }]}>
                          <Ionicons name="flask-outline" size={14} color={colors.accent} />
                          <Text style={[styles.devChipText, { color: colors.accent }]}>DEV code: {signupDevOtp}. Tap to fill.</Text>
                        </Pressable>
                      ) : null}
                    </View>
                  ) : null}

                  {staffMode === "signup" && signupStep === "form" ? (
                    <View style={[styles.formContainer, styles.authCard, { backgroundColor: colors.surface }]}>
                      <Text style={[styles.inputLabel, { color: colors.textPrimary }]}>Full name</Text>
                      <View style={[styles.inputRow, { backgroundColor: colors.surface, borderColor: signupV.error("signupFullName") ? colors.danger : colors.border }]}>
                        <Ionicons name="person-outline" size={20} color={colors.accent} style={styles.inputIcon} />
                        <TextInput
                          style={[styles.input, { color: colors.textPrimary }]}
                          placeholder="Your full name"
                          placeholderTextColor={colors.textMuted}
                          autoCapitalize="words"
                          autoComplete="name"
                          maxLength={80}
                          value={signupFullName}
                          onChangeText={setSignupFullName}
                          onBlur={() => signupV.blur("signupFullName")}
                        />
                      </View>
                      <FieldError message={signupV.error("signupFullName")} />

                      <Text style={[styles.inputLabel, { color: colors.textPrimary }]}>Email</Text>
                      <View style={[styles.inputRow, { backgroundColor: colors.surface, borderColor: signupV.error("signupEmail") ? colors.danger : colors.border }]}>
                        <Ionicons name="mail-outline" size={20} color={colors.accent} style={styles.inputIcon} />
                        <TextInput
                          style={[styles.input, { color: colors.textPrimary }]}
                          placeholder="you@example.com"
                          placeholderTextColor={colors.textMuted}
                          autoCapitalize="none"
                          autoCorrect={false}
                          autoComplete="email"
                          keyboardType="email-address"
                          maxLength={254}
                          value={signupEmail}
                          onChangeText={setSignupEmail}
                          onBlur={() => signupV.blur("signupEmail")}
                        />
                      </View>
                      <FieldError message={signupV.error("signupEmail")} />

                      <Text style={[styles.inputLabel, { color: colors.textPrimary }]}>Password</Text>
                      <View style={[styles.inputRow, { backgroundColor: colors.surface, borderColor: signupV.error("signupPassword") ? colors.danger : colors.border }]}>
                        <Ionicons name="lock-closed-outline" size={20} color={colors.accent} style={styles.inputIcon} />
                        <TextInput
                          style={[styles.input, { color: colors.textPrimary }]}
                          placeholder="8-64 characters, letters and numbers"
                          placeholderTextColor={colors.textMuted}
                          secureTextEntry={!showSignupPassword}
                          autoCapitalize="none"
                          autoCorrect={false}
                          autoComplete="new-password"
                          maxLength={64}
                          value={signupPassword}
                          onChangeText={setSignupPassword}
                          onBlur={() => signupV.blur("signupPassword")}
                        />
                        <Pressable
                          style={({ pressed }) => [styles.eyeButton, pressed && { opacity: pressedOpacity }]}
                          onPress={() => setShowSignupPassword((v) => !v)}
                          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                          accessibilityLabel={showSignupPassword ? "Hide password" : "Show password"}
                          accessibilityRole="button"
                        >
                          <Ionicons name={showSignupPassword ? "eye-off-outline" : "eye-outline"} size={20} color={colors.textMuted} />
                        </Pressable>
                      </View>
                      <PasswordChecklist password={signupPassword} colors={colors} />
                      <FieldError message={signupV.error("signupPassword")} />

                      <Text style={[styles.inputLabel, { color: colors.textPrimary }]}>Workspace name (optional)</Text>
                      <View style={[styles.inputRow, { backgroundColor: colors.surface, borderColor: signupV.error("signupWorkspaceName") ? colors.danger : colors.border }]}>
                        <Ionicons name="home-outline" size={20} color={colors.accent} style={styles.inputIcon} />
                        <TextInput
                          style={[styles.input, { color: colors.textPrimary }]}
                          placeholder={signupFullName ? `${signupFullName}'s Classroom` : "e.g. My Classroom"}
                          placeholderTextColor={colors.textMuted}
                          maxLength={60}
                          value={signupWorkspaceName}
                          onChangeText={setSignupWorkspaceName}
                          onBlur={() => signupV.blur("signupWorkspaceName")}
                        />
                      </View>
                      <FieldError message={signupV.error("signupWorkspaceName")} />

                      <Text style={[styles.inputLabel, { color: colors.textPrimary }]}>Board</Text>
                      <View style={styles.quickLoginGrid}>
                        {BOARDS.map((b) => {
                          const active = signupBoard === b;
                          return (
                            <Pressable
                              key={b}
                              onPress={() => {
                                setSignupBoard(b);
                                setBoardConfirmed(false);
                              }}
                              style={[
                                styles.quickLoginIcon,
                                {
                                  width: undefined,
                                  paddingHorizontal: 16,
                                  backgroundColor: active ? colors.accent : colors.surfaceAccent,
                                },
                              ]}
                              accessibilityRole="button"
                            >
                              <Text style={{ color: active ? colors.accentOn : colors.textPrimary, fontWeight: "700" }}>{b}</Text>
                            </Pressable>
                          );
                        })}
                      </View>

                      <Pressable
                        onPress={() => {
                          setBoardConfirmed((v) => !v);
                          setBoardError(false);
                        }}
                        style={[styles.errorRow, { marginTop: 14 }]}
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked: boardConfirmed }}
                      >
                        <Ionicons
                          name={boardConfirmed ? "checkbox" : "square-outline"}
                          size={20}
                          color={boardConfirmed ? colors.accent : colors.textMuted}
                        />
                        <Text style={[styles.errorText, { color: colors.textPrimary }]}>
                          I understand the board ({signupBoard}) is permanent and can't be changed later.
                        </Text>
                      </Pressable>
                      <FieldError message={boardError && !boardConfirmed ? "Please confirm the board to continue" : null} />

                      {error ? (
                        <View style={styles.errorRow}>
                          <Ionicons name="alert-circle" size={16} color={colors.danger} />
                          <Text style={[styles.errorText, { color: colors.danger }]}>{error}</Text>
                        </View>
                      ) : null}

                      <Pressable
                        onPress={handleSignup}
                        disabled={isLoading}
                        accessibilityRole="button"
                        style={[styles.saveButton, { backgroundColor: colors.accent }, isLoading && styles.buttonDisabled]}
                      >
                        {isLoading ? (
                          <ActivityIndicator color={colors.accentOn} />
                        ) : (
                          <Text style={[styles.saveButtonText, { color: colors.accentOn }]}>Send verification code</Text>
                        )}
                      </Pressable>
                    </View>
                  ) : null}
                </>
              ) : (
                <>
                  {studentStep === "email" ? (
                    <View style={styles.form}>
                      <Text style={[styles.inputLabel, { color: colors.textPrimary }]}>Email</Text>
                      <View style={[styles.inputRow, { backgroundColor: colors.surface, borderColor: studentEmailV.error("studentEmail") ? colors.danger : colors.border }]}>
                        <Ionicons name="mail-outline" size={20} color={colors.accent} style={styles.inputIcon} />
                        <TextInput
                          style={[styles.input, { color: colors.textPrimary }]}
                          placeholder="you@example.com"
                          placeholderTextColor={colors.textMuted}
                          autoCapitalize="none"
                          autoCorrect={false}
                          autoComplete="email"
                          keyboardType="email-address"
                          maxLength={254}
                          value={studentEmail}
                          onChangeText={setStudentEmail}
                          onBlur={() => studentEmailV.blur("studentEmail")}
                        />
                        {studentEmail ? <Pressable onPress={() => setStudentEmail("")} hitSlop={8}><Ionicons name="close-circle" size={18} color={colors.textMuted} /></Pressable> : null}
                      </View>
                      <FieldError message={studentEmailV.error("studentEmail")} />
                    </View>
                  ) : null}

                  {studentStep === "code" ? (
                    <View style={styles.form}>
                      <View style={styles.codeRow}>
                        {digits.map((digit, index) => (
                          <TextInput
                            key={index}
                            ref={(ref) => { codeInputs.current[index] = ref; }}
                            style={[styles.codeBox, { color: colors.textPrimary, backgroundColor: colors.surface, borderColor: digit ? colors.accent : colors.border }]}
                            keyboardType="number-pad"
                            maxLength={1}
                            value={digit}
                            onChangeText={(value) => handleDigitChange(index, value)}
                            onKeyPress={({ nativeEvent }) => handleDigitKeyPress(index, nativeEvent.key)}
                          />
                        ))}
                      </View>
                      <Pressable onPress={handleRequestOtp} disabled={resendCooldown > 0} hitSlop={8} style={styles.resendButton}>
                        <Text style={[styles.resendText, { color: resendCooldown ? colors.textMuted : colors.accent }]}>{resendCooldown ? `Resend code in ${resendCooldown}s` : "Resend code"}</Text>
                      </Pressable>
                      <Pressable onPress={backToStudentEmail} hitSlop={8} style={styles.resendButton}>
                        <Text style={[styles.resendText, { color: colors.textMuted }]}>Use a different email</Text>
                      </Pressable>
                      {__DEV__ && devOtp ? <Pressable onPress={() => setDigits(devOtp.split(""))} style={[styles.devChip, { backgroundColor: colors.accentSoft, borderColor: colors.accentSoftAlt }]}><Ionicons name="flask-outline" size={14} color={colors.accent} /><Text style={[styles.devChipText, { color: colors.accent }]}>DEV code: {devOtp}. Tap to fill.</Text></Pressable> : null}
                    </View>
                  ) : null}

                  {studentStep === "select" ? (
                    <View style={styles.form}>
                      {candidates.map((student) => (
                        <Pressable key={student.id} onPress={() => selectStudent(student.id)} disabled={isLoading} style={({ pressed }) => [styles.studentRow, { backgroundColor: colors.surface }, softCardShadow, pressed && { opacity: PRESSED_OPACITY }]}>
                          <StudentAvatar
                            studentId={student.id}
                            picture={student}
                            size={44}
                            photoUrl={pickerToken ? api.studentPickerPhotoUrl(pickerToken, student.id) : null}
                            style={styles.studentAvatar}
                          />
                          <Text style={[styles.studentName, { color: colors.textPrimary }]}>{capitalizeFirst(student.fullName)}</Text>
                          <Ionicons name="chevron-forward" size={18} color={colors.accent} />
                        </Pressable>
                      ))}
                      {isLoading ? <ActivityIndicator color={colors.accent} style={styles.loading} /> : null}
                    </View>
                  ) : null}
                </>
              )}
            </Animated.View>
          </Animated.View>
        </ScrollView>

        {footerButton ? (
          <View style={[styles.stickyFooter, { backgroundColor: colors.background, borderTopColor: colors.border }]}>
            {/* Here so a failed sign-in is seen without scrolling, next to the button that was pressed. */}
            {error ? (
              <View style={styles.footerError}>
                <ErrorMessage message={error} />
              </View>
            ) : null}
            <Animated.View style={{ transform: [{ scale: buttonScale }] }}>
              <Pressable
                onPressIn={handlePressIn}
                onPressOut={handlePressOut}
                onPress={footerButton.onPress}
                disabled={isLoading || footerButton.disabled}
                accessibilityRole="button"
                style={[
                  styles.saveButton,
                  styles.stickyFooterButton,
                  { backgroundColor: colors.accent },
                  (isLoading || footerButton.disabled) && styles.buttonDisabled,
                ]}
              >
                {isLoading ? (
                  <ActivityIndicator color={colors.accentOn} />
                ) : (
                  <View style={styles.continueLabel}><Text style={[styles.saveButtonText, { color: colors.accentOn }]}>{footerButton.label}</Text><Ionicons name="arrow-forward" size={20} color={colors.accentOn} /></View>
                )}
              </Pressable>
            </Animated.View>
          </View>
        ) : null}
      </KeyboardAvoidingView>
    </Screen>
  );
}

function ErrorMessage({ message }: { message: string | null }) {
  if (!message) return null;
  return <View style={styles.errorRow}><Ionicons name="alert-circle" size={16} color={lightColors.danger} /><Text style={[styles.errorText, { color: lightColors.danger }]}>{message}</Text></View>;
}

const styles = StyleSheet.create({
  keyboardAvoidingView: { flex: 1 },
  scrollArea: { flex: 1 },
  container: { flexGrow: 1, paddingHorizontal: 24, paddingTop: 10, paddingBottom: 14 },
  stickyFooter: {
    paddingHorizontal: 24,
    paddingTop: 8,
    paddingBottom: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  stickyFooterButton: { marginTop: 0 },
  // errorRow already brings the space above; this is the space before the button.
  footerError: { marginTop: -10, marginBottom: 8 },
  simpleHeader: {
    marginBottom: 22,
  },
  simpleHeaderTop: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 18,
  },
  loginHero: {
    alignItems: "center",
    marginBottom: 16,
  },
  loginLogo: {
    width: 132,
    height: 40,
  },
  loginArtworkSmall: {
    width: 150,
    height: 108,
    marginTop: 8,
  },
  simplePill: {
    fontFamily: typography.bold,
    fontSize: 11,
    letterSpacing: 0.6,
    textTransform: "uppercase",
  },
  backButton: {
    width: 42,
    height: 42,
    borderRadius: 15,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  successRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    marginBottom: 16,
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  successText: {
    fontSize: 12,
    fontWeight: "600",
    flex: 1,
  },
  mainTitle: {
    fontFamily: typography.bold,
    fontSize: 30,
    lineHeight: 35,
    letterSpacing: -0.7,
  },
  loginTitleSmall: {
    textAlign: "center",
    fontSize: 22,
    lineHeight: 27,
  },
  subTitle: {
    fontFamily: typography.semiBold,
    fontSize: 13,
    marginTop: 8,
    lineHeight: 20,
    maxWidth: 320,
  },
  loginSubtitle: {
    maxWidth: undefined,
    textAlign: "center",
    fontSize: 14,
    lineHeight: 21,
    marginTop: 6,
  },
  authCard: {
    ...softCardShadow,
    borderRadius: 24,
    padding: 16,
  },
  formContainer: {
    marginBottom: 20,
  },
  loginFormContainer: {
    marginBottom: 20,
  },
  authToggle: {
    height: 56,
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 28,
    padding: 5,
    marginBottom: 14,
  },
  authToggleIndicator: {
    position: "absolute",
    left: 5,
    top: 5,
    bottom: 5,
    borderRadius: 24,
    shadowColor: "#7C005A",
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.08,
    shadowRadius: 8,
    elevation: 2,
  },
  authToggleActiveText: { fontFamily: typography.bold, fontSize: 14 },
  authToggleOption: {
    flex: 1,
    height: "100%",
    alignItems: "center",
    justifyContent: "center",
  },
  authToggleText: { fontFamily: typography.semiBold, fontSize: 14 },
  inputLabel: {
    fontFamily: typography.semiBold,
    fontSize: 13,
    marginBottom: 7,
    marginTop: 13,
  },
  inputRow: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderRadius: 13,
    paddingHorizontal: 15,
    height: 58,
  },
  inputIcon: {
    marginRight: 10,
  },
  input: {
    flex: 1,
    fontFamily: typography.fontFamily,
    fontSize: 14,
    height: "100%",
    paddingVertical: 0,
  },
  clearButton: {
    padding: 4,
  },
  eyeButton: {
    padding: 4,
  },
  errorRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 10,
  },
  errorText: {
    flex: 1,
    fontFamily: typography.semiBold,
    fontSize: 12,
  },
  saveButton: {
    borderRadius: 14,
    height: 58,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 28,
    shadowColor: "#7C005A",
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.18,
    shadowRadius: 18,
    elevation: 5,
  },
  buttonDisabled: {
    opacity: 0.6,
  },
  saveButtonText: {
    fontFamily: typography.bold,
    fontSize: 15,
  },
  continueLabel: { flexDirection: "row", alignItems: "center", gap: 10 },
  forgotPasswordButton: { alignSelf: "flex-end", marginTop: 12 },
  forgotPasswordText: {
    fontFamily: typography.semiBold,
    fontSize: 13,
    textAlign: "center",
    marginTop: 0,
  },
  devDividerText: {
    fontFamily: typography.semiBold,
    fontSize: 10,
    letterSpacing: 0.5,
  },
  signupCodeHintRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 6,
    marginTop: 10,
  },
  signupCodeHintText: {
    flex: 1,
    fontFamily: typography.medium,
    fontSize: 12,
    lineHeight: 17,
  },
  quickLoginSection: {
    marginTop: 28,
    gap: 14,
  },
  quickLoginHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  quickLoginDivider: {
    flex: 1,
    height: 1,
  },
  quickLoginLabel: {
    fontFamily: typography.semiBold,
    fontSize: 11,
    letterSpacing: 0.5,
    textTransform: "uppercase",
  },
  quickLoginGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 12,
  },
  quickLoginCard: {
    ...softCardShadow,
    // Two to a row, so the email stays readable.
    flexBasis: "46%",
    flexGrow: 1,
    borderRadius: 18,
    padding: 14,
    gap: 6,
    alignItems: "flex-start",
  },
  quickLoginIcon: {
    width: 34,
    height: 34,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 2,
  },
  quickLoginTitle: {
    fontFamily: typography.bold,
    fontSize: 14,
  },
  quickLoginEmail: {
    fontFamily: typography.fontFamily,
    fontSize: 11,
  },
  hero: { alignItems: "center", justifyContent: "center", minHeight: 42 },
  logo: { width: 118, height: 36 },
  artwork: { alignSelf: "center", width: 230, height: 156, marginTop: 12, marginBottom: 4 },
  heading: { marginTop: 26, marginBottom: 18 },
  title: { fontFamily: typography.bold, fontSize: 30, lineHeight: 36, letterSpacing: -0.7, textAlign: "center" },
  description: { fontFamily: typography.semiBold, fontSize: 14, lineHeight: 21, textAlign: "center", marginTop: 6 },
  form: { marginTop: 14 },
  codeRow: { flexDirection: "row", justifyContent: "space-between", gap: 7 },
  codeBox: { flex: 1, maxWidth: 48, height: 58, borderRadius: 13, borderWidth: 1.5, textAlign: "center", fontFamily: typography.bold, fontSize: 20 },
  resendButton: { alignSelf: "center", marginTop: 16 },
  resendText: { fontFamily: typography.semiBold, fontSize: 13 },
  resendHint: { fontSize: 12, lineHeight: 17, textAlign: "center", marginTop: 12 },
  devChip: { alignSelf: "center", flexDirection: "row", alignItems: "center", gap: 6, marginTop: 18, borderWidth: 1, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 8 },
  devChipText: { fontFamily: typography.semiBold, fontSize: 11 },
  studentRow: { minHeight: 76, flexDirection: "row", alignItems: "center", borderRadius: 16, paddingHorizontal: 14, marginBottom: 10 },
  studentAvatar: { marginRight: 12 },
  studentName: { flex: 1, fontFamily: typography.semiBold, fontSize: 15 },
  loading: { marginTop: 12 },
});
