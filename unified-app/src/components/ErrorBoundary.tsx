import { Component, type ErrorInfo, type ReactNode } from "react";
import { View, Text, Pressable, StyleSheet } from "react-native";
import { reportError } from "../lib/errorReporting";

interface Props {
  children: ReactNode;
  // Names the screen in the error report, e.g. "lesson-plan".
  where: string;
  // Replaces the default message, e.g. one with a "generate again" action.
  fallback?: (reset: () => void) => ReactNode;
  // Wrapped around a whole app (true) the fallback fills the screen; around part of one it sits inline.
  fullScreen?: boolean;
}

interface State {
  failed: boolean;
}

// A render error inside the tree below shows a message instead of closing the app, and is reported.
// (Class component: React has no hook for this.)
export class ErrorBoundary extends Component<Props, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    reportError(error, { where: this.props.where, componentStack: (info.componentStack ?? "").slice(0, 500) });
  }

  private reset = () => this.setState({ failed: false });

  render() {
    if (!this.state.failed) return this.props.children;
    if (this.props.fallback) return this.props.fallback(this.reset);
    return (
      <View style={[styles.box, this.props.fullScreen && styles.fullScreen]} accessibilityRole="alert">
        <Text style={styles.title}>Something went wrong</Text>
        <Text style={styles.body}>
          {this.props.fullScreen ? "The app hit an unexpected problem." : "This couldn't be shown."} We've been notified. You can try again.
        </Text>
        <Pressable onPress={this.reset} accessibilityRole="button" style={styles.button}>
          <Text style={styles.buttonText}>Try again</Text>
        </Pressable>
      </View>
    );
  }
}

// Fixed colours on purpose: this renders when something is already broken, possibly including the theme.
const styles = StyleSheet.create({
  box: { padding: 20, borderRadius: 12, backgroundColor: "#FFF4F4", borderWidth: 1, borderColor: "#F2C7C7", alignItems: "center", gap: 8, margin: 16 },
  fullScreen: { flex: 1, justifyContent: "center", margin: 0, borderRadius: 0, backgroundColor: "#FFFFFF", borderWidth: 0 },
  title: { fontSize: 16, fontWeight: "800", color: "#222222" },
  body: { fontSize: 13, color: "#555555", textAlign: "center", lineHeight: 18 },
  button: { marginTop: 4, paddingHorizontal: 18, height: 38, borderRadius: 8, backgroundColor: "#7A0057", alignItems: "center", justifyContent: "center" },
  buttonText: { color: "#FFFFFF", fontWeight: "700", fontSize: 13 },
});
