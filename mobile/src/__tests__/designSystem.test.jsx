import React from 'react';
import { StyleSheet } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { initI18n } from '@/i18n/runtime';
import { Pager } from '@/components/ui';
import { initials, visibleSections } from '@/screens/account/AccountScreen';
import { greetingKey, greetingName } from '@/screens/today/TodayScreens';
import { CONTENT_MAX_WIDTH, MIN_TOUCH, SPLASH_LOGO_SIZE, brand, dark, elevation, light, radius, spacing, type } from '@/theme/palette';

describe('design tokens', () => {
  it('keeps spacing on an even grid and increasing radii', () => {
    for (const value of Object.values(spacing)) expect(value % 2).toBe(0);
    expect(radius.sm < radius.md && radius.md < radius.lg && radius.lg < radius.xl && radius.xl < radius.xxl).toBe(true);
  });

  it('gives every type style a line height at least as tall as its size', () => {
    for (const style of Object.values(type)) expect(style.lineHeight).toBeGreaterThanOrEqual(style.fontSize);
  });

  it('defines the same color roles in light and dark', () => {
    expect(Object.keys(dark).sort()).toEqual(Object.keys(light).sort());
  });

  it('draws shadows only in light mode', () => {
    expect(elevation(light, 1).shadowOpacity).toBeGreaterThan(0);
    expect(elevation(dark, 1)).toBeNull();
  });

  it('matches the native splash so the launch handoff is seamless', () => {
    expect(SPLASH_LOGO_SIZE).toBe(160);
    expect(brand.splashLight).toBe('#ffffff');
    expect(brand.splashDark).toBe('#0f172a');
    expect(MIN_TOUCH).toBe(44);
    expect(CONTENT_MAX_WIDTH).toBeGreaterThan(600);
  });
});

beforeAll(() => initI18n('en'));

describe('Pager', () => {
  it('renders nothing for a single page', async () => {
    await render(<Pager page={1} totalPages={1} onChange={() => {}} />);
    expect(screen.queryByTestId('pager')).toBeNull();
  });

  it('centers the position between the buttons on one row and disables the ends', async () => {
    const onChange = jest.fn();
    await render(<Pager page={1} totalPages={3} onChange={onChange} testID="catalog-pager" />);
    const row = StyleSheet.flatten(screen.getByTestId('catalog-pager').props.style);
    expect([row.flexDirection, row.alignItems]).toEqual(['row', 'center']);
    expect(screen.getByTestId('catalog-pager-position').props.children).toBe('1 / 3');
    expect(screen.getByTestId('catalog-pager-previous').props.accessibilityState.disabled).toBe(true);
    fireEvent.press(screen.getByTestId('catalog-pager-previous'));
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.press(screen.getByTestId('catalog-pager-next'));
    expect(onChange).toHaveBeenCalledWith(2);
  });

  it('disables Next on the last page', async () => {
    const onChange = jest.fn();
    await render(<Pager page={3} totalPages={3} onChange={onChange} />);
    expect(screen.getByTestId('pager-next').props.accessibilityState.disabled).toBe(true);
    fireEvent.press(screen.getByTestId('pager-previous'));
    expect(onChange).toHaveBeenCalledWith(2);
  });
});

describe('Today greeting', () => {
  const at = (hour) => new Date(2026, 11, 10, hour, 30);

  it('greets by the time of day', () => {
    expect(greetingKey(at(6))).toBe('mobile.today.greeting');
    expect(greetingKey(at(13))).toBe('mobile.today.greetingAfternoon');
    expect(greetingKey(at(20))).toBe('mobile.today.greetingEvening');
    expect(greetingKey(at(2))).toBe('mobile.today.greetingEvening');
  });

  it('uses the first name when there is one', () => {
    expect(greetingName({ firstName: ' Joel ', lastName: 'C', email: 'a@b.c' })).toBe('Joel');
    expect(greetingName({ firstName: '', email: 'a@b.c' })).toBeTruthy();
  });
});

describe('Account avatar initials', () => {
  it('uses up to two initials, then the email', () => {
    expect(initials({ firstName: 'joel', lastName: 'christner' })).toBe('JC');
    expect(initials({ firstName: 'Ada' })).toBe('A');
    expect(initials({ email: 'admin@example.com' })).toBe('A');
    expect(initials(null)).toBe('');
  });
});

describe('Account > Listening (the former Listen tab)', () => {
  const listening = (config) => visibleSections(config).filter((s) => s.group === 'listening').map((s) => s.key);

  it('holds every episode, downloads, podcast feeds, and in development builds the test-tone player', () => {
    expect(listening(null)).toEqual(['episodes', 'downloads', 'podcast', 'developer']);
  });

  it('keeps downloads on a server without audio', () => {
    expect(listening({ audioEnabled: false })).toEqual(['downloads', 'developer']);
  });
});
