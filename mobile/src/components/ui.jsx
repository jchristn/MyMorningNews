import React, { useRef } from 'react';
import { ActivityIndicator, I18nManager, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/theme/ThemeContext';
import { CONTENT_MAX_WIDTH, MIN_TOUCH, WIDE_CONTENT_MAX_WIDTH, elevation, font, radius, spacing, type } from '@/theme/palette';
import { useIsWide } from '@/state/useLayout';

/** Text grows with Dynamic Type and the Android font scale, up to this multiple, so layouts stay usable. */
export const MAX_FONT_SCALE = 2;

/**
 * Themed text on the type scale (`src/theme/palette.js`). Variants: largeTitle, title1, title2, title3, headline,
 * body, callout, subhead, footnote, caption, overline, plus the older names: muted (body in the muted color), small
 * (footnote, muted), title (title3), heading (title1), label (overline, muted), and mono.
 */
export function T({ children, variant = 'body', style, numberOfLines, selectable, accessibilityRole, accessibilityLabel, testID }) {
  const p = useTheme();
  const variants = {
    largeTitle: type.largeTitle,
    title1: type.title1,
    title2: type.title2,
    title3: type.title3,
    headline: type.headline,
    body: type.body,
    callout: type.callout,
    subhead: { ...type.subhead, color: p.textSecondary },
    footnote: { ...type.footnote, color: p.muted },
    caption: { ...type.caption, color: p.muted },
    overline: { ...type.overline, color: p.muted, textTransform: 'uppercase' },
    muted: { ...type.body, color: p.muted },
    small: { ...type.footnote, color: p.muted },
    title: type.title3,
    heading: type.title1,
    label: { ...type.overline, color: p.muted, textTransform: 'uppercase' },
    mono: { fontFamily: 'Menlo', fontSize: font.mono, lineHeight: 18 },
  };
  const headers = ['largeTitle', 'title1', 'title2', 'title3', 'title', 'heading'];
  return (
    <Text
      testID={testID}
      style={[{ color: p.text, textAlign: 'auto' }, variants[variant] || type.body, style]}
      numberOfLines={numberOfLines}
      selectable={selectable}
      maxFontSizeMultiplier={MAX_FONT_SCALE}
      accessibilityLabel={accessibilityLabel}
      accessibilityRole={accessibilityRole || (headers.includes(variant) ? 'header' : 'text')}
    >
      {children}
    </Text>
  );
}

/**
 * Scrollable screen body with standard gutters, centered in a readable column on wide screens (`wide` allows the
 * wider dashboard column used by Today and Insights). `scrollRef` receives the ScrollView (the briefing reader
 * scrolls to sections and sources with it).
 */
export function Screen({ children, scroll = true, refreshControl, contentStyle, testID, scrollRef, onScroll, wide }) {
  const p = useTheme();
  if (!scroll) return <View testID={testID} style={[{ flex: 1, backgroundColor: p.bg }, contentStyle]}>{children}</View>;
  return (
    <ScrollView
      ref={scrollRef}
      testID={testID}
      onScroll={onScroll}
      scrollEventThrottle={onScroll ? 64 : undefined}
      style={{ flex: 1, backgroundColor: p.bg }}
      contentContainerStyle={[
        { paddingHorizontal: spacing.lg, paddingTop: spacing.lg, gap: spacing.md, paddingBottom: spacing.xxxl, width: '100%', maxWidth: wide ? WIDE_CONTENT_MAX_WIDTH : CONTENT_MAX_WIDTH, alignSelf: 'center' },
        contentStyle,
      ]}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
      refreshControl={refreshControl}
    >
      {children}
    </ScrollView>
  );
}

/**
 * The large title at the top of a root tab (the tab bar header is hidden there, as in Apple's and Google's own apps):
 * an optional eyebrow line above, an optional line below, and controls at the end.
 */
export function PageTitle({ title, eyebrow, subtitle, right, testID }) {
  return (
    <View testID={testID} style={{ flexDirection: 'row', alignItems: 'flex-end', gap: spacing.md, paddingTop: spacing.sm, paddingBottom: spacing.xs }}>
      <View style={{ flex: 1, minWidth: 0, gap: spacing.xxs }}>
        {eyebrow ? <T variant="overline">{eyebrow}</T> : null}
        <T variant="largeTitle" accessibilityRole="header">
          {title}
        </T>
        {subtitle ? <T variant="subhead">{subtitle}</T> : null}
      </View>
      {right ? <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.xs }}>{right}</View> : null}
    </View>
  );
}

