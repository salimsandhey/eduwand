import { ReactNode, useState } from "react";
import { ScrollView, StyleProp, StyleSheet, View, ViewStyle } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { useTheme } from "../theme/ThemeContext";

const FADE_WIDTH = 36;

/**
 * A horizontal row that runs the full width of the screen and fades out at
 * whichever side still has something to scroll to.
 *
 * `bleed` is the parent's horizontal padding: the row cancels it to reach both
 * screen edges, then puts it back inside so the first item still lines up.
 */
export function EdgeFadeScroll({
  children,
  bleed,
  style,
  contentContainerStyle,
}: {
  children: ReactNode;
  bleed: number;
  style?: StyleProp<ViewStyle>;
  contentContainerStyle?: StyleProp<ViewStyle>;
}) {
  const { colors } = useTheme();
  const [width, setWidth] = useState(0);
  const [contentWidth, setContentWidth] = useState(0);
  const [offset, setOffset] = useState(0);

  const showLeft = offset > 2;
  const showRight = contentWidth - width - offset > 2;
  const solid = colors.background;
  const clear = `${colors.background}00`;

  return (
    <View style={[{ marginHorizontal: -bleed }, style]}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
        onContentSizeChange={(w) => setContentWidth(w)}
        onScroll={(event) => setOffset(event.nativeEvent.contentOffset.x)}
        scrollEventThrottle={16}
        contentContainerStyle={[{ paddingHorizontal: bleed }, contentContainerStyle]}
      >
        {children}
      </ScrollView>
      {showLeft ? (
        <LinearGradient pointerEvents="none" colors={[solid, clear]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={[styles.fade, styles.left]} />
      ) : null}
      {showRight ? (
        <LinearGradient pointerEvents="none" colors={[clear, solid]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={[styles.fade, styles.right]} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fade: { position: "absolute", top: 0, bottom: 0, width: FADE_WIDTH },
  left: { left: 0 },
  right: { right: 0 },
});
