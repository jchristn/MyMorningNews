import React from 'react';
import { View } from 'react-native';
import { BottomTabBar, Tabs } from 'expo-router/js-tabs';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ConnectionBanner } from '@/components/ConnectionBanner';
import { MiniPlayer } from '@/components/player/MiniPlayer';
import { useTheme } from '@/theme/ThemeContext';

/** Tab icons: outlined when idle, filled when selected (as the iOS and Material tab bars do). */
const ICONS = {
  today: ['sunny-outline', 'sunny'],
  topics: ['list-outline', 'list'],
  insights: ['analytics-outline', 'analytics'],
  account: ['person-circle-outline', 'person-circle'],
};

/**
 * Four root tabs (Today, Topics, Insights, Account; Listen was merged into Today, where every briefing plays in place). Each root page draws its own large title (PageTitle) below the status bar, so the tab header is
 * hidden and the scene starts under the safe area. Secondary pages are pushed on the parent stack to preserve their
 * entry point.
 */
export default function AppLayout() {
  const p = useTheme();
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const tab = (name, title) => (
    <Tabs.Screen
      name={name + '/index'}
      options={{
        title,
        tabBarAccessibilityLabel: title,
        tabBarIcon: ({ color, size, focused }) => <Ionicons name={ICONS[name][focused ? 1 : 0]} color={color} size={size} />,
      }}
    />
  );
  return (
      <Tabs
        backBehavior="history"
        initialRouteName="today/index"
        tabBar={(props) => (
          <View>
            <ConnectionBanner />
            <MiniPlayer />
            <BottomTabBar {...props} />
          </View>
        )}
        screenOptions={{
          headerShown: false,
          tabBarActiveTintColor: p.primary,
          tabBarInactiveTintColor: p.muted,
          tabBarLabelStyle: { fontSize: 11, fontWeight: '600' },
          tabBarStyle: { backgroundColor: p.surface, borderTopColor: p.separator },
          sceneStyle: { backgroundColor: p.bg, paddingTop: insets.top },
        }}
      >
        {tab('today', t('mobile.tabs.today'))}
        {tab('topics', t('mobile.tabs.topics'))}
        {tab('insights', t('mobile.tabs.insights'))}
        {tab('account', t('mobile.tabs.account'))}
      </Tabs>
  );
}