/** Row components that a Card lays out as an inset grouped list with separators. */
const ROW_TYPES = new Set();

function isRowGroup(children) {
  const items = React.Children.toArray(children).filter(Boolean);
  return items.length > 0 && items.every((c) => React.isValidElement(c) && ROW_TYPES.has(c.type));
}

/**
 * A grouped surface; pressable when `onPress` is given. A card whose children are all rows (ListRow, SwitchRow,
 * KeyValue) renders as an inset grouped list: edge to edge rows with hairline separators between them.
 */
export function Card({ children, style, onPress, accessibilityLabel, accessibilityHint, testID, tone }) {
  const p = useTheme();
  const grouped = !onPress && isRowGroup(children);
  const toneBg = tone === 'primary' ? p.primarySoft : tone === 'alt' ? p.surfaceAlt : p.surface;
  const base = [
    {
      backgroundColor: toneBg,
      borderColor: p.border,
      borderWidth: p.dark || tone ? StyleSheet.hairlineWidth : 0,
      borderRadius: radius.xl,
      padding: spacing.lg,
      gap: spacing.sm,
    },
    tone ? null : elevation(p, 1),
    grouped ? { paddingVertical: spacing.xxs, paddingHorizontal: 0, gap: 0 } : null,
    style,
  ];
  if (grouped) {
    const rows = React.Children.toArray(children).filter(Boolean);
    return (
      <View testID={testID} style={base}>
        {rows.map((row, i) => (
          <React.Fragment key={row.key || i}>
            {i > 0 ? <Divider inset={row.props.icon ? 58 : spacing.lg} /> : null}
            <View style={{ paddingHorizontal: spacing.md }}>{row}</View>
          </React.Fragment>
        ))}
      </View>
    );
  }
  if (!onPress) return <View testID={testID} style={base}>{children}</View>;
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      style={({ pressed }) => [base, { minHeight: MIN_TOUCH }, pressed ? { opacity: 0.85, transform: [{ scale: 0.99 }] } : null]}
    >
      {children}
    </Pressable>
  );
}

/**
 * Themed button with a busy state. Kinds: primary (filled), tonal (soft brand fill), secondary (neutral fill),
 * danger, and ghost (text only). Sizes: regular (48 points) and large (54 points, the screen's main action); every
 * size keeps at least a 44 point target.
 */
export function Button({ title, onPress, kind = 'primary', size = 'regular', busy, disabled, style, accessibilityLabel, accessibilityHint, icon, testID }) {
  const p = useTheme();
  const colors = {
    primary: { bg: p.primary, fg: p.onPrimary },
    tonal: { bg: p.primarySoft, fg: p.primary },
    secondary: { bg: p.surfaceAlt, fg: p.text },
    danger: { bg: p.danger, fg: '#ffffff' },
    ghost: { bg: 'transparent', fg: p.primary },
  };
  const c = colors[kind] || colors.primary;
  const off = Boolean(disabled || busy);
  const height = size === 'large' ? 54 : kind === 'ghost' ? MIN_TOUCH : 48;
  return (
    <Pressable
      testID={testID}
      onPress={off ? undefined : onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel || title}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: off, busy: Boolean(busy) }}
      style={({ pressed }) => [
        {
          minHeight: height,
          paddingHorizontal: kind === 'ghost' ? spacing.sm : spacing.lg,
          paddingVertical: spacing.sm,
          borderRadius: radius.lg,
          backgroundColor: c.bg,
          alignItems: 'center',
          justifyContent: 'center',
          flexDirection: 'row',
          gap: spacing.sm,
          opacity: off ? 0.5 : pressed ? 0.75 : 1,
        },
        style,
      ]}
    >
      {busy ? <ActivityIndicator color={c.fg} size="small" /> : icon ? <Ionicons name={icon} size={18} color={c.fg} /> : null}
      <Text maxFontSizeMultiplier={MAX_FONT_SCALE} style={{ color: c.fg, ...type.headline, flexShrink: 1, textAlign: 'center' }}>
        {title}
      </Text>
    </Pressable>
  );
}

