import React from 'react';
import { I18nManager, RefreshControl, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { ResourceView } from '@/components/states';
import { Badge, Card, Screen, T } from '@/components/ui';
import { useResource } from '@/state/useResource';
import { useTheme } from '@/theme/ThemeContext';
import { spacing } from '@/theme/palette';

/**
 * A detail screen for one API read: pull to refresh, and the loading, error, "later server update", and not found
 * states. `children(data, resource)` renders the content; `resource.setData` applies an action's result and
 * `resource.poll()` refetches quietly.
 */
export function DetailScreen({ load, deps, feature, children, testID, scrollRef }) {
  const p = useTheme();
  const resource = useResource(load, deps);
  return (
    <Screen testID={testID} scrollRef={scrollRef} refreshControl={<RefreshControl refreshing={resource.refreshing} onRefresh={resource.reload} tintColor={p.primary} />}>
      <ResourceView resource={resource} feature={feature}>
        {(data) => children(data, resource)}
      </ResourceView>
    </Screen>
  );
}

/** A detail header: badges above the title (status first), the title large, and an optional subtitle. */
export function DetailHeader({ title, subtitle, badges }) {
  return (
    <View style={{ gap: spacing.sm, paddingBottom: spacing.xs }}>
      <T variant="title1" selectable>
        {title}
      </T>
      {subtitle ? <T variant="subhead">{subtitle}</T> : null}
      {badges && badges.filter(Boolean).length ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
          {badges.filter(Boolean).map((b) => (
            <Badge key={b.label} label={b.label} tone={b.tone} />
          ))}
        </View>
      ) : null}
    </View>
  );
}

/** A list item card: title, badges, and one or two lines of detail, with a chevron when it opens something. */
export function ItemCard({ title, badges, lines, onPress, selected, accessibilityLabel, testID, children }) {
  const p = useTheme();
  return (
    <Card onPress={onPress} accessibilityLabel={accessibilityLabel || title} testID={testID} style={selected ? { borderColor: p.primary, borderWidth: 1.5, backgroundColor: p.primarySoft } : null}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm }}>
        <T variant="headline" numberOfLines={3} style={{ flex: 1, minWidth: 0 }}>
          {title}
        </T>
        {onPress ? <Ionicons name={I18nManager.isRTL ? 'chevron-back' : 'chevron-forward'} size={18} color={p.borderStrong} style={{ marginTop: 2 }} /> : null}
      </View>
      {badges && badges.filter(Boolean).length ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
          {badges.filter(Boolean).map((b) => (
            <Badge key={b.label} label={b.label} tone={b.tone} />
          ))}
        </View>
      ) : null}
      {(lines || []).filter(Boolean).map((line, i) => (
        <T key={i} variant="small" numberOfLines={3}>
          {line}
        </T>
      ))}
      {children}
    </Card>
  );
}
