import React, { useState } from 'react';
import { RefreshControl, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { catalogApi } from '@/api/catalog';
import { listItems } from '@/api/client';
import { ButtonRow } from '@/components/Chips';
import { ComparisonCard } from '@/components/ComparisonCard';
import { Markdown } from '@/components/Markdown';
import { ActionError, ResourceView } from '@/components/states';
import { Badge, Button, Card, Divider, ListRow, Pager, Screen, SectionHeader, SwitchRow, T } from '@/components/ui';
import { formatDate } from '@/lib/format';
import { usePlayer } from '@/player/PlayerContext';
import { useAuth } from '@/state/AuthContext';
import { useResource } from '@/state/useResource';
import { useTheme } from '@/theme/ThemeContext';
import { spacing } from '@/theme/palette';

export const catalogIssueHref = (issue) => '/today/catalog/' + encodeURIComponent(issue.publicationId) + '/' + encodeURIComponent(issue.id);

/** Load shared audio with a fresh bearer token and resume this subscriber's position. */
export function useCatalogPlayer() {
  const { auth, client, state: authState } = useAuth();
  const { service } = usePlayer();
  return async (issue) => {
    const token = await auth.getAccessToken();
    const progress = await catalogApi.progress(client, issue.publicationId, issue.id);
    await service.load({
      id: 'catalog.' + authState.user.id + '.' + issue.publicationId + '.' + issue.id,
      catalogPublicationId: issue.publicationId, catalogIssueId: issue.id,
      title: issue.title, artist: 'My Morning News', uri: client.url(issue.audioPath),
      headers: { Authorization: 'Bearer ' + token }, durationSeconds: issue.audioSeconds || 0, chapters: [],
    }, { startAt: progress.completed ? 0 : progress.positionSeconds || 0 });
  };
}

/** Catalog subscription cards, with independent errors and server-enforced slot limits. */
export function CatalogScreen() {
  const p = useTheme();
  const { t } = useTranslation();
  const { client } = useAuth();
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const resource = useResource(() => catalogApi.list(client, { pageNumber: page, pageSize: 20 }), [client, page]);
  const toggle = async (entry, preferences = null) => {
    setBusy(entry.id); setError(null);
    try {
      if (preferences) await catalogApi.subscribe(client, entry.id, { emailEnabled: entry.emailEnabled ?? true, pushEnabled: entry.pushEnabled ?? true, ...preferences });
      else if (entry.subscribed) await catalogApi.unsubscribe(client, entry.id);
      else await catalogApi.subscribe(client, entry.id);
      await resource.reload();
    } catch (e) { setError(e); } finally { setBusy(null); }
  };
  return <Screen testID="catalog-screen" refreshControl={<RefreshControl refreshing={resource.refreshing} onRefresh={resource.reload} tintColor={p.primary} />}>
    <T variant="callout" style={{ color: p.textSecondary }}>{t('mobile.catalog.summary')}</T>
    <Card>
      <ListRow icon="albums-outline" title={t('mobile.catalog.issues')} onPress={() => router.push('/today/catalog/issues')} testID="catalog-open-issues" />
    </Card>
    <ActionError error={error} />
    <ResourceView resource={resource} feature={t('mobile.catalog.title')}>
      {() => <>
        {!listItems(resource.data).length ? <T variant="muted">{t('mobile.catalog.empty')}</T> : null}
        {listItems(resource.data).map((entry) => <PublicationCard key={entry.id} entry={entry} busy={busy} onToggle={toggle} />)}
        <Pager page={page} totalPages={resource.data.totalPages} onChange={setPage} testID="catalog-pager" />
      </>}
    </ResourceView>
  </Screen>;
}

/**
 * One publication: title with its subscription state, description, category and language, whether the plan includes
 * it, the delivery switches while subscribed, and Subscribe (the card's main action) or Read issues and Unsubscribe.
 */
function PublicationCard({ entry, busy, onToggle }) {
  const { t } = useTranslation();
  const included = entry.eligible && !entry.suspended;
  const active = entry.subscribed && !entry.suspended;
  return <Card testID={'catalog-entry-' + entry.id}>
    <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm }}>
      <T variant="title3" style={{ flex: 1, minWidth: 0 }}>{entry.title}</T>
      {entry.subscribed ? <Badge label={t('mobile.catalog.subscribed')} tone="success" /> : null}
    </View>
    {entry.description ? <T variant="callout">{entry.description}</T> : null}
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, alignItems: 'center' }}>
      {[entry.category, entry.language ? entry.language.toUpperCase() : null].filter(Boolean).map((label) => <Badge key={label} label={label} />)}
      <Badge label={t(included ? 'mobile.catalog.included' : 'mobile.catalog.restricted')} tone={included ? 'primary' : 'warning'} />
    </View>
    {active ? <>
      <Divider />
      <SwitchRow title={t('mobile.notify.channels.Email')} value={entry.emailEnabled ?? true} disabled={Boolean(busy)} onValueChange={emailEnabled => void onToggle(entry, { emailEnabled })} />
      <SwitchRow title={t('mobile.notify.channels.Push')} value={entry.pushEnabled ?? true} disabled={Boolean(busy)} onValueChange={pushEnabled => void onToggle(entry, { pushEnabled })} />
    </> : null}
    <ButtonRow style={{ marginTop: spacing.xs }}>
      {active ? <Button title={t('mobile.catalog.read')} icon="reader-outline" kind="tonal" style={{ flexGrow: 1 }} onPress={() => router.push('/today/catalog/issues?publicationId=' + encodeURIComponent(entry.id))} /> : null}
      <Button title={t(entry.subscribed ? 'mobile.catalog.unsubscribe' : 'mobile.catalog.subscribe')} icon={entry.subscribed ? undefined : 'add'} kind={entry.subscribed ? 'secondary' : 'tonal'} style={{ flexGrow: 1 }} busy={busy === entry.id} disabled={Boolean(busy) || (!entry.eligible && !entry.subscribed)} onPress={() => void onToggle(entry)} />
    </ButtonRow>
  </Card>;
}