/** Round icon-only button with a required accessibility label. 44 point target. `filled` draws a soft circle. */
export function IconButton({ icon, onPress, accessibilityLabel, size = 24, color, disabled, style, testID, filled }) {
  const p = useTheme();
  return (
    <Pressable
      testID={testID}
      onPress={disabled ? undefined : onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: Boolean(disabled) }}
      hitSlop={8}
      style={({ pressed }) => [
        { minWidth: MIN_TOUCH, minHeight: MIN_TOUCH, alignItems: 'center', justifyContent: 'center', borderRadius: radius.pill, opacity: disabled ? 0.4 : pressed ? 0.6 : 1 },
        filled ? { backgroundColor: p.surface, ...elevation(p, 1), borderWidth: p.dark ? StyleSheet.hairlineWidth : 0, borderColor: p.border } : null,
        style,
      ]}
    >
      <Ionicons name={icon} size={size} color={color || p.text} />
    </Pressable>
  );
}

/** An icon on a rounded tile in a soft tone (rows, shortcuts, empty states). Decorative: hidden from screen readers. */
export function IconTile({ icon, tone = 'primary', size = 32 }) {
  const p = useTheme();
  const tones = {
    primary: [p.primarySoft, p.primary],
    accent: [p.accentSoft, p.accent],
    success: [p.successSoft, p.success],
    warning: [p.warningSoft, p.warning],
    danger: [p.dangerSoft, p.danger],
    info: [p.infoSoft, p.info],
    gold: [p.goldSoft, p.gold],
    neutral: [p.surfaceAlt, p.textSecondary],
  };
  const [bg, fg] = tones[tone] || tones.primary;
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: size, height: size, borderRadius: Math.round(size * 0.3), backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}>
      <Ionicons name={icon} size={Math.round(size * 0.56)} color={fg} />
    </View>
  );
}

/** Labeled text input with an optional hint and error. */
export function Field({ label, hint, error, style, testID, ...input }) {
  const p = useTheme();
  const ref = useRef(null);
  return (
    <View style={[{ gap: spacing.xs + 2 }, style]}>
      <Pressable onPress={() => ref.current && ref.current.focus()} accessible={false}>
        <T variant="footnote" style={{ fontWeight: '600', color: p.textSecondary }}>
          {label}
        </T>
      </Pressable>
      <TextInput
        ref={ref}
        testID={testID}
        accessibilityLabel={label}
        accessibilityHint={hint}
        placeholderTextColor={p.muted}
        maxFontSizeMultiplier={MAX_FONT_SCALE}
        style={{
          minHeight: 48,
          borderWidth: 1,
          borderColor: error ? p.danger : p.border,
          borderRadius: radius.lg,
          paddingHorizontal: spacing.md,
          paddingVertical: spacing.sm + 2,
          color: p.text,
          backgroundColor: p.surface,
          ...type.body,
          textAlign: 'auto',
        }}
        {...input}
      />
      {error ? (
        <T variant="small" style={{ color: p.danger }} accessibilityRole="alert">
          {error}
        </T>
      ) : hint ? (
        <T variant="small">{hint}</T>
      ) : null}
    </View>
  );
}

/**
 * A tappable list row: an icon on a soft tile, a title, detail text, and a chevron. Inside a Card made only of rows
 * it becomes one row of an inset grouped list.
 */
