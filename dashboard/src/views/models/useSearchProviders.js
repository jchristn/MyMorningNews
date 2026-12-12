import { useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext.jsx';

// The tenant's search providers, for naming and choosing what serves web search. An empty list when they cannot be read.
export default function useSearchProviders() {
  const { apiClient } = useAuth();
  const [providers, setProviders] = useState([]);

  useEffect(() => {
    let live = true;
    Promise.resolve()
      .then(() => apiClient.listSearchProviders({ pageSize: 100 }))
      .then((page) => live && setProviders((page && page.objects) || []))
      .catch(() => live && setProviders([]));
    return () => {
      live = false;
    };
  }, [apiClient]);

  return providers;
}
