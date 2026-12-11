import React from 'react';
import { AccessibilityInfo, Animated, StyleSheet } from 'react-native';
import { act, render, screen } from '@testing-library/react-native';
import { LoginLogo } from '@/components/LoginLogo';

jest.mock('@/theme/ThemeContext', () => ({ useTheme: () => ({ bg: '#fff' }) }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: () => 'My Morning News' }) }));

beforeEach(() => jest.useFakeTimers());
afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });

test('holds the logo for 1.5 seconds, fades, and removes the overlay', async () => {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  const timing = jest.spyOn(Animated, 'timing');
  await render(<LoginLogo />);
  expect(screen.getByTestId('login-logo')).toBeTruthy();
  expect(timing).toHaveBeenCalledWith(expect.anything(), { toValue: 0, duration: 600, useNativeDriver: true });
  await act(async () => jest.advanceTimersByTime(1499));
  expect(screen.getByTestId('login-logo').props.style.opacity).toBe(1);
  await act(async () => jest.advanceTimersByTime(1000));
  expect(screen.queryByTestId('login-logo')).toBeNull();
});

test('honors reduced motion and can unmount during the hold', async () => {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  const timing = jest.spyOn(Animated, 'timing');
  const view = await render(<LoginLogo />);
  expect(timing).toHaveBeenCalledWith(expect.anything(), { toValue: 0, duration: 0, useNativeDriver: true });
  await act(async () => jest.advanceTimersByTime(1499));
  expect(screen.getByTestId('login-logo')).toBeTruthy();
  await view.unmount();
  await act(async () => jest.runAllTimers());
});

test('draws the splash glyph full screen, and the signed-out handoff fades without a hold', async () => {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  const timing = jest.spyOn(Animated, 'timing');
  await render(<LoginLogo hold={0} fade={250} testID="launch-handoff" />);
  const overlay = StyleSheet.flatten(screen.getByTestId('launch-handoff').props.style);
  expect(overlay).toEqual(expect.objectContaining({ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0 }));
  expect(StyleSheet.flatten(screen.getByTestId('launch-handoff-image').props.style)).toEqual(expect.objectContaining({ width: 160, height: 160 }));
  expect(timing).toHaveBeenCalledWith(expect.anything(), { toValue: 0, duration: 250, useNativeDriver: true });
  await act(async () => jest.advanceTimersByTime(300));
  expect(screen.queryByTestId('launch-handoff')).toBeNull();
});
