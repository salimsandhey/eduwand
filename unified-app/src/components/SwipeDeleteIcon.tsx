import type { ReactNode } from "react";
import Animated, { Extrapolation, interpolate, useAnimatedStyle, type SharedValue } from "react-native-reanimated";

// Content of a swipe-to-delete action: slides in from the right as the row is dragged open.
export function SwipeDeleteIcon({ translation, children }: { translation: SharedValue<number>; children: ReactNode }) {
  const style = useAnimatedStyle(() => ({
    transform: [{ translateX: interpolate(translation.value, [-80, 0], [0, 56], Extrapolation.CLAMP) }],
  }));
  return <Animated.View style={style}>{children}</Animated.View>;
}
