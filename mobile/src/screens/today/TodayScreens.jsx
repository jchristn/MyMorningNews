import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { listItems } from '@/api/client';
import { briefingsApi, editionsApi, mediaApi } from '@/api/research';
import { ChipGroup } from '@/components/Chips';
import { useAudioEnabled } from '@/components/player/BriefingAudio';
import { BriefingPlayControl, NowPlayingCard, feedWhen, useBriefingPlayback, useDownloadedIds } from '@/components/player/FeedAudio';
import { ResourceView } from '@/components/states';
import { Banner, BusyLine, Button, Card, Columns, IconTile, ListRow, PageTitle, Screen, SectionHeader, T } from '@/components/ui';
import { BRIEFING_STATUS_TONES, PENDING_BRIEFING_STATUSES } from '@/lib/enums';
import { displayName, formatDate, formatDateTime } from '@/lib/format';
import { useAuth } from '@/state/AuthContext';
import { usePolling } from '@/state/usePolling';
import { useResource } from '@/state/useResource';
import { useTheme } from '@/theme/ThemeContext';
import { MIN_TOUCH, brand, elevation, radius, spacing } from '@/theme/palette';
import { CatalogIssues } from '../catalog/CatalogScreens';
import { ItemCard } from '../common/DetailScreen';
import { EpisodeRow } from '../listen/ListenScreens';
import { TodayOverview } from '../insights/InsightsScreens';
import { NotificationBell } from '../notifications/NotificationsScreen';
import { ResourceListScreen } from '../common/ResourceListScreen';
import { TopicReviewBanner } from '../topics/TopicReviews';
import { BriefingDetail } from './BriefingDetail';
import { PushPromptCard } from './PushPromptCard';

const NEWEST = { pageNumber: 1, sortBy: 'createdUtc', sortDirection: 'Descending' };

export const briefingHref = (id) => '/today/briefings/' + encodeURIComponent(id);

/** How many recent briefings Today lists under the lead (every kind, newest first, the lead left out). */
export const TODAY_RECENT_COUNT = 6;

/**
 * Load what Today shows: the user's editions, the latest ready edition briefing (the lead), and the most recent
 * ready briefings of every kind (editions, topic runs, and one-time requests) other than the lead.
 */
export async function loadToday(client, userId) {
  const [editions, latest, recent] = await Promise.all([
    editionsApi.list(client, { pageNumber: 1, pageSize: 20, sortBy: 'createdUtc', sortDirection: 'Ascending' }),
    briefingsApi.list(client, { ...NEWEST, pageSize: 1, kind: 'Edition', status: 'Ready' }),
    briefingsApi.list(client, { ...NEWEST, pageSize: TODAY_RECENT_COUNT + 1, status: 'Ready' }),
  ]);
  // Administrators list every user's editions; Today composes the signed-in user's own.
  const all = listItems(editions);
  const mine = userId ? all.filter((e) => !e.userId || e.userId === userId) : all;
  const lead = listItems(latest)[0] || null;
  const others = listItems(recent).filter((b) => !lead || b.id !== lead.id).slice(0, TODAY_RECENT_COUNT);
  return { editions: mine.length ? mine : all, latest: lead, recent: others };
}

/**
 * Compose an edition now (`POST /v1.0/api/editions/{id}/compose`, 202 with the queued briefing) and poll the briefing
 * until it is ready or failed. `onReady(briefing)` runs once when it finishes.
 */
export function useCompose(onReady) {
  const { client } = useAuth();
  const [state, setState] = useState({ status: 'idle', briefing: null, error: null });
  const check = useCallback(async () => {
    if (!state.briefing) return;
    try {
      const detail = await briefingsApi.get(client, state.briefing.id);
      const b = detail.briefing;
      if (PENDING_BRIEFING_STATUSES.includes(b.status)) return;
      setState({ status: b.status === 'Ready' ? 'ready' : 'failed', briefing: b, error: b.errorMessage || null });
      if (onReady) onReady(b);
    } catch (error) {
      setState((s) => ({ ...s, status: 'failed', error: error.message }));
    }
  }, [client, state.briefing, onReady]);
  usePolling(check, state.status === 'composing', 2000);
  const compose = async (editionId) => {
    setState({ status: 'starting', briefing: null, error: null });
    try {
      const queued = await editionsApi.compose(client, editionId);
      setState({ status: PENDING_BRIEFING_STATUSES.includes(queued.status) ? 'composing' : queued.status === 'Ready' ? 'ready' : 'failed', briefing: queued, error: queued.errorMessage || null });
    } catch (error) {
      setState({ status: 'failed', briefing: null, error: error.message });
    }
  };
  return { ...state, compose };
}

