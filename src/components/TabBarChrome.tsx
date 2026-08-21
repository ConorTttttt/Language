import { createContext, useCallback, useContext, useMemo, useRef, type ReactNode } from 'react';
import {
  Animated,
  Easing,
  ScrollView,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollViewProps,
} from 'react-native';
import { useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { spacing } from '../theme';

/**
 * The floating tab bar, and the scroll plumbing it needs.
 *
 * The bar is positioned over the screens rather than beside them. That is what lets it
 * be translucent — there has to be something moving underneath for 90% alpha to mean
 * anything — and what lets it slide off the bottom edge without leaving a strip of
 * empty layout behind. Two obligations follow, and both are handled here so that no
 * screen has to remember them:
 *
 *  - Scrolling content has to end with a bar's worth of blank space, or the last card
 *    comes to rest underneath the bar where it cannot be read or tapped.
 *  - Something has to tell the bar which way the finger is going. The screens receive
 *    the scroll events and the layout owns the bar, so the signal travels through this
 *    context instead of being lifted into either one.
 */

/** Bar height above the home indicator. The layout's `tabBarStyle.height` must match. */
export const TAB_BAR_HEIGHT = 54;

/**
 * Distance scrolled in one direction before the bar reacts, in points.
 *
 * Under this, movement is finger tremor or the elastic bounce at the ends of a list.
 * Neither is a request to hide anything, and reacting to them makes the bar flicker.
 */
const DIRECTION_THRESHOLD = 12;

/**
 * Offset below which the bar is always shown, whichever way the finger moved.
 *
 * A screen only slightly taller than the viewport has just a few dozen points of travel
 * in it. Without this, a flick could hide the bar and leave no scrolling left to earn
 * it back.
 */
const DOCK_ZONE = 40;

interface TabBarChrome {
  /** Full bar height, bottom safe-area inset included. */
  height: number;
  /** 0 while the bar is docked, 1 once it has slid fully off the bottom edge. */
  progress: Animated.Value;
  setHidden(hidden: boolean): void;
}

const ChromeContext = createContext<TabBarChrome | null>(null);

export function TabBarChromeProvider({ children }: { children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const height = TAB_BAR_HEIGHT + insets.bottom;

  const progress = useRef(new Animated.Value(0)).current;
  /** Mirrors `progress` in plain JS so a scroll event can tell a no-op from a change. */
  const hiddenRef = useRef(false);

  const chrome = useMemo<TabBarChrome>(() => ({
    height,
    progress,
    setHidden: (hidden: boolean) => {
      if (hiddenRef.current === hidden) return;
      hiddenRef.current = hidden;
      Animated.timing(progress, {
        toValue: hidden ? 1 : 0,
        // Returning is faster than leaving. The bar is wanted the instant the finger
        // reverses, whereas its departure is incidental to what the user came to do.
        duration: hidden ? 220 : 150,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }).start();
    },
  }), [height, progress]);

  return <ChromeContext.Provider value={chrome}>{children}</ChromeContext.Provider>;
}

export function useTabBarChrome(): TabBarChrome | null {
  return useContext(ChromeContext);
}

/**
 * The vertical `ScrollView` for a tab screen.
 *
 * Direction is tracked per instance rather than in the provider: tab screens stay
 * mounted once visited, each keeping its own scroll position, and a single shared
 * anchor would read the gap between two unrelated offsets as a violent scroll the
 * moment you switched tabs.
 */
export function TabScrollView({ contentContainerStyle, onScroll: onScrollProp, ...rest }: ScrollViewProps) {
  const chrome = useTabBarChrome();
  /** Offset the current gesture's direction is measured from. */
  const anchorY = useRef(0);

  // Arriving on a tab always shows the bar, however the previous one was left. The
  // anchor is deliberately not reset — it still describes this screen's own position.
  useFocusEffect(useCallback(() => { chrome?.setHidden(false); }, [chrome]));

  const onScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    onScrollProp?.(event);
    if (!chrome) return;
    const y = event.nativeEvent.contentOffset.y;

    if (y <= DOCK_ZONE) {
      anchorY.current = y;
      chrome.setHidden(false);
      return;
    }

    const travelled = y - anchorY.current;
    // The anchor holds still until the threshold is cleared, so a slow drag accumulates
    // into a decision rather than being thrown away one event at a time.
    if (Math.abs(travelled) < DIRECTION_THRESHOLD) return;

    anchorY.current = y;
    chrome.setHidden(travelled > 0);
  }, [chrome, onScrollProp]);

  const inset = chrome?.height ?? 0;

  return (
    <ScrollView
      {...rest}
      onScroll={onScroll}
      scrollEventThrottle={16}
      scrollIndicatorInsets={{ bottom: inset }}
      // Applied after the caller's style so that a blanket `padding` is overridden at
      // the bottom edge only, leaving the other three sides as the screen set them.
      contentContainerStyle={[contentContainerStyle, { paddingBottom: inset + spacing.lg }]}
    />
  );
}
