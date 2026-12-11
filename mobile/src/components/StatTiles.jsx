import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '@/theme/ThemeContext';
import { elevation, radius, spacing } from '@/theme/palette';
import { T } from './ui';

/**
 * Headline numbers as tiles that wrap two or more per row (plan section 25.6 "stat tiles"): a small label, the
 * number large, and an optional detail line. Each tile is one accessibility element that reads its label, value, and
 * detail.
 *
 * @param {{ tiles: { key: string, label: string, value: string, detail?: string }[], testID?: string }} props
 */
export function StatTiles({ tiles, testID }) {
  const p = useTheme();
  return (
    <View testID={testID} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
      {(tiles || []).map((tile) => (
        <View
          key={tile.key}
          testID={'tile-' + tile.key}
          accessible
          accessibilityLabel={[tile.label, tile.value, tile.detail].filter(Boolean).join(', ')}
          style={[
            { flexGrow: 1, flexBasis: 140, backgroundColor: p.surface, borderColor: p.border, borderWidth: p.dark ? StyleSheet.hairlineWidth : 0, borderRadius: radius.xl, padding: spacing.md + 2, gap: spacing.xxs },
            elevation(p, 1),
          ]}
        >
          <T variant="footnote" numberOfLines={2} style={{ fontWeight: '600' }}>
            {tile.label}
          </T>
          <T variant="title1" style={{ fontVariant: ['tabular-nums'] }}>
            {tile.value}
          </T>
          {tile.detail ? <T variant="caption">{tile.detail}</T> : null}
        </View>
      ))}
    </View>
  );
}