/** Composing, done, or failed, for a compose started from Today or the edition screen. */
export function ComposeStatus({ compose }) {
  const { t } = useTranslation();
  if (compose.status === 'starting' || compose.status === 'composing') {
    return (
      <Banner kind="info" title={t('mobile.compose.composingTitle')} testID="compose-status">
        <BusyLine testID="compose-progress">{t('mobile.compose.composingBody')}</BusyLine>
      </Banner>
    );
  }
  if (compose.status === 'ready' && compose.briefing) {
    return (
      <Banner kind="success" title={t('mobile.compose.readyTitle')} testID="compose-status">
        <Button title={t('mobile.compose.open')} kind="secondary" onPress={() => router.push(briefingHref(compose.briefing.id))} testID="compose-open" />
      </Banner>
    );
  }
  if (compose.status === 'failed') {
    return (
      <Banner kind="danger" title={t('mobile.compose.failedTitle')} testID="compose-status">
        {compose.error || t('mobile.states.errorBody')}
      </Banner>
    );
  }
  return null;
}

/** The greeting key for the hour of the day: morning from 5 to 11, afternoon from 12 to 17, evening otherwise. */
export function greetingKey(date = new Date()) {
  const hour = date.getHours();
  if (hour >= 5 && hour < 12) return 'mobile.today.greeting';
  if (hour >= 12 && hour < 18) return 'mobile.today.greetingAfternoon';
  return 'mobile.today.greetingEvening';
}

/** The name Today greets: the first name when the profile has one, otherwise the display name. */
export function greetingName(user) {
  if (user && typeof user.firstName === 'string' && user.firstName.trim()) return user.firstName.trim();
  return displayName(user);
}

/** Shortcuts at the end of Today: one-time requests first, then the research lists. */
const SHORTCUTS = [
  { key: 'new-request', icon: 'sparkles-outline', tone: 'accent', title: 'mobile.requests.new', detail: 'mobile.requests.newHint', href: '/today/new-request', testID: 'today-new-request' },
  { key: 'requests', icon: 'file-tray-full-outline', tone: 'accent', title: 'mobile.requests.title', detail: 'mobile.requests.subtitle', href: '/today/requests' },
  { key: 'briefings', icon: 'albums-outline', tone: 'primary', title: 'mobile.briefings.title', detail: 'mobile.briefings.subtitle', href: '/today/briefings' },
  { key: 'findings', icon: 'search-outline', tone: 'info', title: 'mobile.findings.title', detail: 'mobile.findings.subtitle', href: '/today/findings' },
  { key: 'predictions', icon: 'trending-up-outline', tone: 'success', title: 'mobile.predictions.title', detail: 'mobile.predictions.subtitle', href: '/today/predictions' },
  { key: 'suggestions', icon: 'bulb-outline', tone: 'gold', title: 'mobile.suggestions.title', detail: 'mobile.suggestions.subtitle', href: '/today/suggestions' },
];

/** The top of Today: the date, the greeting as the page title, and the notifications bell. */
function TodayHeader({ user }) {
  const { t, i18n } = useTranslation();
  return <PageTitle testID="today-header" eyebrow={formatDate(new Date(), i18n.language, { weekday: 'long', month: 'long', day: 'numeric' })} title={t(greetingKey(), { name: greetingName(user) })} right={<NotificationBell />} />;
}

/**
 * The lead card: the latest ready edition briefing on the brand panel, with Read now as the screen's one primary
 * action. Without one it says what happens next and, when there is no edition yet, offers topics.
 */