/** Recent shared issues on Today and Listen, or a complete paged subscription history. */
export function CatalogIssues({ publicationId, compact = false, audioOnly = false }) {
  const { t, i18n } = useTranslation();
  const { client } = useAuth();
  const [page, setPage] = useState(1);
  const resource = useResource(() => catalogApi.issues(client, publicationId, { pageNumber: page, pageSize: compact ? 5 : 25, audioOnly }), [client, publicationId, page, compact, audioOnly]);
  const issues = resource.data ? listItems(resource.data) : [];
  return <View testID="catalog-issues" style={{ gap: spacing.md }}>
    {compact ? <SectionHeader title={t('mobile.catalog.title')} actionLabel={t('mobile.common.seeAll')} onAction={() => router.push('/today/catalog/issues')} actionTestID="catalog-issues-action" /> : (
      <Card>
        <ListRow icon="library-outline" iconTone="gold" title={t('mobile.catalog.browse')} onPress={() => router.push('/today/catalog')} testID="catalog-issues-action" />
      </Card>
    )}
    <ResourceView resource={resource} feature={t('mobile.catalog.title')}>
      {() => <>
        {issues.length ? <Card>
          {issues.map((issue) => <ListRow key={issue.id} title={issue.title} detail={formatDate(issue.createdUtc, i18n.language)} icon={issue.audioPath ? 'headset-outline' : 'newspaper-outline'} iconTone={issue.audioPath ? 'accent' : 'primary'} onPress={() => router.push(catalogIssueHref(issue))} />)}
        </Card> : <Card><T variant="muted">{t('mobile.catalog.noIssues')}</T></Card>}
        {compact ? <Button title={t('mobile.catalog.browse')} icon="library-outline" kind="secondary" onPress={() => router.push('/today/catalog')} testID="catalog-browse" /> : <Pager page={page} totalPages={resource.data.totalPages} onChange={setPage} testID="catalog-issues-pager" />}
      </>}
    </ResourceView>
  </View>;
}

export function CatalogIssuesScreen() {
  const { publicationId } = useLocalSearchParams();
  return <Screen><CatalogIssues key={publicationId || 'all'} publicationId={publicationId} /></Screen>;
}

export function CatalogIssueScreen() {
  const { publicationId, issueId } = useLocalSearchParams();
  const { client } = useAuth();
  const { t, i18n } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const play = useCatalogPlayer();
  const issue = useResource(() => catalogApi.issue(client, publicationId, issueId), [client, publicationId, issueId]);
  const listen = async () => {
    setBusy(true); setError(null);
    try { await play(issue.data); router.push('/listen/player'); }
    catch (e) { setError(e); } finally { setBusy(false); }
  };
  return <Screen testID="catalog-issue-screen">
    <ActionError error={error} />
    <ResourceView resource={issue} feature={t('mobile.catalog.title')}>
      {() => <>
        <View style={{ gap: spacing.xs }}>
          <T variant="overline">{t('mobile.catalog.title')}</T>
          <T variant="title1" selectable>{issue.data.title}</T>
          <T variant="small">{formatDate(issue.data.createdUtc, i18n.language, { dateStyle: 'full' })}</T>
        </View>
        {issue.data.audioPath ? <Button title={t('mobile.briefing.listen')} icon="play" size="large" busy={busy} onPress={() => void listen()} /> : null}
        {/* Baselines are other published issues of the same publication; shared issues carry no finding IDs. */}
        <ComparisonCard comparison={issue.data.comparison} testID="catalog-comparison" onOpenBaseline={(id) => router.push(catalogIssueHref({ publicationId: issue.data.publicationId || publicationId, id }))} />
        <Card><Markdown text={issue.data.markdown || ''} /></Card>
      </>}
    </ResourceView>
  </Screen>;
}
