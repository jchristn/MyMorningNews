import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../context/AuthContext.jsx';
import { resolveTaskEndpoint } from '../../utils/modelKeys.js';
import { WEB_SEARCH } from '../../utils/taskRoles.js';

// Says on the search providers page that something assigned on the Models page does the web searches, so nobody wonders why
// SearXNG sits idle. Renders nothing when the role is unassigned or cannot be read.
export default function WebSearchRoleNote() {
  const { t } = useTranslation();
  const { apiClient } = useAuth();
  const [name, setName] = useState(null);

  useEffect(() => {
    let live = true;
    async function load() {
      const roles = await apiClient.listModelAssignments({ task: WEB_SEARCH, pageSize: 100 });
      const assignments = (roles && roles.objects) || [];
      if (!assignments.some((a) => a.task === WEB_SEARCH && !a.topicId)) return;
      const [models, providers] = await Promise.all([apiClient.listModelEndpoints({ pageSize: 1000 }), apiClient.listSearchProviders({ pageSize: 100 })]);
      const { endpoint, assignment } = resolveTaskEndpoint((models && models.objects) || [], assignments, WEB_SEARCH);
      const provider = assignment && assignment.searchProviderId ? ((providers && providers.objects) || []).find((p) => p.id === assignment.searchProviderId) : null;
      if (live) setName((endpoint && endpoint.name) || (provider && provider.name) || null);
    }
    Promise.resolve()
      .then(load)
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [apiClient]);

  if (!name) return null;
  return (
    <p className="muted small" data-testid="web-search-role">
      {t('searchProviders.role.note', { name })} <Link to="/dashboard/models?tab=assignments">{t('searchProviders.role.change')}</Link>
    </p>
  );
}