function LatestCard({ latest, hasEditions }) {
  const p = useTheme();
  const { t, i18n } = useTranslation();
  if (!latest) {
    return (
      <Card testID="today-latest-empty" style={{ alignItems: 'center', paddingVertical: spacing.xl, gap: spacing.md }}>
        <IconTile icon="newspaper-outline" size={56} />
        <T variant="title3" style={{ textAlign: 'center' }}>
          {t('mobile.today.emptyTitle')}
        </T>
        <T variant="muted" style={{ textAlign: 'center' }}>
          {hasEditions ? t('mobile.today.emptyComposeBody') : t('mobile.today.emptyBody')}
        </T>
        {hasEditions ? null : <Button title={t('mobile.today.emptyAction')} onPress={() => router.push('/topics')} />}
      </Card>
    );
  }
  const meta = [formatDate(latest.composedUtc || latest.createdUtc, i18n.language, { dateStyle: 'full' }), latest.readMinutes ? t('mobile.reader.readMinutes', { count: latest.readMinutes }) : null].filter(Boolean).join(' · ');
  const open = () => router.push(briefingHref(latest.id));
  return (
    <View testID="today-latest-card" style={[{ backgroundColor: p.heroStart, borderRadius: radius.xxl, padding: spacing.xl, gap: spacing.md, overflow: 'hidden' }, elevation(p, 2)]}>
      <View style={{ position: 'absolute', top: -70, end: -50, width: 200, height: 200, borderRadius: 100, backgroundColor: p.onHero, opacity: 0.08 }} />
      <View style={{ position: 'absolute', bottom: -90, start: -60, width: 220, height: 220, borderRadius: 110, backgroundColor: p.heroEnd, opacity: 0.6 }} />
      <Pressable testID="today-latest" onPress={open} accessibilityRole="button" accessibilityLabel={t('mobile.today.openBriefing', { title: latest.title })} style={({ pressed }) => ({ gap: spacing.md, opacity: pressed ? 0.85 : 1 })}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
          <Ionicons name="sunny" size={16} color={brand.gold} />
          <T variant="overline" style={{ color: p.onHeroMuted }}>
            {t('mobile.today.latest')}
          </T>
        </View>
        <T variant="title1" style={{ color: p.onHero }} numberOfLines={4}>
          {latest.title}
        </T>
        <T variant="subhead" style={{ color: p.onHeroMuted }}>
          {meta}
        </T>
      </Pressable>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.xs }}>
        <HeroButton icon="book-outline" title={t('mobile.today.read')} onPress={open} filled testID="today-latest-read" />
        <HeroListen briefing={latest} />
      </View>
    </View>
  );
}

/** A pill on the hero panel: filled white (the primary action) or outlined. */
function HeroButton({ icon, title, onPress, filled, busy, accessibilityLabel, testID }) {
  const p = useTheme();
  const color = filled ? p.heroStart : p.onHero;
  return (
    <Pressable
      testID={testID}
      onPress={busy ? undefined : onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel || title}
      accessibilityState={{ busy: Boolean(busy) }}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, backgroundColor: filled ? p.onHero : 'transparent', borderColor: p.onHeroMuted, borderWidth: filled ? 0 : 1.5, borderRadius: radius.pill, paddingHorizontal: spacing.lg, minHeight: MIN_TOUCH, opacity: pressed ? 0.8 : 1 })}
    >
      {busy ? <ActivityIndicator size="small" color={color} /> : <Ionicons name={icon} size={18} color={color} />}
      <T variant="headline" style={{ color }}>
        {title}
      </T>
    </Pressable>
  );
}

/** Listen on the hero: play or pause the lead briefing's audio, or make it when there is none yet. */
function HeroListen({ briefing }) {
  const { t } = useTranslation();
  const playback = useBriefingPlayback(briefing);
  if (!playback) return null;
  const titles = { play: t('mobile.briefing.listen'), busy: t('mobile.briefing.listen'), pause: t('mobile.player.pause'), make: t('mobile.audio.make'), making: t('mobile.feed.makingShort') };
  const icons = { play: 'play', busy: 'play', pause: 'pause', make: 'mic-outline', making: 'hourglass-outline' };
  return <HeroButton icon={icons[playback.state]} title={titles[playback.state]} busy={playback.state === 'busy'} onPress={() => void playback.onPress()} accessibilityLabel={playback.label} testID="today-latest-listen" />;
}

/** How many ready episodes Today offers under the recent briefings. */
export const TODAY_EPISODE_COUNT = 3;

/**
 * The newest ready episodes that are not already on Today as a briefing (audio is often made for older briefings), so
 * there is always something to play here; See all opens every episode in Account > Listening. Nothing when there are
 * none or the server has no audio.
 */
