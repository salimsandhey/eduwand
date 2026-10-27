import { useEffect, useRef, useState } from "react";
import { View, type ViewInstance } from "react-native";
import { StatusBar } from "expo-status-bar";
import { BlurTargetView } from "expo-blur";
import { useFonts } from "expo-font";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { AuthProvider, useAuth } from "./src/context/AuthContext";
import { SplashDoneProvider } from "./src/context/SplashContext";
import { ThemeProvider, useTheme } from "./src/theme/ThemeContext";
import { AiAssistantGlowProvider } from "./src/context/AiAssistantGlowContext";
import { AuthScreen } from "./src/screens/auth/AuthScreen";
import { AppNavigator } from "./src/navigation/AppNavigator";
import { applyGlobalTypography } from "./src/theme/globalTypography";
import { AnimatedSplashScreen } from "./src/components/AnimatedSplashScreen";
import { AiAssistantGlowOverlay } from "./src/components/ai/AiAssistantGlowOverlay";
import { AiGeneratingOverlay } from "./src/components/ai/AiGeneratingOverlay";
import { WelcomeMascotProvider, useWelcomeMascot } from "./src/context/WelcomeMascotContext";
import { MascotWelcomeOverlay } from "./src/components/MascotWelcomeOverlay";
import { OfflineBanner } from "./src/components/OfflineBanner";
import { ToastProvider } from "./src/context/ToastContext";
import { ToastHost } from "./src/components/ToastHost";
import { ConnectivityToasts } from "./src/components/ConnectivityToasts";
import { lockPortrait } from "./src/utils/safeOrientation";
import { ErrorBoundary } from "./src/components/ErrorBoundary";
import { initErrorReporting } from "./src/lib/errorReporting";
import { isIntroSeen, loadIntroSeen, markIntroSeen } from "./src/utils/introState";

applyGlobalTypography();
initErrorReporting();

function Root() {
  const { user, isRestoring, markMascotWelcomeSeen } = useAuth();
  const { mode } = useTheme();
  const [splashDone, setSplashDone] = useState(false);
  // Whether this phone has opened the app before (decides full intro vs quick splash, and whether the
  // login cat starts asleep). Loaded first so nothing flashes the wrong version.
  const [introLoaded, setIntroLoaded] = useState(false);
  useEffect(() => {
    loadIntroSeen().finally(() => setIntroLoaded(true));
  }, []);
  const { startWelcome, welcomeCount, isMascotDocked } = useWelcomeMascot();
  const blurTargetRef = useRef<ViewInstance>(null);

  useEffect(() => {
    lockPortrait();
  }, []);

  // Only ever for a genuinely new registration, and only the once - gated on
  // the server-persisted hasSeenMascotWelcome (false only for an account that
  // was just created; every pre-existing account defaults to true). The ref
  // is just a same-session dedup so a re-render before the flag round-trips
  // back from the server can't fire this twice.
  const welcomedUserIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!user) {
      welcomedUserIdRef.current = null;
      return;
    }
    // Students have no AI assistant, so no mascot intro either.
    if (user.role === "student") return;
    if (user.hasSeenMascotWelcome) return;
    if (splashDone && welcomedUserIdRef.current !== user.id) {
      welcomedUserIdRef.current = user.id;
      startWelcome();
    }
  }, [splashDone, user, startWelcome]);

  // The mascot docking near the AI button is the sequence's true end -
  // persist it right then so the animation can never replay, even if the
  // app is killed before the user navigates anywhere else.
  useEffect(() => {
    if (isMascotDocked && user && !user.hasSeenMascotWelcome) {
      markMascotWelcomeSeen();
    }
  }, [isMascotDocked, user, markMascotWelcomeSeen]);

  return (
    <SplashDoneProvider done={splashDone}>
      {/* The AI generating overlay blurs this (Android only blurs a BlurTargetView). */}
      <BlurTargetView ref={blurTargetRef} style={{ flex: 1 }}>
        {!isRestoring && introLoaded && (user ? <AppNavigator /> : <AuthScreen />)}
      </BlurTargetView>
      {!splashDone && (
        <AnimatedSplashScreen
          ready={!isRestoring && introLoaded}
          returning={introLoaded ? isIntroSeen() : undefined}
          onFinish={() => {
            markIntroSeen();
            setSplashDone(true);
          }}
        />
      )}
      {splashDone && !!user && user.role !== "student" && <MascotWelcomeOverlay key={welcomeCount} />}
      <AiGeneratingOverlay blurTarget={blurTargetRef} />
      <AiAssistantGlowOverlay />
      {splashDone && <OfflineBanner />}
      {splashDone && <ConnectivityToasts />}
      {/* Last, so a toast draws over every other overlay. */}
      <ToastHost />
      <StatusBar style={mode === "dark" ? "light" : "dark"} />
    </SplashDoneProvider>
  );
}

export default function App() {
  const [fontsLoaded] = useFonts({
    "Poppins-Regular": require("./assets/fonts/Poppins-Regular.ttf"),
    "Poppins-Medium": require("./assets/fonts/Poppins-Medium.ttf"),
    "Poppins-SemiBold": require("./assets/fonts/Poppins-SemiBold.ttf"),
    "Poppins-Bold": require("./assets/fonts/Poppins-Bold.ttf"),
  });

  // Fonts load in well under a frame; the native splash (app.json) stays up
  // and nothing paints here, so there's no bare/spinner flash before the
  // animated splash takes over.
  if (!fontsLoaded) {
    return null;
  }

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <ErrorBoundary where="app-root" fullScreen>
      <SafeAreaProvider>
        <ThemeProvider>
          <ToastProvider>
          <AuthProvider>
            <WelcomeMascotProvider>
              <AiAssistantGlowProvider>
                <Root />
              </AiAssistantGlowProvider>
            </WelcomeMascotProvider>
          </AuthProvider>
          </ToastProvider>
        </ThemeProvider>
      </SafeAreaProvider>
      </ErrorBoundary>
    </GestureHandlerRootView>
  );
}