export function ListRow({ title, detail, icon, iconTone, onPress, accessibilityLabel, accessibilityHint, destructive, right, testID, selected, detailLines = 2 }) {
  const p = useTheme();
  const body = (
    <>
      {icon ? <IconTile icon={icon} tone={destructive ? 'danger' : iconTone || 'primary'} size={32} /> : null}
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <T style={destructive ? { color: p.danger } : null}>{title}</T>
        {detail ? (
          <T variant="small" numberOfLines={detailLines}>
            {detail}
          </T>
        ) : null}
      </View>
    </>
  );
  const rowStyle = { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 52, paddingVertical: spacing.sm + 2 };
  if (!onPress) {
    return (
      <View testID={testID} style={rowStyle}>
        {body}
        {right}
      </View>
    );
  }
  const pressable = (style) => (
    <Pressable
      testID={testID}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel || (detail ? title + ', ' + detail : title)}
      accessibilityHint={accessibilityHint}
      accessibilityState={selected ? { selected: true } : undefined}
      style={({ pressed }) => [{ paddingHorizontal: spacing.xs, borderRadius: radius.lg }, style, selected ? { backgroundColor: p.primarySoft } : null, pressed ? { backgroundColor: p.surfaceAlt } : null]}
    >
      {style ? body : (
        <View style={rowStyle}>
          {body}
          <Ionicons name={I18nManager.isRTL ? 'chevron-back' : 'chevron-forward'} size={18} color={p.borderStrong} />
        </View>
      )}
    </Pressable>
  );
  // A trailing control (play, remove) is its own accessibility element beside the row's main action, not inside it,
  // so screen readers reach both.
  if (right) {
    return (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.xs }}>
        {pressable({ flex: 1, minWidth: 0, ...rowStyle })}
        {right}
      </View>
    );
  }
  return pressable(null);
}
ROW_TYPES.add(ListRow);

/** A row with a switch; the whole row toggles it. */
export function SwitchRow({ title, detail, value, onValueChange, disabled, testID }) {
  const p = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 52, paddingVertical: spacing.xs, paddingHorizontal: spacing.xs }}>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <T>{title}</T>
        {detail ? <T variant="small">{detail}</T> : null}
      </View>
      <Switch
        testID={testID}
        value={value}
        onValueChange={onValueChange}
        disabled={disabled}
        accessibilityLabel={title}
        accessibilityHint={detail}
        trackColor={{ true: p.primary, false: p.borderStrong }}
      />
    </View>
  );
}
ROW_TYPES.add(SwitchRow);

/** A checkbox row (consent, age); the whole row toggles it and is announced as a checkbox. */
export function CheckRow({ title, detail, value, onValueChange, disabled, testID }) {
  const p = useTheme();
  return (
    <Pressable
      testID={testID}
      onPress={disabled ? undefined : () => onValueChange(!value)}
      accessibilityRole="checkbox"
      accessibilityLabel={title}
      accessibilityHint={detail}
      accessibilityState={{ checked: Boolean(value), disabled: Boolean(disabled) }}
      style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: MIN_TOUCH, opacity: disabled ? 0.55 : pressed ? 0.7 : 1 }]}
    >
      <Ionicons name={value ? 'checkbox' : 'square-outline'} size={24} color={value ? p.primary : p.muted} />
      <View style={{ flex: 1, gap: 2 }}>
        <T>{title}</T>
        {detail ? <T variant="small">{detail}</T> : null}
      </View>
    </Pressable>
  );
}

/** A labeled set of choices (theme, language, speed). The selected one is announced as selected and checked off. */
export function Choice({ options, value, onChange, accessibilityLabel }) {
  const p = useTheme();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={accessibilityLabel}>
      {options.map((option, i) => {
        const selected = option.value === value;
        return (
          <React.Fragment key={String(option.value)}>
            {i > 0 ? <Divider inset={spacing.sm} /> : null}
            <Pressable
              onPress={() => onChange(option.value)}
              accessibilityRole="radio"
              accessibilityLabel={option.label}
              accessibilityState={{ checked: selected }}
              style={({ pressed }) => [
                { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 50, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, borderRadius: radius.md },
                pressed ? { backgroundColor: p.surfaceAlt } : null,
              ]}
            >
              <View style={{ flex: 1, minWidth: 0 }}>
                <T style={selected ? { fontWeight: '600' } : null}>{option.label}</T>
                {option.detail ? <T variant="small">{option.detail}</T> : null}
              </View>
              <Ionicons name={selected ? 'checkmark-circle' : 'ellipse-outline'} size={22} color={selected ? p.primary : p.borderStrong} />
            </Pressable>
          </React.Fragment>
        );
      })}
    </View>
  );
}

