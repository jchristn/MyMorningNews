import { useEffect, useState } from 'react';
import PropTypes from 'prop-types';
import { FlaskConical } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../context/AuthContext.jsx';
import useFormat from '../../hooks/useFormat.js';
import ErrorState from '../../components/ErrorState.jsx';
import FormField from '../../components/FormField.jsx';
import Modal from '../../components/Modal.jsx';
import StatusBadge from '../../components/StatusBadge.jsx';

// Run a test query and show what came back. Give a provider to test that one, or title and run to test something else
// (the web search role).
export function TestModal({ provider = null, open = undefined, title = null, run: search = null, onClose, onTested = null }) {
  const { t } = useTranslation();
  const f = useFormat();
  const { apiClient } = useAuth();
  const shown = open === undefined ? Boolean(provider) : open;
  const [query, setQuery] = useState('artificial intelligence');
  const [feeds, setFeeds] = useState('');
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    setOutcome(null);
    setError(null);
  }, [provider, open]);

  async function run() {
    setBusy(true);
    setError(null);
    try {
      const body = { query, maxResults: 5 };
      if (provider && provider.kind === 'Rss') body.feedUrls = feeds.split(/\s+/).filter(Boolean);
      setOutcome(await (search ? search(body) : apiClient.testSearchProvider(provider.id, body)));
      if (onTested) onTested();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={shown}
      title={title || t('searchProviders.test.title')}
      subtitle={provider ? provider.name : null}
      onClose={onClose}
      footer={
        <button type="button" className="button primary" onClick={run} disabled={busy || !query.trim()}>
          <FlaskConical size={14} aria-hidden="true" /> {busy ? t('common.working') : t('searchProviders.test.run')}
        </button>
      }
    >
      <ErrorState error={error} inline onDismiss={() => setError(null)} />
      <FormField id="search-test-query" label={t('searchProviders.test.query')}>
        <input id="search-test-query" value={query} onChange={(e) => setQuery(e.target.value)} />
      </FormField>
      {provider && provider.kind === 'Rss' ? (
        <FormField id="search-test-feeds" label={t('searchProviders.test.feeds')} help={t('searchProviders.test.feedsHelp')}>
          <textarea id="search-test-feeds" rows={3} className="mono" value={feeds} onChange={(e) => setFeeds(e.target.value)} />
        </FormField>
      ) : null}
      {outcome ? (
        <div className="stack">
          <p className="small">
            {outcome.success ? <StatusBadge tone="success">{t('searchProviders.test.ok')}</StatusBadge> : <StatusBadge tone="danger">{t('searchProviders.test.failed')}</StatusBadge>}{' '}
            {!provider && outcome.providerName ? <strong>{outcome.providerName}</strong> : null} <span className="muted">{f.duration(outcome.durationMs)}</span>
          </p>
          {outcome.error ? <p className="small">{outcome.error}</p> : null}
          {Array.isArray(outcome.hits) && outcome.hits.length ? (
            <ol className="small" aria-label={t('searchProviders.test.results')}>
              {outcome.hits.map((h) => (
                <li key={h.url + h.rank}>
                  <a href={h.url} target="_blank" rel="noreferrer">
                    {h.title || h.url}
                  </a>
                  {h.snippet ? <span className="muted"> {h.snippet}</span> : null}
                </li>
              ))}
            </ol>
          ) : (
            <p className="muted small">{t('searchProviders.test.noResults')}</p>
          )}
        </div>
      ) : null}
    </Modal>
  );
}

TestModal.propTypes = {
  provider: PropTypes.object,
  open: PropTypes.bool,
  title: PropTypes.string,
  run: PropTypes.func,
  onClose: PropTypes.func.isRequired,
  onTested: PropTypes.func
};
