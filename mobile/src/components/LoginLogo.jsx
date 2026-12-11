import React, { useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, Image, StyleSheet, useColorScheme } from 'react-native';
import { useTranslation } from 'react-i18next';
import { SPLASH_LOGO_SIZE, brand } from '@/theme/palette';

const LIGHT_LOGO = require('../../assets/images/splash-icon.png');
const DARK_LOGO = require('../../assets/images/splash-icon-dark.png');

/** How long the signed-in logo holds before it fades (milliseconds), and how long the fade takes. */
export const LOGO_HOLD_MS = 1500;
export const LOGO_FADE_MS = 600;

/**
 * The launch hand-off: the same glyph, size, position, and background as the native splash screen
 * (`expo-splash-screen` in app.config.js: `splash-icon.png` at 160 points, centered on white or the splash navy),
 * so nothing moves when the native splash hides. It covers the whole window (`StyleSheet.absoluteFill`), holds for
 * `hold` milliseconds, fades for `fade` milliseconds (none with reduced motion), and removes itself.
 *
 * The colors follow the system appearance, as the native splash does, not the app's own theme choice; the app's
 * theme shows as the overlay fades. Signed in, it holds for 1.5 seconds (also after a fresh sign-in); signed out it
 * only fades, so the sign-in screen appears without a jump.
 */
export function LoginLogo({ hold = LOGO_HOLD_MS, fade = LOGO_FADE_MS, testID = 'login-logo' }) {
  const { t } = useTranslation();
  const scheme = useColorScheme();
  const dark = scheme === 'dark';
  const [opacity] = useState(() => new Animated.Value(1));
  const [done, setDone] = useState(false);
  useEffect(() => {
    let active = true;
    let animation;
    AccessibilityInfo.isReduceMotionEnabled()
      .catch(() => false)
      .then((reduceMotion) => {
        if (!active) return;
        animation = Animated.sequence([Animated.delay(hold), Animated.timing(opacity, { toValue: 0, duration: reduceMotion ? 0 : fade, useNativeDriver: true })]);
        animation.start(({ finished }) => {
          if (active && finished) setDone(true);
        });
      });
    return () => {
      active = false;
      animation?.stop();
    };
  }, [opacity, hold, fade]);
  if (done) return null;
  return (
    <Animated.View
      testID={testID}
      accessibilityViewIsModal
      style={[StyleSheet.absoluteFill, { backgroundColor: dark ? brand.splashDark : brand.splashLight, alignItems: 'center', justifyContent: 'center', opacity, zIndex: 100, elevation: 100 }]}
    >
      <Image
        testID={testID + '-image'}
        source={dark ? DARK_LOGO : LIGHT_LOGO}
        style={{ width: SPLASH_LOGO_SIZE, height: SPLASH_LOGO_SIZE }}
        resizeMode="contain"
        fadeDuration={0}
        accessibilityRole="image"
        accessibilityLabel={t('mobile.app.name')}
      />
    </Animated.View>
  );
}