function RecentEpisodes({ exclude }) {
  const { t } = useTranslation();
  const { client } = useAuth();
  const enabled = useAudioEnabled();
  const [error, setError] = useState(null);
  const episodes = useResource(() => (enabled ? mediaApi.list(client, { pageNumber: 1, pageSize: TODAY_EPISODE_COUNT + 6, sortBy: 'CreatedUtc', sortDirection: 'Descending', status: 'Ready' }) : Promise.resolve(null)), [client, enabled]);
  const items = listItems(episodes.data)
    .filter((m) => (m.status === 'Ready' || !m.status) && !(m.briefingId && exclude.has(m.briefingId)))
    .slice(0, TODAY_EPISODE_COUNT);
  if (!items.length) return null;
  return (
    <View style={{ gap: spacing.sm }} testID="today-episodes">
      <SectionHeader title={t('mobile.today.episodes')} actionLabel={t('mobile.common.seeAll')} onAction={() => router.push('/account/episodes')} actionTestID="today-episodes-all" />
      {error ? <Banner kind="danger">{error}</Banner> : null}
      <Card>
        {items.map((m) => (
          <EpisodeRow key={m.id} episode={m} items={items} onError={setError} />
        ))}
      </Card>
    </View>
  );
}

/** Recent briefings of every kind, each with its play control and whether it is downloaded on this device. */
function RecentBriefings({ items }) {
  const { t, i18n } = useTranslation();
  const downloaded = useDownloadedIds();
  return (
    <>
      <SectionHeader title={t('mobile.today.recentRuns')} actionLabel={t('mobile.common.seeAll')} onAction={() => router.push('/today/briefings')} />
      <Card testID="today-runs">
        {items.map((b) => {
          const when = feedWhen(b, items, i18n.language, (x) => x.composedUtc || x.createdUtc, 'dateTime');
          const detail = [when, downloaded.has(b.id) ? t('mobile.feed.downloaded') : null].filter(Boolean).join(' · ');
          return (
            <ListRow
              key={b.id}
              testID={'today-briefing-' + b.id}
              icon={b.kind === 'Edition' ? 'calendar-outline' : b.kind === 'OneTime' ? 'sparkles-outline' : 'newspaper-outline'}
              iconTone={b.kind === 'OneTime' ? 'accent' : 'primary'}
              title={b.title}
              detail={detail}
              onPress={() => router.push(briefingHref(b.id))}
              right={<BriefingPlayControl briefing={b} testID={'today-play-' + b.id} />}
            />
          );
        })}
      </Card>
    </>
  );
}

/** The edition to compose: its name (or a choice of editions), when it was last composed, and Compose now. */
function ComposeCard({ editions, chosen, onChoose, compose }) {
  const { t, i18n } = useTranslation();
  const busy = compose.status === 'starting' || compose.status === 'composing';
  return (
    <Card testID="today-compose">
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
        <IconTile icon="calendar-outline" size={40} />
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <T variant="overline">{t('mobile.today.edition')}</T>
          <T variant="headline" numberOfLines={2}>
            {chosen.name}
          </T>
          {chosen.lastComposedUtc ? <T variant="small">{t('mobile.editions.lastComposed', { date: formatDateTime(chosen.lastComposedUtc, i18n.language) })}</T> : null}
        </View>
      </View>
      {editions.length > 1 ? <ChipGroup scroll options={editions.map((e) => ({ value: e.id, label: e.name }))} value={chosen.id} onChange={onChoose} accessibilityLabel={t('mobile.editions.title')} /> : null}
      <Button title={t('mobile.compose.now')} kind="tonal" icon="flash-outline" busy={busy} onPress={() => void compose.compose(chosen.id)} testID="compose-now" />
      <ComposeStatus compose={compose} />
    </Card>
  );
}

/** Shortcuts as a grid of tiles, two per row. */
function Shortcuts() {
  const { t } = useTranslation();
  return (
    <View style={{ gap: spacing.sm }}>
      <SectionHeader title={t('mobile.today.shortcuts')} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
        {SHORTCUTS.map((s) => (
          <Card key={s.key} testID={s.testID} onPress={() => router.push(s.href)} accessibilityLabel={t(s.title) + ', ' + t(s.detail)} style={{ flexGrow: 1, flexBasis: '46%', padding: spacing.md, gap: spacing.sm }}>
            <IconTile icon={s.icon} tone={s.tone} size={34} />
            <T variant="headline" numberOfLines={2}>
              {t(s.title)}
            </T>
            <T variant="caption" numberOfLines={2}>
              {t(s.detail)}
            </T>
          </Card>
        ))}
      </View>
    </View>
  );
}

