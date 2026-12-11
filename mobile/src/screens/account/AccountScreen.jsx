import React, { useState } from 'react';
import { I18nManager, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { SplitView } from '@/components/SplitView';
import { Button, Card, ListRow, PageTitle, Screen, SectionHeader, T } from '@/components/ui';
import { displayName } from '@/lib/format';
import { UsageScreen } from '@/screens/insights/UsageScreen';
import { useAuth } from '@/state/AuthContext';
import { usePrefs } from '@/state/PrefsContext';
import { useIsWide } from '@/state/useLayout';
import { useTheme } from '@/theme/ThemeContext';
import { spacing } from '@/theme/palette';
import { useServer } from '@/state/ServerContext';
import { DeleteSection, ExportSection } from './DataSections';
import { AboutSection, ServerSection } from './InfoSections';
import { NotificationsSection } from './NotificationsSection';
import { PasswordSection } from './PasswordSection';
import { PlanSection, RedeemSection } from './PlanSections';
import { BillingSection } from './BillingSection';
import { ProvidersSection } from './ProvidersSection';
import { DevPlayerScreen, DownloadsScreen, EpisodesScreen } from '../listen/ListenScreens';
import { PodcastSection } from './PodcastSection';
import { AppearanceSection, LanguageSection, SecuritySection } from './PreferenceSections';
import { ProfileSection } from './ProfileSection';
import { TopicSlotsSection } from './TopicSlotsSection';
import { useSignOut } from './useSignOut';

/**
 * Account sections, in menu order. Each has a route under /account and renders beside the menu on tablets. `hidden`
 * sections have a route but no menu row (Redeem opens from Plan and from links; Topics that keep running opens from Plan and from the Topics banner; Email is the old address of the email
 * switches, which now live in Notifications); `requires: 'audio'` hides a row when the server has audio turned off.
 */
export const ACCOUNT_SECTIONS = [
  { key: 'profile', icon: 'person-outline', group: 'account', tone: 'primary', Component: ProfileSection },
  { key: 'password', icon: 'key-outline', group: 'account', tone: 'neutral', Component: PasswordSection },
  { key: 'plan', icon: 'ribbon-outline', group: 'account', tone: 'gold', Component: PlanSection },
  { key: 'billing', icon: 'card-outline', group: 'account', tone: 'success', Component: BillingSection },
  { key: 'providers', icon: 'key-outline', group: 'account', tone: 'accent', Component: ProvidersSection },
  { key: 'redeem', icon: 'gift-outline', group: 'account', Component: RedeemSection, hidden: true },
  { key: 'slots', icon: 'reorder-four-outline', group: 'account', Component: TopicSlotsSection, hidden: true },
  { key: 'usage', icon: 'stats-chart-outline', group: 'account', tone: 'info', Component: UsageScreen },
  { key: 'notifications', icon: 'notifications-outline', group: 'delivery', tone: 'danger', Component: NotificationsSection },
  { key: 'email', icon: 'mail-outline', group: 'delivery', Component: NotificationsSection, hidden: true },
  { key: 'episodes', icon: 'headset-outline', group: 'listening', tone: 'accent', Component: EpisodesScreen, requires: 'audio' },
  { key: 'downloads', icon: 'download-outline', group: 'listening', tone: 'success', Component: DownloadsScreen },
  { key: 'podcast', icon: 'radio-outline', group: 'listening', tone: 'accent', Component: PodcastSection, requires: 'audio' },
  { key: 'developer', icon: 'construct-outline', group: 'listening', tone: 'neutral', Component: DevPlayerScreen, requires: 'dev' },
  { key: 'language', icon: 'language-outline', group: 'app', tone: 'info', Component: LanguageSection },
  { key: 'appearance', icon: 'contrast-outline', group: 'app', tone: 'neutral', Component: AppearanceSection },
  { key: 'security', icon: 'finger-print-outline', group: 'app', tone: 'success', Component: SecuritySection },
  { key: 'server', icon: 'server-outline', group: 'app', tone: 'neutral', Component: ServerSection },
  { key: 'about', icon: 'information-circle-outline', group: 'app', tone: 'primary', Component: AboutSection },
  { key: 'export', icon: 'archive-outline', group: 'data', tone: 'neutral', Component: ExportSection },
  { key: 'delete', icon: 'trash-outline', group: 'data', Component: DeleteSection, destructive: true },
];

const GROUPS = ['account', 'listening', 'delivery', 'app', 'data'];

/** Up to two initials for the avatar: first and last name, or the first letter of the email. */
export function initials(user) {
  if (!user) return '';
  const letters = [user.firstName, user.lastName].filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim()[0]);
  if (letters.length) return letters.slice(0, 2).join('').toUpperCase();
  return user.email ? user.email[0].toUpperCase() : '';
}