/** Inline notice: info, warning, danger, or success. */
export function Banner({ kind = 'info', title, children, testID }) {
  const p = useTheme();
  const tones = {
    info: { bg: p.infoSoft, icon: 'information-circle', iconColor: p.info },
    warning: { bg: p.warningSoft, icon: 'warning', iconColor: p.warning },
    danger: { bg: p.dangerSoft, icon: 'alert-circle', iconColor: p.danger },
    success: { bg: p.successSoft, icon: 'checkmark-circle', iconColor: p.success },
  };
  const tone = tones[kind] || tones.info;
  return (
    <View testID={testID} accessibilityRole={kind === 'danger' ? 'alert' : undefined} style={{ flexDirection: 'row', gap: spacing.md, padding: spacing.md + 2, borderRadius: radius.lg, backgroundColor: tone.bg }}>
      <Ionicons name={tone.icon} size={20} color={tone.iconColor} style={{ marginTop: 1 }} />
      <View style={{ flex: 1, minWidth: 0, gap: spacing.xs }}>
        {title ? <T variant="headline">{title}</T> : null}
        {typeof children === 'string' ? <T variant="footnote" style={{ color: p.textSecondary }}>{children}</T> : children}
      </View>
    </View>
  );
}

/**
 * A spinner beside a line of text (work in progress inside a card or banner). The text takes the width that is left
 * and wraps: text placed straight into a row does not shrink in React Native, so it runs past the edge of its card.
 */
export function BusyLine({ children, testID }) {
  const p = useTheme();
  return (
    <View testID={testID} style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'center', alignSelf: 'stretch', minWidth: 0 }}>
      <ActivityIndicator color={p.primary} />
      <T variant="small" style={{ flex: 1, flexShrink: 1, minWidth: 0 }}>
        {children}
      </T>
    </View>
  );
}

/** Small pill (status, tier). */
export function Badge({ label, tone = 'neutral' }) {
  const p = useTheme();
  const tones = { neutral: [p.surfaceAlt, p.textSecondary], primary: [p.primarySoft, p.primary], success: [p.successSoft, p.success], warning: [p.warningSoft, p.warning], danger: [p.dangerSoft, p.danger] };
  const [bg, fg] = tones[tone] || tones.neutral;
  return (
    <View style={{ alignSelf: 'flex-start', maxWidth: '100%', paddingHorizontal: spacing.sm, paddingVertical: 3, borderRadius: radius.pill, backgroundColor: bg }}>
      <Text maxFontSizeMultiplier={MAX_FONT_SCALE} style={{ color: fg, ...type.caption, fontWeight: '600' }}>
        {label}
      </Text>
    </View>
  );
}

/** Section title above a group of cards, with an optional action at the end ("See all"). */
export function SectionHeader({ title, actionLabel, onAction, actionTestID }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.md, minHeight: 28 }}>
      <T variant="title3" accessibilityRole="header" style={{ flex: 1, minWidth: 0 }}>
        {title}
      </T>
      {actionLabel && onAction ? <TextLink title={actionLabel} onPress={onAction} testID={actionTestID} /> : null}
    </View>
  );
}

/** A compact text action (section "See all", inline links). 44 point target. */
export function TextLink({ title, onPress, testID, icon }) {
  const p = useTheme();
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={title}
      hitSlop={8}
      style={({ pressed }) => ({ minHeight: MIN_TOUCH, flexDirection: 'row', alignItems: 'center', gap: spacing.xxs, opacity: pressed ? 0.6 : 1 })}
    >
      <Text maxFontSizeMultiplier={MAX_FONT_SCALE} style={{ color: p.primary, ...type.callout, fontWeight: '600' }}>
        {title}
      </Text>
      {icon ? <Ionicons name={icon} size={16} color={p.primary} /> : null}
    </Pressable>
  );
}

