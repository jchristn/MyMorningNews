import React from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useTheme } from '@/theme/ThemeContext';
import { MIN_TOUCH, font, radius, spacing } from '@/theme/palette';
import { MAX_FONT_SCALE } from './ui';

/** Drawn height of a chip (points); the hit slop brings the target to MIN_TOUCH. */
const CHIP_HEIGHT = 38;

/**
 * A row of pill choices: filters, tabs, weights, days. Single choice (`value` is one value) or several
 * (`multiple`, `value` is an array). Each chip draws 38 points tall and reaches a 44 point target with its hit slop,
 * and announces whether it is selected. The selected chip is filled with the brand color.
 * `scroll` lays the chips out in one horizontal line (tabs and filters); otherwise they wrap.
 */
export function ChipGroup({ options, value, onChange, multiple, scroll, accessibilityLabel, disabled, testID }) {
  const p = useTheme();
  const isOn = (v) => (multiple ? Array.isArray(value) && value.includes(v) : value === v);
  const press = (v) => {
    if (disabled) return;
    if (!multiple) onChange(v);
    else onChange(isOn(v) ? value.filter((x) => x !== v) : [...(Array.isArray(value) ? value : []), v]);
  };
  const chips = options.map((option) => {
    const on = isOn(option.value);
    return (
      <Pressable
        key={String(option.value)}
        testID={option.testID}
        onPress={() => press(option.value)}
        accessibilityRole={multiple ? 'checkbox' : 'radio'}
        accessibilityLabel={option.accessibilityLabel || option.label}
        accessibilityState={multiple ? { checked: on, disabled: Boolean(disabled) } : { selected: on, checked: on, disabled: Boolean(disabled) }}
        hitSlop={{ top: (MIN_TOUCH - CHIP_HEIGHT) / 2, bottom: (MIN_TOUCH - CHIP_HEIGHT) / 2 }}
        style={({ pressed }) => [
          {
            minHeight: CHIP_HEIGHT,
            paddingHorizontal: spacing.md + 2,
            borderRadius: radius.pill,
            borderWidth: 1,
            borderColor: on ? p.primary : p.border,
            backgroundColor: on ? p.primary : p.surface,
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
            opacity: disabled ? 0.55 : pressed ? 0.7 : 1,
          },
        ]}
      >
        {option.icon ? <Ionicons name={option.icon} size={16} color={on ? p.onPrimary : p.muted} /> : null}
        <Text maxFontSizeMultiplier={MAX_FONT_SCALE} style={{ color: on ? p.onPrimary : p.text, fontSize: font.small, fontWeight: '600' }}>
          {option.label}
        </Text>
      </Pressable>
    );
  });
  const role = multiple ? undefined : 'radiogroup';
  if (scroll) {
    return (
      <ScrollView testID={testID} horizontal style={{ flexGrow: 0 }} showsHorizontalScrollIndicator={false} accessibilityRole={role} accessibilityLabel={accessibilityLabel} contentContainerStyle={{ gap: spacing.sm, paddingVertical: (MIN_TOUCH - CHIP_HEIGHT) / 2 }}>
        {chips}
      </ScrollView>
    );
  }
  return (
    <View testID={testID} accessibilityRole={role} accessibilityLabel={accessibilityLabel} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, rowGap: spacing.sm + 2 }}>
      {chips}
    </View>
  );
}

/** Buttons side by side that wrap on narrow screens and at large text sizes. */
export function ButtonRow({ children, style }) {
  return <View style={[{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }, style]}>{children}</View>;
}