/** Menu rows for the server's switches (client config). */
export function visibleSections(config) {
  const audio = !config || config.audioEnabled !== false;
  return ACCOUNT_SECTIONS.filter((s) => !s.hidden && (s.requires !== 'audio' || audio) && (s.requires !== 'dev' || __DEV__));
}

/**
 * Account: profile, password, plan and promotional codes, usage, Listening (every episode, downloads, podcast feeds, and
 * in development builds the test-tone player), notifications (email, phone, and in-app), language, theme, lock,
 * server, about, export, delete, and sign out.
 */
export function AccountScreen() {
  const p = useTheme();
  const { t } = useTranslation();
  const { state } = useAuth();
  const { prefs } = usePrefs();
  const { config } = useServer();
  const sections = visibleSections(config);
  const wide = useIsWide();
  const signOut = useSignOut();
  const [selected, setSelected] = useState('profile');
  const [signingOut, setSigningOut] = useState(false);

  const open = (key) => (wide ? setSelected(key) : router.push('/account/' + key));
  const name = displayName(state.user);
  const menu = (
    <Screen testID="account-screen">
      <PageTitle title={t('mobile.tabs.account')} />
      <Card onPress={() => open('profile')} accessibilityLabel={[name, state.user && state.user.email].filter(Boolean).join(', ')} testID="account-profile-card" style={[{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }, wide && selected === 'profile' ? { backgroundColor: p.primarySoft } : null]}>
        <View style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: p.primary, alignItems: 'center', justifyContent: 'center' }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <T variant="title2" style={{ color: p.onPrimary }}>
            {initials(state.user)}
          </T>
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <T variant="headline" numberOfLines={1}>
            {name}
          </T>
          {state.user && state.user.email ? (
            <T variant="small" numberOfLines={1}>
              {state.user.email}
            </T>
          ) : null}
          <T variant="caption" numberOfLines={1}>
            {prefs.serverUrl}
          </T>
        </View>
        <Ionicons name={I18nManager.isRTL ? 'chevron-back' : 'chevron-forward'} size={18} color={p.borderStrong} />
      </Card>
      {GROUPS.map((group) => (
        <View key={group} style={{ gap: spacing.sm }}>
          <SectionHeader title={t('mobile.account.groups.' + group)} />
          <Card>
            {sections.filter((s) => s.group === group).map((s) => (
              <ListRow key={s.key} testID={'account-' + s.key} icon={s.icon} iconTone={s.tone} title={t('mobile.account.sections.' + s.key)} destructive={s.destructive} selected={wide && selected === s.key} onPress={() => open(s.key)} />
            ))}
          </Card>
        </View>
      ))}
      <Button
        title={t('mobile.account.signOut')}
        kind="secondary"
        style={{ marginTop: spacing.md }}
        icon="log-out-outline"
        busy={signingOut}
        testID="sign-out"
        onPress={() => {
          setSigningOut(true);
          void signOut().finally(() => setSigningOut(false));
        }}
      />
    </Screen>
  );
  const Section = (ACCOUNT_SECTIONS.find((s) => s.key === selected) || ACCOUNT_SECTIONS[0]).Component;
  return <SplitView list={menu} detail={<Section key={selected} />} />;
}
