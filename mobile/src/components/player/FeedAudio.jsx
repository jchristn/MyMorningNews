import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, Image, Pressable, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useFocusEffect } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { mediaApi } from '@/api/research';
import { formatDate, formatDateTime } from '@/lib/format';
import { isActive } from '@/player/machine';
import { usePlayer } from '@/player/PlayerContext';
import { useCatalogPlayer } from '@/player/useCatalogPlayer';
import { useEpisodePlayer } from '@/player/useEpisodePlayer';
import { useAuth } from '@/state/AuthContext';
import { useTheme } from '@/theme/ThemeContext';
import { MIN_TOUCH, radius, spacing } from '@/theme/palette';
import { Card, T } from '../ui';
import { makeAudioError, useAudioEnabled } from './BriefingAudio';

/** Drawn size of the round play control (points); its hit area is at least MIN_TOUCH. */
const CONTROL_SIZE = 40;

/** Normalized title for spotting entries that read the same. */
const sameTitle = (title) => String(title || '').trim().toLowerCase();

/**
 * When an entry happened, for a feed row. Entries whose title repeats in `items` (two editions composed for the same
 * date, for example) get the date and time so they do not look like duplicates; the rest get `style` ('date' or
 * 'dateTime'). `when(item)` returns the timestamp to show.
 */
export function feedWhen(item, items, language, when, style = 'date') {
  const value = when(item);
  if (!value) return null;
  const key = sameTitle(item.title);
  const repeated = (items || []).filter((other) => sameTitle(other.title) === key).length > 1;
  return repeated || style === 'dateTime' ? formatDateTime(value, language) : formatDate(value, language);
}

/**
 * The briefing IDs downloaded on this device, read again whenever the screen comes into focus. `version` changes
 * after a download is added or removed elsewhere in the app.
 */
export function useDownloadedIds() {
  const { downloads } = usePlayer();
  const [ids, setIds] = useState(() => new Set());
  useFocusEffect(
    useCallback(() => {
      let alive = true;
      void downloads
        .list()
        .then((items) => {
          if (alive) setIds(new Set((items || []).map((d) => d.id)));
        })
        .catch(() => undefined);
      return () => {
        alive = false;
      };
    }, [downloads]),
  );
  return ids;
}

/**
 * A round play or pause control for a feed row: 40 points drawn, 44 points to touch. `state` is 'play', 'pause',
 * 'make' (no audio yet; makes it), 'making' (audio is being made), or 'busy'.
 */
