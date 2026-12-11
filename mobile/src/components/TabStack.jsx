import React from 'react';
import { Stack } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/theme/ThemeContext';

/**
 * A native stack with themed headers. `titles` maps route names to header titles; routes not listed take
 * their title from the screen (`<Stack.Screen options>`). `headerRight` maps route names to a component shown at the
 * end of that route's header (the notification bell on Today).
 */
export function TabStack({ titles, modal = [], headerRight = {}, options = {} }) {
  const p = useTheme();
  const { t } = useTranslation();
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: p.bg },
        headerShadowVisible: false,
        headerTintColor: p.primary,
        headerTitleStyle: { color: p.text, fontWeight: '600' },
        contentStyle: { backgroundColor: p.bg },
        headerBackTitle: t('mobile.common.back'),
      }}
    >
      {Object.entries(titles).map(([name, title]) => (
        <Stack.Screen key={name} name={name} options={{ title, presentation: modal.includes(name) ? 'modal' : 'card', headerRight: headerRight[name], ...options[name] }} />
      ))}
    </Stack>
  );
}
