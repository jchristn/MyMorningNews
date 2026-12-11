// Design tokens for the app. Colors mirror the dashboard's palette (dashboard/src/index.css, light and dark) and the
// brand (blue primary, the sunrise gold of the sun in assets/glyph.png, and its gray). Component styles use only
// these values: the type scale, the spacing scale, radii, elevation, and color roles below.

/** Brand colors: blue primary (lighter on dark surfaces), the logo's sunrise gold and gray, and the splash backgrounds. */
export const brand = Object.freeze({
  blue: '#2563eb',
  blueOnDark: '#60a5fa',
  gold: '#f2b705',
  gray: '#646464',
  splashLight: '#ffffff',
  splashDark: '#0f172a',
});

/**
 * Color roles. `bg` is the grouped page background, `surface` a card on it, `surfaceAlt` a filled control or a
 * recessed area, `separator` the hairline between rows, `text` / `textSecondary` / `muted` the three text levels,
 * and each tone has a strong color and a soft fill for icon tiles, badges, and banners.
 */
export const light = Object.freeze({
  dark: false,
  primary: '#2563eb',
  primaryStrong: '#1d4ed8',
  primarySoft: '#e3ecfd',
  onPrimary: '#ffffff',
  accent: '#6b4fd8',
  accentSoft: '#eeeafc',
  gold: '#b98900',
  goldSoft: '#fdf4d6',
  success: '#1f9d55',
  successSoft: '#e4f5eb',
  warning: '#9a6a03',
  warningSoft: '#fdf4dd',
  danger: '#d23f3f',
  dangerSoft: '#fdeaea',
  info: '#0f8fb3',
  infoSoft: '#e3f4fa',
  bg: '#f3f5f9',
  surface: '#ffffff',
  surfaceAlt: '#eef1f6',
  border: '#e2e8f0',
  borderStrong: '#cbd5e1',
  separator: '#e7ebf1',
  text: '#0f172a',
  textSecondary: '#3f4b5e',
  muted: '#5b6b82',
  overlay: 'rgba(15, 23, 42, 0.5)',
  shadow: '#0f172a',
  brand: brand.blue,
  heroStart: '#2563eb',
  heroEnd: '#1e40af',
  onHero: '#ffffff',
  onHeroMuted: 'rgba(255, 255, 255, 0.82)',
  chart: ['#2563eb', '#1f9d55', '#c98a04', '#d23f3f', '#6b4fd8', '#0f8fb3', '#c0569a', '#64748b'],
});

export const dark = Object.freeze({
  dark: true,
  primary: '#60a5fa',
  primaryStrong: '#93c5fd',
  primarySoft: 'rgba(96, 165, 250, 0.16)',
  onPrimary: '#0b1224',
  accent: '#9a85f0',
  accentSoft: 'rgba(154, 133, 240, 0.16)',
  gold: '#f2b705',
  goldSoft: 'rgba(242, 183, 5, 0.14)',
  success: '#3cc47c',
  successSoft: 'rgba(60, 196, 124, 0.14)',
  warning: '#e3a92b',
  warningSoft: 'rgba(227, 169, 43, 0.14)',
  danger: '#ef6464',
  dangerSoft: 'rgba(239, 100, 100, 0.14)',
  info: '#3bb4d6',
  infoSoft: 'rgba(59, 180, 214, 0.14)',
  bg: '#0b1222',
  surface: '#141d31',
  surfaceAlt: '#1c2740',
  border: '#24314b',
  borderStrong: '#384a6b',
  separator: '#222e46',
  text: '#e8edf5',
  textSecondary: '#c3cddb',
  muted: '#94a3b8',
  overlay: 'rgba(2, 6, 23, 0.65)',
  shadow: '#000000',
  brand: brand.blueOnDark,
  heroStart: '#1d3a8a',
  heroEnd: '#172554',
  onHero: '#ffffff',
  onHeroMuted: 'rgba(255, 255, 255, 0.78)',
  chart: ['#60a5fa', '#3cc47c', '#e3a92b', '#ef6464', '#9a85f0', '#3bb4d6', '#e07ab8', '#94a3b8'],
});

/** Spacing scale (points). Screens use `lg` gutters, `xl` between sections, and `sm` / `md` inside a group. */
export const spacing = Object.freeze({ xxs: 2, xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32, xxxl: 48 });

/** Corner radii. Cards and grouped lists use `xl`, buttons and fields `lg`, chips and badges `pill`. */
export const radius = Object.freeze({ sm: 6, md: 10, lg: 12, xl: 16, xxl: 22, pill: 999 });

/**
 * Type scale (size and line height, points, before Dynamic Type). Close to the iOS text styles, which Material's
 * scale also matches at these sizes.
 */
export const type = Object.freeze({
  largeTitle: { fontSize: 32, lineHeight: 39, fontWeight: '800', letterSpacing: -0.4 },
  title1: { fontSize: 26, lineHeight: 32, fontWeight: '700', letterSpacing: -0.3 },
  title2: { fontSize: 21, lineHeight: 27, fontWeight: '700', letterSpacing: -0.2 },
  title3: { fontSize: 18, lineHeight: 24, fontWeight: '600' },
  headline: { fontSize: 16, lineHeight: 22, fontWeight: '600' },
  body: { fontSize: 16, lineHeight: 23 },
  callout: { fontSize: 15, lineHeight: 21 },
  subhead: { fontSize: 14, lineHeight: 19 },
  footnote: { fontSize: 13, lineHeight: 18 },
  caption: { fontSize: 12, lineHeight: 16 },
  overline: { fontSize: 12, lineHeight: 16, fontWeight: '700', letterSpacing: 0.8 },
});

/** Legacy font sizes, kept for the few components that set a size directly. */
export const font = Object.freeze({ small: 13, body: 16, title: 18, heading: 26, mono: 13 });

/** Elevation: a soft shadow on light surfaces; dark surfaces separate by tone and a hairline instead. */
export function elevation(p, level = 1) {
  if (p.dark || level <= 0) return null;
  const levels = {
    1: { shadowOpacity: 0.05, shadowRadius: 6, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
    2: { shadowOpacity: 0.09, shadowRadius: 14, shadowOffset: { width: 0, height: 4 }, elevation: 3 },
    3: { shadowOpacity: 0.16, shadowRadius: 24, shadowOffset: { width: 0, height: 10 }, elevation: 6 },
  };
  return { shadowColor: p.shadow, ...(levels[level] || levels[1]) };
}

/** Minimum touch target (points), per the Human Interface Guidelines and Material. */
export const MIN_TOUCH = 44;

/** Windows this wide or wider (points) use split views and the persistent mini player. */
export const WIDE_BREAKPOINT = 768;

/** Widest a single column of content gets on tablets: lines stay readable, controls stay grouped. */
export const CONTENT_MAX_WIDTH = 760;

/** Widest a dashboard-style page (Today, Insights) gets on tablets, where it lays out in two columns. */
export const WIDE_CONTENT_MAX_WIDTH = 1120;

/** Size (points) of the glyph on the native splash screen and the launch hand-off that continues it. */
export const SPLASH_LOGO_SIZE = 160;
