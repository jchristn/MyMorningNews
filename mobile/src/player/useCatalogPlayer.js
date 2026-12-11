import { catalogApi } from '@/api/catalog';
import { usePlayer } from '@/player/PlayerContext';
import { useAuth } from '@/state/AuthContext';

/** Load a shared system briefing issue's audio with a fresh bearer token and resume this subscriber's position. */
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
