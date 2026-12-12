// What can serve a task role. Every role takes a model endpoint (an API or an agent CLI); web search also takes a search
// provider, or nothing at all, which leaves it to the default search providers.

import { isAgentCli } from './modelAuth.js';

export const WEB_SEARCH = 'WebSearch';

// Search provider kinds that search the whole web, so they can serve the web search role. Feeds, Hacker News, and arXiv
// always run beside it.
export const WEB_SEARCH_KINDS = ['Searxng', 'Tavily', 'YouCom'];

const SEARCH_PROVIDER_PREFIX = 'spv_';

export function canServe(endpoint, task) {
  if (!endpoint) return false;
  if (task === 'Embedding') return Boolean(endpoint.supportsEmbeddings);
  if (task === WEB_SEARCH) return Boolean(endpoint.supportsWebSearch);
  return Boolean(endpoint.supportsChat);
}

export function isSearchProviderId(id) {
  return String(id || '').startsWith(SEARCH_PROVIDER_PREFIX);
}

// The endpoint or search provider an assignment points at, as one identifier.
export function assignmentTarget(assignment) {
  return (assignment && (assignment.modelEndpointId || assignment.searchProviderId)) || '';
}

// The request body for a draft { target, modelOverride, reasoningEffort }. A search provider takes no model or effort.
export function assignmentBody(task, draft, topicId = undefined) {
  const scope = topicId ? { task, topicId } : { task };
  if (isSearchProviderId(draft.target)) return { ...scope, searchProviderId: draft.target };
  return { ...scope, modelEndpointId: draft.target, modelOverride: draft.modelOverride.trim() || null, reasoningEffort: draft.reasoningEffort || null };
}

// Choices for a role, grouped: model APIs, agent CLIs, and (for web search) search APIs. Empty groups are left out.
export function roleChoices(task, endpoints, searchProviders = []) {
  const able = endpoints.filter((e) => canServe(e, task));
  const search = task === WEB_SEARCH ? searchProviders.filter((p) => p.active && WEB_SEARCH_KINDS.includes(p.kind)) : [];
  return [
    { key: 'groupApis', items: able.filter((e) => !isAgentCli(e.provider)) },
    { key: 'groupClis', items: able.filter((e) => isAgentCli(e.provider)) },
    { key: 'groupSearch', items: search }
  ].filter((g) => g.items.length > 0);
}
