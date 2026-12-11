import { mediaApi } from '@/api/research';
import { artworkUri } from '@/components/player/BriefingAudio';
import { usePlayer } from '@/player/PlayerContext';
import { downloadedTrack, mediaTrack } from '@/player/tracks';
import { useAuth } from '@/state/AuthContext';

/**
 * Plays an episode (`{ id, briefingId }`, a media asset): the downloaded file when there is one, otherwise streamed
 * with its chapters. Used by the Today feed, the episode list in Account > Listening, and the player route.
 */
export function useEpisodePlayer() {
  const { auth, client } = useAuth();
  const { service, downloads } = usePlayer();
  return async (episode) => {
    const briefingId = episode.briefingId || episode.id;
    let track = null;
    if (await downloads.localUri(briefingId, episode.id)) track = downloadedTrack(await downloads.get(briefingId), { artworkUrl: artworkUri() });
    if (!track) {
      const detail = await mediaApi.get(client, episode.id);
      const token = await auth.getAccessToken();
      track = mediaTrack(detail, { briefingId, client, token, artworkUrl: artworkUri() });
    }
    if (!track) throw new Error('This episode has no audio file.');
    await service.load(track);
  };
}