export function PlayControl({ state, onPress, accessibilityLabel, testID }) {
  const p = useTheme();
  const icons = { play: 'play', pause: 'pause', make: 'mic-outline', making: 'hourglass-outline' };
  const filled = state === 'play' || state === 'pause';
  const slop = (MIN_TOUCH - CONTROL_SIZE) / 2;
  return (
    <Pressable
      testID={testID}
      onPress={state === 'busy' ? undefined : onPress}
      hitSlop={{ top: slop, bottom: slop, left: slop, right: slop }}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ busy: state === 'busy' || state === 'making' }}
      style={({ pressed }) => ({
        width: CONTROL_SIZE,
        height: CONTROL_SIZE,
        borderRadius: CONTROL_SIZE / 2,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: state === 'pause' ? p.primary : filled ? p.primarySoft : p.surfaceAlt,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      {state === 'busy' ? (
        <ActivityIndicator size="small" color={p.primary} />
      ) : (
        <Ionicons name={icons[state]} size={18} color={state === 'pause' ? p.onPrimary : filled ? p.primary : p.muted} style={state === 'play' ? { marginStart: 2 } : null} />
      )}
    </Pressable>
  );
}

/**
 * Play state and actions for one briefing in a feed: play or pause its audio (the downloaded file when there is one),
 * or make audio when it has none and the server makes audio. Returns `{ state, label, onPress }` for PlayControl, or
 * null when the briefing has no audio and none can be made.
 */
export function useBriefingPlayback(briefing) {
  const { t } = useTranslation();
  const { client } = useAuth();
  const { state, service } = usePlayer();
  const play = useEpisodePlayer();
  const enabled = useAudioEnabled();
  const [busy, setBusy] = useState(false);
  const [making, setMaking] = useState(false);
  if (!briefing) return null;
  const mediaId = briefing.mediaAssetId || null;
  const current = Boolean(state.track && ((mediaId && state.track.mediaId === mediaId) || state.track.briefingId === briefing.id));
  const playing = current && isActive(state);
  if (mediaId) {
    return {
      state: busy ? 'busy' : playing ? 'pause' : 'play',
      label: playing ? t('mobile.feed.pause', { title: briefing.title }) : t('mobile.feed.play', { title: briefing.title }),
      onPress: async () => {
        if (current) {
          service.toggle();
          return;
        }
        setBusy(true);
        try {
          await play({ id: mediaId, briefingId: briefing.id });
        } catch (e) {
          Alert.alert(t('mobile.feed.playFailed'), e.message);
        } finally {
          setBusy(false);
        }
      },
    };
  }
  if (!enabled || briefing.status !== 'Ready') return null;
  if (making) return { state: 'making', label: t('mobile.feed.making', { title: briefing.title }), onPress: () => router.push('/today/briefings/' + encodeURIComponent(briefing.id)) };
  return {
    state: busy ? 'busy' : 'make',
    label: t('mobile.feed.make', { title: briefing.title }),
    onPress: async () => {
      setBusy(true);
      try {
        await mediaApi.make(client, briefing.id);
        setMaking(true);
      } catch (e) {
        if (e && e.code === 'AudioInProgress') setMaking(true);
        else Alert.alert(t('mobile.audio.make'), makeAudioError(e, t));
      } finally {
        setBusy(false);
      }
    },
  };
}

/** The play control for one briefing row (nothing when it has no audio and none can be made). */
export function BriefingPlayControl({ briefing, testID }) {
  const playback = useBriefingPlayback(briefing);
  if (!playback) return null;
  return <PlayControl state={playback.state} onPress={() => void playback.onPress()} accessibilityLabel={playback.label} testID={testID} />;
}

/** The play control for a shared system briefing issue with audio (nothing for an issue without audio). */
export function IssuePlayControl({ issue, testID }) {
  const { t } = useTranslation();
  const { state, service } = usePlayer();
  const play = useCatalogPlayer();
  const [busy, setBusy] = useState(false);
  if (!issue || !issue.audioPath) return null;
  const current = Boolean(state.track && state.track.catalogIssueId === issue.id);
  const playing = current && isActive(state);
  const press = async () => {
    if (current) {
      service.toggle();
      return;
    }
    setBusy(true);
    try {
      await play(issue);
    } catch (e) {
      Alert.alert(t('mobile.feed.playFailed'), e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <PlayControl
      state={busy ? 'busy' : playing ? 'pause' : 'play'}
      onPress={() => void press()}
      accessibilityLabel={playing ? t('mobile.feed.pause', { title: issue.title }) : t('mobile.feed.play', { title: issue.title })}
      testID={testID}
    />
  );
}

/**
 * What is playing or paused, with play and pause in place and the full player a tap away. Nothing when no track is
 * loaded.
 */
export function NowPlayingCard() {
  const p = useTheme();
  const { t } = useTranslation();
  const { state, service } = usePlayer();
  if (!state.track) return null;
  const playing = isActive(state);
  return (
    <Card testID="now-playing" style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
      <Pressable
        onPress={() => router.push('/listen/player')}
        accessibilityRole="button"
        accessibilityLabel={t('mobile.player.openPlayer', { title: state.track.title })}
        style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: spacing.md }}
        testID="now-playing-open"
      >
        <Image source={require('../../../assets/images/glyph.png')} style={{ width: 52, height: 52, borderRadius: radius.lg, backgroundColor: p.surfaceAlt }} accessible={false} />
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <T variant="overline">{playing ? t('mobile.player.nowPlaying') : t('mobile.feed.paused')}</T>
          <T variant="headline" numberOfLines={2}>
            {state.track.title}
          </T>
        </View>
      </Pressable>
      <PlayControl state={playing ? 'pause' : 'play'} onPress={() => service.toggle()} accessibilityLabel={playing ? t('mobile.player.pause') : t('mobile.player.play')} testID="now-playing-toggle" />
    </Card>
  );
}