/** A hairline. `inset` indents it from the start edge (row separators that line up with the text). */
export function Divider({ inset = 0 }) {
  const p = useTheme();
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: p.separator, marginStart: inset }} />;
}

/** One label and value pair. */
export function KeyValue({ label, value, selectable }) {
  return (
    <View style={{ flexDirection: 'row', gap: spacing.md, minHeight: 44, alignItems: 'center', paddingVertical: spacing.xs, paddingHorizontal: spacing.xs }}>
      <T variant="muted" style={{ flex: 1 }}>
        {label}
      </T>
      <T selectable={selectable} style={{ flex: 1, textAlign: 'right' }}>
        {value}
      </T>
    </View>
  );
}
ROW_TYPES.add(KeyValue);

/**
 * Previous and next page controls with the position between them ("2 / 5"). The three parts share one vertical
 * center and the position keeps its place while the buttons are disabled. Renders nothing for a single page.
 */
export function Pager({ page, totalPages, onChange, testID = 'pager' }) {
  const p = useTheme();
  const { t } = useTranslation();
  if (!(totalPages > 1)) return null;
  const back = I18nManager.isRTL ? 'chevron-forward' : 'chevron-back';
  const forward = I18nManager.isRTL ? 'chevron-back' : 'chevron-forward';
  return (
    <View testID={testID} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, marginTop: spacing.xs }}>
      <PagerButton icon={back} title={t('mobile.common.previousPage')} disabled={page <= 1} onPress={() => onChange(page - 1)} testID={testID + '-previous'} />
      <View accessible accessibilityLabel={t('mobile.common.pageOf', { page, total: totalPages })} style={{ minWidth: 56, minHeight: MIN_TOUCH, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.sm }}>
        <Text testID={testID + '-position'} maxFontSizeMultiplier={MAX_FONT_SCALE} style={{ color: p.textSecondary, ...type.subhead, fontWeight: '600', fontVariant: ['tabular-nums'], textAlign: 'center' }}>
          {page + ' / ' + totalPages}
        </Text>
      </View>
      <PagerButton icon={forward} title={t('mobile.common.nextPage')} disabled={page >= totalPages} onPress={() => onChange(page + 1)} trailing testID={testID + '-next'} />
    </View>
  );
}

function PagerButton({ icon, title, disabled, onPress, trailing, testID }) {
  const p = useTheme();
  const color = disabled ? p.muted : p.primary;
  const glyph = <Ionicons name={icon} size={18} color={color} />;
  return (
    <Pressable
      testID={testID}
      disabled={Boolean(disabled)}
      onPress={() => {
        if (!disabled) onPress();
      }}
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled: Boolean(disabled) }}
      style={({ pressed }) => ({ minHeight: MIN_TOUCH, minWidth: 96, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.xs, paddingHorizontal: spacing.md, borderRadius: radius.lg, backgroundColor: p.surfaceAlt, opacity: disabled ? 0.5 : pressed ? 0.7 : 1 })}
    >
      {trailing ? null : glyph}
      <Text maxFontSizeMultiplier={MAX_FONT_SCALE} style={{ color, ...type.callout, fontWeight: '600' }}>
        {title}
      </Text>
      {trailing ? glyph : null}
    </Pressable>
  );
}

/**
 * Two columns side by side on tablets and wide windows (the first one wider), stacked on phones. Each child of
 * `start` and `end` keeps the screen's vertical rhythm.
 */
export function Columns({ start, end, testID }) {
  const wide = useIsWide();
  if (!wide) {
    return (
      <View testID={testID} style={{ gap: spacing.md }}>
        {start}
        {end}
      </View>
    );
  }
  return (
    <View testID={testID} style={{ flexDirection: 'row', gap: spacing.xl, alignItems: 'flex-start' }}>
      <View style={{ flex: 3, minWidth: 0, gap: spacing.md }}>{start}</View>
      <View style={{ flex: 2, minWidth: 0, gap: spacing.md }}>{end}</View>
    </View>
  );
}