/**
 * Today (plan section 35.3, and the dashboard Home), laid out as a front page: the date and a greeting, anything
 * that needs a decision (keep-or-delete prompts, the offer of notifications), the latest edition briefing as the
 * lead with Read now as the one primary action, the edition to compose, recent topic briefings, the newest system
 * briefing issues, the overview for the last 30 days, and shortcuts to requests and the research lists. On tablets
 * the briefings take the wider column and the overview and shortcuts sit beside them.
 */
export function TodayScreen() {
  const p = useTheme();
  const { t } = useTranslation();
  const { client, state } = useAuth();
  const userId = state.user ? state.user.id : null;
  const today = useResource(() => loadToday(client, userId), [client, userId]);
  const [editionId, setEditionId] = useState(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const compose = useCompose(today.poll);
  const refresh = () => {
    setRefreshKey((k) => k + 1);
    void today.reload();
  };
  const data = today.data;
  const editions = data ? data.editions : [];
  const chosen = editions.find((e) => e.id === editionId) || (data && data.latest && editions.find((e) => e.id === data.latest.editionId)) || editions[0] || null;

  const lead = (
    <ResourceView resource={today} feature={t('mobile.features.briefings')}>
      {() => (
        <>
          <LatestCard latest={data.latest} hasEditions={editions.length > 0} />
          {chosen ? <ComposeCard editions={editions} chosen={chosen} onChoose={setEditionId} compose={compose} /> : null}
          {data.recent.length ? <RecentBriefings items={data.recent} /> : null}
          <RecentEpisodes exclude={new Set([data.latest ? data.latest.id : null].concat(data.recent.map((b) => b.id)).filter(Boolean))} />
        </>
      )}
    </ResourceView>
  );

  return (
    <Screen testID="today-screen" wide refreshControl={<RefreshControl refreshing={today.refreshing} onRefresh={refresh} tintColor={p.primary} />}>
      <TodayHeader user={state.user} />
      <NowPlayingCard />
      <TopicReviewBanner heading showOpen refreshKey={refreshKey} />
      <PushPromptCard />
      <Columns
        start={
          <>
            {lead}
            <CatalogIssues compact />
          </>
        }
        end={
          <>
            <TodayOverview />
            <Shortcuts />
          </>
        }
      />
    </Screen>
  );
}

const BRIEFING_FILTERS = ['all', 'Edition', 'Run', 'OneTime', 'pinned'];

/** The query for a briefings filter chip. */
export function briefingQuery(filter) {
  const query = { ...NEWEST, pageSize: 50 };
  if (filter === 'pinned') query.pinned = true;
  else if (filter && filter !== 'all') query.kind = filter;
  return query;
}

/** Every briefing, newest first, with filters for editions, topic runs, one-time requests, and pinned. */
export function BriefingsScreen() {
  const { t, i18n } = useTranslation();
  const { client } = useAuth();
  const [filter, setFilter] = useState('Edition');
  return (
    <ResourceListScreen
      testID="briefings-screen"
      load={() => briefingsApi.list(client, briefingQuery(filter))}
      deps={[client, filter]}
      feature={t('mobile.features.briefings')}
      header={<ChipGroup scroll options={BRIEFING_FILTERS.map((f) => ({ value: f, label: t('mobile.briefings.filters.' + f), testID: 'briefings-filter-' + f }))} value={filter} onChange={setFilter} accessibilityLabel={t('mobile.common.filter')} />}
      empty={{ icon: 'newspaper-outline', title: t('mobile.briefings.emptyTitle'), body: t('mobile.briefings.emptyBody') }}
      detailHref={briefingHref}
      renderDetail={(id) => <BriefingDetail key={id} id={id} />}
      placeholder={t('mobile.briefings.select')}
      renderRow={(b, { selected, onPress }) => (
        <ItemCard
          title={b.title}
          selected={selected}
          onPress={onPress}
          testID={'briefing-row-' + b.id}
          badges={[
            b.status !== 'Ready' ? { label: t('mobile.enums.briefingStatus.' + b.status), tone: BRIEFING_STATUS_TONES[b.status] || 'neutral' } : null,
            { label: t('mobile.enums.briefingKind.' + b.kind), tone: 'neutral' },
            b.pinned ? { label: t('mobile.reader.pinned'), tone: 'primary' } : null,
          ]}
          lines={[[formatDateTime(b.composedUtc || b.createdUtc, i18n.language), b.readMinutes ? t('mobile.reader.readMinutes', { count: b.readMinutes }) : null].filter(Boolean).join(' · ')]}
        />
      )}
    />
  );
}
