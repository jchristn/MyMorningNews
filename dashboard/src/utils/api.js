// The only HTTP client in the dashboard. Views call named methods; raw fetch handling stays here and in the API
// Explorer. Base URLs use 127.0.0.1 rather than localhost.
import { createSseParser } from './sse.js';

export const DEFAULT_SERVER_URL = 'http://127.0.0.1:12100';

// The server to suggest: the page's own origin when the dashboard is served over HTTPS (the hosted service puts the
// API and the dashboard on one origin), otherwise the local default.
export function defaultServerUrl() {
  if (typeof window !== 'undefined' && window.location && window.location.protocol === 'https:') return window.location.origin;
  return DEFAULT_SERVER_URL;
}

export class ApiError extends Error {
  constructor(status, body, message) {
    super(message || (body && body.message) || 'HTTP ' + status);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
    this.code = body && body.error ? body.error : null;
    this.requestId = body && body.requestId ? body.requestId : null;
    this.details = body && body.details ? body.details : null;
  }
}

// Build a query string, skipping undefined, null, and empty values.
export function buildQuery(query) {
  if (!query) return '';
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue;
    if (Array.isArray(value)) value.forEach((v) => params.append(key, String(v)));
    else params.append(key, value instanceof Date ? value.toISOString() : String(value));
  }
  const s = params.toString();
  return s ? '?' + s : '';
}

// Paging, sort, search, and filters from a table state object.
export function pagedQuery({ pageNumber, pageSize, sortBy, sortDirection, search, filters } = {}) {
  return {
    pageNumber,
    pageSize,
    sortBy,
    sortDirection: sortDirection === 'asc' ? 'Ascending' : sortDirection === 'desc' ? 'Descending' : undefined,
    search,
    ...(filters || {})
  };
}

const enc = encodeURIComponent;

// Fired on window when the server refuses work because the tenant's setup (model key, search) is missing or failed.
// The setup gate listens and re-reads the setup status, so the app sends the user to finish setup.
export const SETUP_REQUIRED_EVENT = 'setup:required';

// True for the 409 SetupRequired response from refinement, run, retry, and one-time request endpoints.
export function isSetupRequired(status, body) {
  return status === 409 && Boolean(body) && typeof body === 'object' && body.error === 'SetupRequired';
}

// The file name in a Content-Disposition header (filename* first, then filename), or null.
export function filenameFromDisposition(header) {
  if (!header) return null;
  const star = /filename\*\s*=\s*(?:UTF-8'')?([^;]+)/i.exec(header);
  if (star) {
    try {
      return decodeURIComponent(star[1].trim().replace(/^"|"$/g, ''));
    } catch {
      return star[1].trim().replace(/^"|"$/g, '');
    }
  }
  const plain = /filename\s*=\s*("([^"]*)"|[^;]+)/i.exec(header);
  if (!plain) return null;
  return (plain[2] !== undefined ? plain[2] : plain[1]).trim() || null;
}

export class ApiClient {
  constructor(baseUrl, token = null, options = {}) {
    this.baseUrl = String(baseUrl || DEFAULT_SERVER_URL).replace(/\/+$/, '');
    this.token = token;
    this.getLocale = options.getLocale || (() => undefined);
    this.fetchImpl = options.fetch || ((...args) => fetch(...args));
  }

  _headers(extra = {}) {
    const headers = { Accept: 'application/json' };
    if (this.token) headers.Authorization = 'Bearer ' + this.token;
    const locale = this.getLocale();
    if (locale) headers['Accept-Language'] = locale;
    return { ...headers, ...extra };
  }

  async _request(method, path, { query, body, headers, signal, cache } = {}) {
    const url = this.baseUrl + path + buildQuery(query);
    const init = { method, headers: this._headers(headers), signal };
    if (cache) init.cache = cache;
    if (body !== undefined && body !== null) {
      init.headers['Content-Type'] = 'application/json';
      init.body = typeof body === 'string' ? body : JSON.stringify(body);
    }
    let response;
    try {
      response = await this.fetchImpl(url, init);
    } catch (err) {
      if (err && err.name === 'AbortError') throw err;
      throw new ApiError(0, null, err && err.message ? err.message : 'Network error');
    }
    const text = response.status === 204 ? '' : await response.text();
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }
    if (response.status === 401 && this.token && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('auth:unauthorized', { detail: { path } }));
    }
    if (isSetupRequired(response.status, data) && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(SETUP_REQUIRED_EVENT, { detail: { path, message: data.message || null } }));
    }
    if (!response.ok)
      throw new ApiError(response.status, data && typeof data === 'object' ? data : null, typeof data === 'string' ? data : undefined);
    return data;
  }

  // A file download: resolves to { blob, filename, contentType, status }. Error bodies are parsed as JSON when they
  // can be, so a 410 ArtifactExpired carries its stable code.
  async _requestBlob(method, path, { query, headers, body, signal } = {}) {
    const url = this.baseUrl + path + buildQuery(query);
    const init = { method, headers: this._headers({ Accept: '*/*', ...(headers || {}) }), signal };
    if (body !== undefined && body !== null) {
      init.headers['Content-Type'] = 'application/json';
      init.body = typeof body === 'string' ? body : JSON.stringify(body);
    }
    let response;
    try {
      response = await this.fetchImpl(url, init);
    } catch (err) {
      if (err && err.name === 'AbortError') throw err;
      throw new ApiError(0, null, err && err.message ? err.message : 'Network error');
    }
    if (!response.ok) {
      const text = await response.text();
      let data = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = null;
      }
      if (response.status === 401 && this.token && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('auth:unauthorized', { detail: { path } }));
      }
      throw new ApiError(response.status, data && typeof data === 'object' ? data : null, data ? undefined : text || undefined);
    }
    const header = (name) => (response.headers && typeof response.headers.get === 'function' ? response.headers.get(name) : null);
    return {
      blob: await response.blob(),
      filename: filenameFromDisposition(header('Content-Disposition')),
      contentType: header('Content-Type'),
      status: response.status
    };
  }

  get(path, query, signal) {
    return this._request('GET', path, { query, signal });
  }

  // Shared catalog: every content read is authorized through the current account's subscription.
  listCatalog(query) {
    return this._request('GET', '/v1.0/api/catalog', { query });
  }
  // POST twin of listCatalog: the same EnumerationQuery values (subscribed, search, sortBy, paging) as a JSON body.
  enumerateCatalog(body = {}) {
    return this._request('POST', '/v1.0/api/catalog/enumerate', { body });
  }
  listCatalogSubscriptions(query) {
    return this._request('GET', '/v1.0/api/catalog/subscriptions', { query });
  }
  subscribeCatalog(id, body = {}) {
    return this._request('PUT', '/v1.0/api/catalog/' + enc(id) + '/subscription', { body });
  }
  unsubscribeCatalog(id) {
    return this._request('DELETE', '/v1.0/api/catalog/' + enc(id) + '/subscription');
  }
  listCatalogIssues(query) {
    return this._request('GET', '/v1.0/api/catalog/issues', { query });
  }
  listPublicationIssues(id, query) {
    return this._request('GET', '/v1.0/api/catalog/' + enc(id) + '/issues', { query });
  }
  getCatalogIssue(id, issueId) {
    return this._request('GET', '/v1.0/api/catalog/' + enc(id) + '/issues/' + enc(issueId));
  }
  getCatalogAudio(id, issueId, { signal } = {}) {
    return this._requestBlob('GET', '/v1.0/api/catalog/' + enc(id) + '/issues/' + enc(issueId) + '/audio', { signal });
  }
  getCatalogProgress(id, issueId) {
    return this._request('GET', '/v1.0/api/catalog/' + enc(id) + '/issues/' + enc(issueId) + '/progress');
  }
  saveCatalogProgress(id, issueId, body) {
    return this._request('PUT', '/v1.0/api/catalog/' + enc(id) + '/issues/' + enc(issueId) + '/progress', { body });
  }
  listAdminCatalog(query) {
    return this._request('GET', '/v1.0/api/admin/catalog', { query });
  }
  listAdminCatalogIssues(id, query) {
    return this._request('GET', '/v1.0/api/admin/catalog/' + enc(id) + '/issues', { query });
  }
  getAdminCatalog(id) {
    return this._request('GET', '/v1.0/api/admin/catalog/' + enc(id));
  }
  createCatalog(body) {
    return this._request('POST', '/v1.0/api/admin/catalog', { body });
  }
  updateCatalog(id, body) {
    return this._request('PUT', '/v1.0/api/admin/catalog/' + enc(id), { body });
  }
  // Copy one of my topics into the catalog as a system-wide briefing (global administrators).
  promoteTopicToCatalog(topicId, body) {
    return this._request('POST', '/v1.0/api/admin/catalog/from-topic/' + enc(topicId), { body });
  }

  // Keep-or-delete prompts for my topics that stopped finding anything new.
  listTopicReviews(query) {
    return this._request('GET', '/v1.0/api/topic-reviews', { query });
  }
  keepTopicReview(id) {
    return this._request('POST', '/v1.0/api/topic-reviews/' + enc(id) + '/keep');
  }
  deleteTopicReview(id) {
    return this._request('POST', '/v1.0/api/topic-reviews/' + enc(id) + '/delete');
  }

  // Platform statistics and the daily administrator summary email (global administrators).
  getAdminDailyReport(day) {
    return this._request('GET', '/v1.0/api/admin/reports/daily', { query: day ? { day } : undefined });
  }
  sendAdminDailyReport(body) {
    return this._request('POST', '/v1.0/api/admin/reports/daily/send', { body });
  }
  getCatalogResearch(id) {
    return this._request('GET', '/v1.0/api/admin/catalog/' + enc(id) + '/research');
  }
  saveCatalogResearch(id, body) {
    return this._request('PUT', '/v1.0/api/admin/catalog/' + enc(id) + '/research', { body });
  }
  // The published canonical issues the publication's next research run would compare with. body is an optional
  // HistoryPreviewRequest of unsaved settings (null fields keep the saved value); nothing is saved.
  previewCatalogResearchHistory(id, body = {}, signal) {
    return this._request('POST', '/v1.0/api/admin/catalog/' + enc(id) + '/research/history/preview', { body: body || {}, signal });
  }
  runCatalog(id) {
    return this._request('POST', '/v1.0/api/admin/catalog/' + enc(id) + '/run');
  }

  // Sessions
  // Without a tenant, a single matching tenant signs in; several return 409 with the tenant list.
  login(email, password, tenantId) {
    const headers = { 'x-email': email, 'x-password': password };
    if (tenantId) headers['x-tenant-guid'] = tenantId;
    return this._request('POST', '/v1.0/token', { headers });
  }
  validateToken() {
    return this._request('GET', '/v1.0/token');
  }
  getTokenDetails() {
    return this._request('GET', '/v1.0/token/details');
  }
  refreshToken() {
    return this._request('POST', '/v1.0/token/refresh');
  }
  logout() {
    return this._request('DELETE', '/v1.0/token');
  }

  // Health, server
  healthCheck(signal) {
    return this._request('GET', '/v1.0/api/health', { signal });
  }
  getServerInfo() {
    return this._request('GET', '/v1.0/api/server-info');
  }
  getOpenApiSpec() {
    return this._request('GET', '/openapi.json');
  }

  // Setup: the checks that must pass (a verified model key, a working search provider) before the product is usable.
  getSetupStatus(signal) {
    return this._request('GET', '/v1.0/api/setup', { signal });
  }
  // Administrators only: re-runs every check with live calls, or only one kind ('Model', 'Search', 'Embeddings',
  // 'Speech') when given.
  verifySetup(check) {
    return this._request('POST', '/v1.0/api/setup/verify', check ? { query: { check } } : undefined);
  }
  // Administrators only: stores the key in the vault, attaches it to the endpoint, and verifies it with a live call.
  setSetupModelKey(modelEndpointId, apiKey) {
    return this._request('POST', '/v1.0/api/setup/model-key', { body: { modelEndpointId, apiKey } });
  }

  // Administrators: the providers and sign-in methods the Setup page offers, and the server container's name.
  getSetupOptions() {
    return this._request('GET', '/v1.0/api/setup/options');
  }

  // Administrators: store the secret, point every chat task at the provider's endpoint, and run a live test prompt.
  // Resolves to the new setup status (the model check is Failed when the test did not pass).
  connectSetup(body) {
    return this._request('POST', '/v1.0/api/setup/connect', { body });
  }

  // Profile
  getMe() {
    return this._request('GET', '/v1.0/api/me');
  }
  updateMe(body) {
    return this._request('PUT', '/v1.0/api/me', { body });
  }
  changePassword(currentPassword, newPassword) {
    return this._request('PUT', '/v1.0/api/me/password', { body: { currentPassword, newPassword } });
  }

  // Tenants
  listTenants(query) {
    return this._request('GET', '/v1.0/tenants', { query });
  }
  getTenant(id) {
    return this._request('GET', '/v1.0/tenants/' + enc(id));
  }
  createTenant(body) {
    return this._request('POST', '/v1.0/tenants', { body });
  }
  updateTenant(id, body) {
    return this._request('PUT', '/v1.0/tenants/' + enc(id), { body });
  }
  deleteTenant(id) {
    return this._request('DELETE', '/v1.0/tenants/' + enc(id));
  }

  // Users
  listUsers(tenantId, query) {
    return this._request('GET', '/v1.0/tenants/' + enc(tenantId) + '/users', { query });
  }
  getUser(tenantId, id) {
    return this._request('GET', '/v1.0/tenants/' + enc(tenantId) + '/users/' + enc(id));
  }
  createUser(tenantId, body) {
    return this._request('POST', '/v1.0/tenants/' + enc(tenantId) + '/users', { body });
  }
  updateUser(tenantId, id, body) {
    return this._request('PUT', '/v1.0/tenants/' + enc(tenantId) + '/users/' + enc(id), { body });
  }
  deleteUser(tenantId, id) {
    return this._request('DELETE', '/v1.0/tenants/' + enc(tenantId) + '/users/' + enc(id));
  }
  getUserPermissions(tenantId, id) {
    return this._request('GET', '/v1.0/tenants/' + enc(tenantId) + '/users/' + enc(id) + '/permissions');
  }

  // Credentials
  listCredentials(tenantId, query) {
    return this._request('GET', '/v1.0/tenants/' + enc(tenantId) + '/credentials', { query });
  }
  getCredential(tenantId, id) {
    return this._request('GET', '/v1.0/tenants/' + enc(tenantId) + '/credentials/' + enc(id));
  }
  createCredential(tenantId, body) {
    return this._request('POST', '/v1.0/tenants/' + enc(tenantId) + '/credentials', { body });
  }
  updateCredential(tenantId, id, body) {
    return this._request('PUT', '/v1.0/tenants/' + enc(tenantId) + '/credentials/' + enc(id), { body });
  }
  deleteCredential(tenantId, id) {
    return this._request('DELETE', '/v1.0/tenants/' + enc(tenantId) + '/credentials/' + enc(id));
  }
  getCredentialPermissions(tenantId, id) {
    return this._request('GET', '/v1.0/tenants/' + enc(tenantId) + '/credentials/' + enc(id) + '/permissions');
  }
  listCredentialScopes(tenantId, id, query) {
    return this._request('GET', '/v1.0/tenants/' + enc(tenantId) + '/credentials/' + enc(id) + '/scopes', { query });
  }
  createCredentialScope(tenantId, id, body) {
    return this._request('POST', '/v1.0/tenants/' + enc(tenantId) + '/credentials/' + enc(id) + '/scopes', { body });
  }
  deleteCredentialScope(tenantId, id, scopeId) {
    return this._request('DELETE', '/v1.0/tenants/' + enc(tenantId) + '/credentials/' + enc(id) + '/scopes/' + enc(scopeId));
  }

  // Roles, permissions, assignments
  listRoles(tenantId, query) {
    return this._request('GET', '/v1.0/tenants/' + enc(tenantId) + '/roles', { query });
  }
  getRole(tenantId, id) {
    return this._request('GET', '/v1.0/tenants/' + enc(tenantId) + '/roles/' + enc(id));
  }
  createRole(tenantId, body) {
    return this._request('POST', '/v1.0/tenants/' + enc(tenantId) + '/roles', { body });
  }
  updateRole(tenantId, id, body) {
    return this._request('PUT', '/v1.0/tenants/' + enc(tenantId) + '/roles/' + enc(id), { body });
  }
  deleteRole(tenantId, id) {
    return this._request('DELETE', '/v1.0/tenants/' + enc(tenantId) + '/roles/' + enc(id));
  }
  listPermissions(tenantId, query) {
    return this._request('GET', '/v1.0/tenants/' + enc(tenantId) + '/permissions', { query });
  }
  createPermission(tenantId, body) {
    return this._request('POST', '/v1.0/tenants/' + enc(tenantId) + '/permissions', { body });
  }
  updatePermission(tenantId, id, body) {
    return this._request('PUT', '/v1.0/tenants/' + enc(tenantId) + '/permissions/' + enc(id), { body });
  }
  deletePermission(tenantId, id) {
    return this._request('DELETE', '/v1.0/tenants/' + enc(tenantId) + '/permissions/' + enc(id));
  }
  listAssignments(tenantId, userId, query) {
    return this._request('GET', '/v1.0/tenants/' + enc(tenantId) + '/users/' + enc(userId) + '/assignments', { query });
  }
  createAssignment(tenantId, userId, body) {
    return this._request('POST', '/v1.0/tenants/' + enc(tenantId) + '/users/' + enc(userId) + '/assignments', { body });
  }
  deleteAssignment(tenantId, userId, assignmentId) {
    return this._request('DELETE', '/v1.0/tenants/' + enc(tenantId) + '/users/' + enc(userId) + '/assignments/' + enc(assignmentId));
  }

  // Audit
  listAudit(query) {
    return this._request('GET', '/v1.0/api/audit', { query });
  }
  getAudit(id) {
    return this._request('GET', '/v1.0/api/audit/' + enc(id));
  }
  deleteAudit(id) {
    return this._request('DELETE', '/v1.0/api/audit/' + enc(id));
  }

  // Request history
  getRequestHistory(filters) {
    return this._request('GET', '/v1.0/api/request-history', { query: filters });
  }
  getRequestHistorySummary(filters) {
    return this._request('GET', '/v1.0/api/request-history/summary', { query: filters });
  }
  getRequestHistoryEntry(id) {
    return this._request('GET', '/v1.0/api/request-history/' + enc(id));
  }
  deleteRequestHistoryEntry(id) {
    return this._request('DELETE', '/v1.0/api/request-history/' + enc(id));
  }
  deleteRequestHistoryBulk(filters) {
    return this._request('DELETE', '/v1.0/api/request-history', { query: filters });
  }

  // Settings
  getSettings() {
    return this._request('GET', '/v1.0/api/settings');
  }
  updateSettings(settings) {
    return this._request('PUT', '/v1.0/api/settings', { body: settings });
  }
  restartServer() {
    return this._request('POST', '/v1.0/api/settings/restart');
  }

  // Credential vault. Reads never return secrets; reveal is audited and its response must not be kept.
  listVaultCredentials(query) {
    return this._request('GET', '/v1.0/api/vault/credentials', { query });
  }
  getVaultCredential(id) {
    return this._request('GET', '/v1.0/api/vault/credentials/' + enc(id));
  }
  createVaultCredential(body) {
    return this._request('POST', '/v1.0/api/vault/credentials', { body });
  }
  updateVaultCredential(id, body) {
    return this._request('PUT', '/v1.0/api/vault/credentials/' + enc(id), { body });
  }
  deleteVaultCredential(id) {
    return this._request('DELETE', '/v1.0/api/vault/credentials/' + enc(id));
  }
  revealVaultCredential(id) {
    return this._request('POST', '/v1.0/api/vault/credentials/' + enc(id) + '/reveal', { cache: 'no-store' });
  }
  getVaultCredentialUsage(id, query) {
    return this._request('GET', '/v1.0/api/vault/credentials/' + enc(id) + '/usage', { query });
  }

  // Model endpoints, task role assignments, and the model call log
  listModelEndpoints(query) {
    return this._request('GET', '/v1.0/api/model-endpoints', { query });
  }
  getModelEndpoint(id) {
    return this._request('GET', '/v1.0/api/model-endpoints/' + enc(id));
  }
  createModelEndpoint(body) {
    return this._request('POST', '/v1.0/api/model-endpoints', { body });
  }
  updateModelEndpoint(id, body) {
    return this._request('PUT', '/v1.0/api/model-endpoints/' + enc(id), { body });
  }
  deleteModelEndpoint(id) {
    return this._request('DELETE', '/v1.0/api/model-endpoints/' + enc(id));
  }
  validateModelEndpoint(id) {
    return this._request('POST', '/v1.0/api/model-endpoints/' + enc(id) + '/validate');
  }
  listEndpointModels(id, query) {
    return this._request('GET', '/v1.0/api/model-endpoints/' + enc(id) + '/models', { query });
  }
  testModelEndpoint(id, body) {
    return this._request('POST', '/v1.0/api/model-endpoints/' + enc(id) + '/test', { body: body || {} });
  }
  listModelAssignments(query) {
    return this._request('GET', '/v1.0/api/model-assignments', { query });
  }
  upsertModelAssignment(body) {
    return this._request('PUT', '/v1.0/api/model-assignments', { body });
  }
  deleteModelAssignment(id) {
    return this._request('DELETE', '/v1.0/api/model-assignments/' + enc(id));
  }
  listLlmCalls(query) {
    return this._request('GET', '/v1.0/api/llm-calls', { query });
  }
  getLlmCall(id) {
    return this._request('GET', '/v1.0/api/llm-calls/' + enc(id));
  }

  // Prompt templates
  listPrompts(query) {
    return this._request('GET', '/v1.0/api/prompts', { query });
  }
  getPrompt(id) {
    return this._request('GET', '/v1.0/api/prompts/' + enc(id));
  }
  savePrompt(id, content, changeNote) {
    return this._request('PUT', '/v1.0/api/prompts/' + enc(id), { body: { content, changeNote: changeNote || null } });
  }
  deletePrompt(id) {
    return this._request('DELETE', '/v1.0/api/prompts/' + enc(id));
  }
  listPromptVersions(id, query) {
    return this._request('GET', '/v1.0/api/prompts/' + enc(id) + '/versions', { query });
  }
  rollbackPrompt(id, version) {
    return this._request('POST', '/v1.0/api/prompts/' + enc(id) + '/rollback', { query: { version } });
  }
  resetPrompt(id) {
    return this._request('POST', '/v1.0/api/prompts/' + enc(id) + '/reset');
  }
  createPromptOverride(body) {
    return this._request('POST', '/v1.0/api/prompts/overrides', { body });
  }
  runPromptLab(body) {
    return this._request('POST', '/v1.0/api/prompts/lab', { body });
  }

  // Usage and cost analytics
  getUsageReport(query) {
    return this._request('GET', '/v1.0/api/usage/report', { query });
  }
  getUsageTimeseries(query) {
    return this._request('GET', '/v1.0/api/usage/timeseries', { query });
  }
  getMyUsage(query) {
    return this._request('GET', '/v1.0/api/usage/me', { query });
  }

  // Topics with their dimensions, constraints, and email recipients
  listTopics(query) {
    return this._request('GET', '/v1.0/api/topics', { query });
  }
  getTopic(id) {
    return this._request('GET', '/v1.0/api/topics/' + enc(id));
  }
  createTopic(body) {
    return this._request('POST', '/v1.0/api/topics', { body });
  }
  updateTopic(id, body) {
    return this._request('PUT', '/v1.0/api/topics/' + enc(id), { body });
  }
  deleteTopic(id) {
    return this._request('DELETE', '/v1.0/api/topics/' + enc(id));
  }
  pauseTopic(id) {
    return this._request('POST', '/v1.0/api/topics/' + enc(id) + '/pause');
  }
  resumeTopic(id) {
    return this._request('POST', '/v1.0/api/topics/' + enc(id) + '/resume');
  }
  archiveTopic(id) {
    return this._request('POST', '/v1.0/api/topics/' + enc(id) + '/archive');
  }
  duplicateTopic(id) {
    return this._request('POST', '/v1.0/api/topics/' + enc(id) + '/duplicate');
  }
  refineTopic(id) {
    return this._request('POST', '/v1.0/api/topics/' + enc(id) + '/refine');
  }
  // The earlier issues the next run would compare with. body is an optional HistoryPreviewRequest of unsaved
  // settings (null fields keep the saved value); nothing is saved.
  previewTopicHistory(id, body = {}, signal) {
    return this._request('POST', '/v1.0/api/topics/' + enc(id) + '/history/preview', { body: body || {}, signal });
  }
  listTopicDimensions(topicId, query) {
    return this._request('GET', '/v1.0/api/topics/' + enc(topicId) + '/dimensions', { query });
  }
  createTopicDimension(topicId, body) {
    return this._request('POST', '/v1.0/api/topics/' + enc(topicId) + '/dimensions', { body });
  }
  updateTopicDimension(topicId, dimensionId, body) {
    return this._request('PUT', '/v1.0/api/topics/' + enc(topicId) + '/dimensions/' + enc(dimensionId), { body });
  }
  deleteTopicDimension(topicId, dimensionId) {
    return this._request('DELETE', '/v1.0/api/topics/' + enc(topicId) + '/dimensions/' + enc(dimensionId));
  }
  listTopicConstraints(topicId, kind, query) {
    return this._request('GET', '/v1.0/api/topics/' + enc(topicId) + '/constraints', { query: { ...query, kind } });
  }
  createTopicConstraint(topicId, body) {
    return this._request('POST', '/v1.0/api/topics/' + enc(topicId) + '/constraints', { body });
  }
  updateTopicConstraint(topicId, constraintId, body) {
    return this._request('PUT', '/v1.0/api/topics/' + enc(topicId) + '/constraints/' + enc(constraintId), { body });
  }
  deleteTopicConstraint(topicId, constraintId) {
    return this._request('DELETE', '/v1.0/api/topics/' + enc(topicId) + '/constraints/' + enc(constraintId));
  }
  listTopicRecipients(topicId, query) {
    return this._request('GET', '/v1.0/api/topics/' + enc(topicId) + '/recipients', { query });
  }
  addTopicRecipient(topicId, body) {
    return this._request('POST', '/v1.0/api/topics/' + enc(topicId) + '/recipients', { body });
  }
  deleteTopicRecipient(topicId, recipientId) {
    return this._request('DELETE', '/v1.0/api/topics/' + enc(topicId) + '/recipients/' + enc(recipientId));
  }

  // Refinement wizard. Generation steps call a model and can take tens of seconds; pass a signal to stop waiting.
  startRefinement(body, signal) {
    return this._request('POST', '/v1.0/api/refinement-sessions', { body, signal });
  }
  listRefinementSessions(query) {
    return this._request('GET', '/v1.0/api/refinement-sessions', { query });
  }
  getRefinementSession(id) {
    return this._request('GET', '/v1.0/api/refinement-sessions/' + enc(id));
  }
  proposeDimensions(id, guidance, signal) {
    return this._request('POST', '/v1.0/api/refinement-sessions/' + enc(id) + '/dimensions', {
      body: guidance ? { guidance } : {},
      signal
    });
  }
  askQuestions(id, guidance, signal) {
    return this._request('POST', '/v1.0/api/refinement-sessions/' + enc(id) + '/questions', { body: guidance ? { guidance } : {}, signal });
  }
  answerQuestion(id, questionId, body) {
    return this._request('PUT', '/v1.0/api/refinement-sessions/' + enc(id) + '/questions/' + enc(questionId), { body });
  }
  draftContext(id, signal) {
    return this._request('POST', '/v1.0/api/refinement-sessions/' + enc(id) + '/context', { signal });
  }
  suggestSources(id, signal) {
    return this._request('POST', '/v1.0/api/refinement-sessions/' + enc(id) + '/sources', { signal });
  }
  acceptSources(id, body) {
    return this._request('POST', '/v1.0/api/refinement-sessions/' + enc(id) + '/sources/accept', { body });
  }
  completeRefinement(id) {
    return this._request('POST', '/v1.0/api/refinement-sessions/' + enc(id) + '/complete');
  }
  abandonRefinement(id) {
    return this._request('POST', '/v1.0/api/refinement-sessions/' + enc(id) + '/abandon');
  }

  // One-time requests
  createResearchRequest(body, signal) {
    return this._request('POST', '/v1.0/api/requests', { body, signal });
  }
  listResearchRequests(query) {
    return this._request('GET', '/v1.0/api/requests', { query });
  }
  getResearchRequest(id) {
    return this._request('GET', '/v1.0/api/requests/' + enc(id));
  }
  answerResearchQuestion(id, questionId, body) {
    return this._request('PUT', '/v1.0/api/requests/' + enc(id) + '/questions/' + enc(questionId), { body });
  }
  replanResearchRequest(id, signal) {
    return this._request('POST', '/v1.0/api/requests/' + enc(id) + '/replan', { signal });
  }
  confirmResearchRequest(id, runAtUtc) {
    return this._request('POST', '/v1.0/api/requests/' + enc(id) + '/confirm', { body: runAtUtc ? { runAtUtc } : {} });
  }
  cancelResearchRequest(id) {
    return this._request('POST', '/v1.0/api/requests/' + enc(id) + '/cancel');
  }
  convertResearchRequest(id) {
    return this._request('POST', '/v1.0/api/requests/' + enc(id) + '/convert');
  }
  deleteResearchRequest(id) {
    return this._request('DELETE', '/v1.0/api/requests/' + enc(id));
  }

  // Schedules and runs
  previewSchedule(body, signal) {
    return this._request('POST', '/v1.0/api/schedules/preview', { body, signal });
  }
  listSchedules(query) {
    return this._request('GET', '/v1.0/api/schedules', { query });
  }
  getSchedule(id) {
    return this._request('GET', '/v1.0/api/schedules/' + enc(id));
  }
  createSchedule(body) {
    return this._request('POST', '/v1.0/api/schedules', { body });
  }
  updateSchedule(id, body) {
    return this._request('PUT', '/v1.0/api/schedules/' + enc(id), { body });
  }
  deleteSchedule(id) {
    return this._request('DELETE', '/v1.0/api/schedules/' + enc(id));
  }
  listRuns(query) {
    return this._request('GET', '/v1.0/api/runs', { query });
  }
  getRun(id) {
    return this._request('GET', '/v1.0/api/runs/' + enc(id));
  }
  cancelRun(id) {
    return this._request('POST', '/v1.0/api/runs/' + enc(id) + '/cancel');
  }
  // Retry a finished run (202 with a Run; 409 while it is not finished). fromStage Synthesize or later re-queues the
  // same run from that stage; no stage or an earlier one queues a new run of the topic.
  retryRun(id, fromStage) {
    return this._request('POST', '/v1.0/api/runs/' + enc(id) + '/retry', { query: { fromStage: fromStage || undefined } });
  }

  // Follow GET /runs/{id}/events (server-sent events) over fetch streaming, so the bearer token is sent. onEvent
  // receives { event, data, raw, id } for run, stage, ping, done, and timeout. Resolves with the last event name when
  // the stream ends ('done', 'timeout', or another name or null when it closed early). Rejects with ApiError when the
  // response is not 2xx or the browser cannot stream; abort with signal to stop.
  async streamRunEvents(id, { signal, onEvent } = {}) {
    const path = '/v1.0/api/runs/' + enc(id) + '/events';
    let response;
    try {
      response = await this.fetchImpl(this.baseUrl + path, {
        method: 'GET',
        headers: this._headers({ Accept: 'text/event-stream' }),
        signal,
        cache: 'no-store'
      });
    } catch (err) {
      if (err && err.name === 'AbortError') throw err;
      throw new ApiError(0, null, err && err.message ? err.message : 'Network error');
    }
    if (!response.ok) {
      const text = typeof response.text === 'function' ? await response.text() : '';
      let data = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = null;
      }
      if (response.status === 401 && this.token && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('auth:unauthorized', { detail: { path } }));
      }
      throw new ApiError(response.status, data && typeof data === 'object' ? data : null, data ? undefined : text || undefined);
    }
    if (!response.body || typeof response.body.getReader !== 'function')
      throw new ApiError(0, null, 'Streaming responses are not supported here');
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let last = null;
    const parser = createSseParser((evt) => {
      last = evt.event;
      if (onEvent) onEvent(evt);
    });
    let finished = false;
    while (!finished) {
      const { value, done } = await reader.read();
      if (done) break;
      parser.push(typeof value === 'string' ? value : decoder.decode(value, { stream: true }));
      finished = last === 'done' || last === 'timeout';
    }
    if (finished) {
      try {
        await reader.cancel();
      } catch {
        // The server closes the stream after done and timeout anyway.
      }
    } else {
      parser.push(decoder.decode());
      parser.flush();
    }
    return last;
  }
  runTopic(id, { dryRun = false } = {}) {
    return this._request('POST', '/v1.0/api/topics/' + enc(id) + '/run', { query: dryRun ? { dryRun: true } : undefined });
  }

  // Run drill-down: stages in order, the queries the run sent, and the results with their dispositions.
  listRunStages(id, query) {
    return this._request('GET', '/v1.0/api/runs/' + enc(id) + '/stages', { query });
  }
  listRunQueries(id, query) {
    return this._request('GET', '/v1.0/api/runs/' + enc(id) + '/queries', { query });
  }
  listRunResults(id, disposition, query) {
    return this._request('GET', '/v1.0/api/runs/' + enc(id) + '/results', { query: { ...query, disposition } });
  }
  // What a run cost: totals, each stage, each model, and each task role (RunCostReport). Current while the run is going.
  getRunCosts(id) {
    return this._request('GET', '/v1.0/api/runs/' + enc(id) + '/costs');
  }
  // A run's model calls, paged and oldest first unless sortDirection says otherwise.
  listRunLlmCalls(id, query) {
    return this._request('GET', '/v1.0/api/runs/' + enc(id) + '/llm-calls', { query });
  }

  // Findings with evidence, sources, predictions with reviews, and suggestions (Phase 6)
  listFindings(query) {
    return this._request('GET', '/v1.0/api/findings', { query });
  }
  getFinding(id) {
    return this._request('GET', '/v1.0/api/findings/' + enc(id));
  }
  // body: { pinned?, hidden? }. Hidden findings leave lists (unless includeHidden=true), briefings, and emails.
  updateFinding(id, body) {
    return this._request('PUT', '/v1.0/api/findings/' + enc(id), { body });
  }
  setFindingPinned(id, pinned) {
    return this.updateFinding(id, { pinned: Boolean(pinned) });
  }
  setFindingHidden(id, hidden) {
    return this.updateFinding(id, { hidden: Boolean(hidden) });
  }
  // Removes the finding and its evidence links (204). Shared evidence, sources, and rating history stay.
  deleteFinding(id) {
    return this._request('DELETE', '/v1.0/api/findings/' + enc(id));
  }
  // One piece of evidence with its source: { evidence, sourceUrl, sourceTitle, sourceDomain, sourcePublishedUtc, role }.
  getEvidence(id) {
    return this._request('GET', '/v1.0/api/evidence/' + enc(id));
  }
  getSource(id) {
    return this._request('GET', '/v1.0/api/sources/' + enc(id));
  }
  // Fetched sources for my topics, newest first, without content text. query: topicId, runId, search, paging.
  listSources(query) {
    return this._request('GET', '/v1.0/api/sources', { query });
  }
  listPredictions(query) {
    return this._request('GET', '/v1.0/api/predictions', { query });
  }
  getPrediction(id) {
    return this._request('GET', '/v1.0/api/predictions/' + enc(id));
  }
  resolvePrediction(id, status, note) {
    return this._request('POST', '/v1.0/api/predictions/' + enc(id) + '/resolve', { body: { status, note: note || null } });
  }
  acceptPredictionReview(id) {
    return this._request('POST', '/v1.0/api/prediction-reviews/' + enc(id) + '/accept');
  }
  rejectPredictionReview(id) {
    return this._request('POST', '/v1.0/api/prediction-reviews/' + enc(id) + '/reject');
  }
  listSuggestions(query) {
    return this._request('GET', '/v1.0/api/suggestions', { query });
  }
  getSuggestion(id) {
    return this._request('GET', '/v1.0/api/suggestions/' + enc(id));
  }
  setSuggestionStatus(id, status, snoozedUntilUtc) {
    return this._request('PUT', '/v1.0/api/suggestions/' + enc(id) + '/status', {
      body: { status, snoozedUntilUtc: status === 'Snoozed' ? snoozedUntilUtc || null : null }
    });
  }

  // Briefings and their stored files (Phase 7). List items omit markdown; the detail carries sections, items, and files.
  listBriefings(query) {
    return this._request('GET', '/v1.0/api/briefings', { query });
  }
  getBriefing(id, signal) {
    return this._request('GET', '/v1.0/api/briefings/' + enc(id), { signal });
  }
  // What a briefing was compared with and the structured changes found (BriefingComparisonResponse).
  getBriefingComparison(id, signal) {
    return this._request('GET', '/v1.0/api/briefings/' + enc(id) + '/comparison', { signal });
  }
  downloadBriefing(id, format = 'md') {
    return this._requestBlob('GET', '/v1.0/api/briefings/' + enc(id) + '/download', { query: { format } });
  }
  pinBriefing(id, pinned) {
    return this._request('PUT', '/v1.0/api/briefings/' + enc(id) + '/pin', { body: { pinned: Boolean(pinned) } });
  }
  regenerateBriefing(id) {
    return this._request('POST', '/v1.0/api/briefings/' + enc(id) + '/regenerate');
  }
  deleteBriefing(id) {
    return this._request('DELETE', '/v1.0/api/briefings/' + enc(id));
  }
  listArtifacts(query) {
    return this._request('GET', '/v1.0/api/artifacts', { query });
  }
  getArtifact(id) {
    return this._request('GET', '/v1.0/api/artifacts/' + enc(id));
  }
  // range is an optional { start, end } byte range (end inclusive, optional) sent as a Range header.
  getArtifactContent(id, { range, download = false, signal } = {}) {
    const headers = range
      ? { Range: 'bytes=' + range.start + '-' + (range.end === undefined || range.end === null ? '' : range.end) }
      : undefined;
    return this._requestBlob('GET', '/v1.0/api/artifacts/' + enc(id) + '/content', {
      query: download ? { download: true } : undefined,
      headers,
      signal
    });
  }
  getArtifactDownloadUrl(id) {
    return this._request('GET', '/v1.0/api/artifacts/' + enc(id) + '/download-url');
  }

  // Audio and podcasts (Phase 8). The media detail returns { media, chapters, audioPath, chaptersPath }; the audio
  // itself streams from the artifact content route (getArtifactContent), which honors Range.
  listMedia(query) {
    return this._request('GET', '/v1.0/api/media', { query });
  }
  getMedia(id, signal) {
    return this._request('GET', '/v1.0/api/media/' + enc(id), { signal });
  }
  deleteMedia(id) {
    return this._request('DELETE', '/v1.0/api/media/' + enc(id));
  }
  // Resolves to the queued episode (202). 409 when audio is already being made or audio is off on the server.
  generateBriefingAudio(briefingId, voiceProfileId = null) {
    return this._request('POST', '/v1.0/api/briefings/' + enc(briefingId) + '/audio', { body: voiceProfileId ? { voiceProfileId } : {} });
  }

  // Voice profiles. Members can read and test; only tenant administrators can write.
  listVoices(query) {
    return this._request('GET', '/v1.0/api/voices', { query });
  }
  getVoice(id) {
    return this._request('GET', '/v1.0/api/voices/' + enc(id));
  }
  createVoice(body) {
    return this._request('POST', '/v1.0/api/voices', { body });
  }
  updateVoice(id, body) {
    return this._request('PUT', '/v1.0/api/voices/' + enc(id), { body });
  }
  deleteVoice(id) {
    return this._request('DELETE', '/v1.0/api/voices/' + enc(id));
  }
  // Speaks a sample: resolves to { blob, contentType } with audio/wav. 502 TtsError when the speech endpoint fails.
  testVoice(id, text, signal) {
    return this._requestBlob('POST', '/v1.0/api/voices/' + enc(id) + '/test', { body: { text: text || '' }, signal });
  }

  // The voices a topic can use: the workspace's voice profiles, then the speech server's other voices, each with a
  // readable label. Resolves to { enabled, listed, defaultVoiceProfileId, voices: [{ voice, label, voiceProfileId, name, isDefault }] }.
  getAvailableVoices(signal) {
    return this._request('GET', '/v1.0/api/voices/available', { signal });
  }
  // Speaks a short sample of a speech server voice ({ voice }) or a voice profile ({ voiceProfileId }), with optional
  // text (up to 300 characters): resolves to { blob, contentType }. 409 when speech is turned off, 429 over the limit,
  // 502 TtsError when the speech endpoint fails.
  previewVoice({ voice, voiceProfileId, text } = {}, signal) {
    const body = {};
    if (voiceProfileId) body.voiceProfileId = voiceProfileId;
    else if (voice) body.voice = voice;
    if (text) body.text = text;
    return this._requestBlob('POST', '/v1.0/api/voices/preview', { body, signal });
  }

  // Public share links for a briefing. Create returns { share, secret, readUrl, listenUrl, audioReady } once; only a
  // hash is stored. expiresInDays is 1 to 14 (the server maximum); the server refuses anything else with a 400.
  listBriefingShares(briefingId, query) {
    return this._request('GET', '/v1.0/api/briefings/' + enc(briefingId) + '/shares', { query });
  }
  createBriefingShare(briefingId, { expiresInDays, showOwnerName } = {}) {
    return this._request('POST', '/v1.0/api/briefings/' + enc(briefingId) + '/shares', {
      body: { expiresInDays, showOwnerName: Boolean(showOwnerName) }
    });
  }
  revokeBriefingShare(briefingId, shareId, { purge } = {}) {
    return this._request('DELETE', '/v1.0/api/briefings/' + enc(briefingId) + '/shares/' + enc(shareId), {
      query: purge ? { purge: true } : undefined
    });
  }

  // Private podcast feed tokens. Create returns { token, secret, feedUrl } once; only a hash is stored.
  listFeedTokens(query) {
    return this._request('GET', '/v1.0/api/feed-tokens', { query });
  }
  createFeedToken({ name, editionId } = {}) {
    return this._request('POST', '/v1.0/api/feed-tokens', { body: { name: name || '', editionId: editionId || null } });
  }
  revokeFeedToken(id) {
    return this._request('DELETE', '/v1.0/api/feed-tokens/' + enc(id));
  }

  // Editions. The detail returns { edition, topics, schedules, coveredTopicIds }. An empty topic list covers every
  // active recurring topic. Schedules use the schedules API with ownerType=Edition.
  listEditions(query) {
    return this._request('GET', '/v1.0/api/editions', { query });
  }
  getEdition(id) {
    return this._request('GET', '/v1.0/api/editions/' + enc(id));
  }
  createEdition(body) {
    return this._request('POST', '/v1.0/api/editions', { body });
  }
  updateEdition(id, body) {
    return this._request('PUT', '/v1.0/api/editions/' + enc(id), { body });
  }
  deleteEdition(id) {
    return this._request('DELETE', '/v1.0/api/editions/' + enc(id));
  }
  setEditionTopics(id, topicIds) {
    return this._request('PUT', '/v1.0/api/editions/' + enc(id) + '/topics', { body: { topicIds: topicIds || [] } });
  }
  composeEdition(id) {
    return this._request('POST', '/v1.0/api/editions/' + enc(id) + '/compose');
  }
  previewEdition(id, signal) {
    return this._request('POST', '/v1.0/api/editions/' + enc(id) + '/preview', { signal });
  }
  // The earlier issues a composed edition would be compared with. body is an optional HistoryPreviewRequest of
  // unsaved settings (null fields keep the saved value); nothing is saved.
  previewEditionHistory(id, body = {}, signal) {
    return this._request('POST', '/v1.0/api/editions/' + enc(id) + '/history/preview', { body: body || {}, signal });
  }
  // The system briefings an edition includes, in order: a page (EnumerationResult) of
  // { publicationId, title, sortOrder, available }. The edition detail carries the same list as a plain array.
  getEditionPublications(id, query) {
    return this._request('GET', '/v1.0/api/editions/' + enc(id) + '/publications', { query });
  }
  // Replace the ordered list (at most 20, each an active subscription). Resolves to the edition detail.
  setEditionPublications(id, publicationIds) {
    return this._request('PUT', '/v1.0/api/editions/' + enc(id) + '/publications', { body: { publicationIds: publicationIds || [] } });
  }

  // Briefing templates: Markdown with front matter and mmn:section directives (plan section 21.1).
  listBriefingTemplates(query) {
    return this._request('GET', '/v1.0/api/briefing-templates', { query });
  }
  getBriefingTemplate(id) {
    return this._request('GET', '/v1.0/api/briefing-templates/' + enc(id));
  }
  createBriefingTemplate({ content, name, shared = false }) {
    return this._request('POST', '/v1.0/api/briefing-templates', {
      body: { content: content || '', name: name || null, shared: Boolean(shared) }
    });
  }
  validateBriefingTemplate(content, signal) {
    return this._request('POST', '/v1.0/api/briefing-templates/validate', { body: { content: content || '' }, signal });
  }
  saveBriefingTemplate(id, content, changeNote) {
    return this._request('PUT', '/v1.0/api/briefing-templates/' + enc(id), {
      body: { content: content || '', changeNote: changeNote || null }
    });
  }
  deleteBriefingTemplate(id) {
    return this._request('DELETE', '/v1.0/api/briefing-templates/' + enc(id));
  }
  listBriefingTemplateVersions(id, query) {
    return this._request('GET', '/v1.0/api/briefing-templates/' + enc(id) + '/versions', { query });
  }
  rollbackBriefingTemplate(id, version) {
    return this._request('POST', '/v1.0/api/briefing-templates/' + enc(id) + '/rollback', { body: { version: Number(version) } });
  }
  resetBriefingTemplate(id) {
    return this._request('POST', '/v1.0/api/briefing-templates/' + enc(id) + '/reset');
  }
  exportBriefingTemplate(id) {
    return this._requestBlob('GET', '/v1.0/api/briefing-templates/' + enc(id) + '/export');
  }

  // Promotional codes and plans (plan section 33.2). Global administrators only; everyone else gets 403. List items
  // and reads are PromoCodeStats: { code, planName, remaining, activeAssignments, revoked, lastRedeemedUtc }.
  listPromoCodes(query) {
    return this._request('GET', '/v1.0/api/admin/promo-codes', { query });
  }
  getPromoCode(id) {
    return this._request('GET', '/v1.0/api/admin/promo-codes/' + enc(id));
  }
  createPromoCode(body) {
    return this._request('POST', '/v1.0/api/admin/promo-codes', { body });
  }
  // Resolves to the created PromoCode rows (not stats), all sharing one batchId.
  generatePromoCodes(body) {
    return this._request('POST', '/v1.0/api/admin/promo-codes/generate', { body });
  }
  updatePromoCode(id, body) {
    return this._request('PUT', '/v1.0/api/admin/promo-codes/' + enc(id), { body });
  }
  // 409 Conflict when the code has been used: disable it instead.
  deletePromoCode(id) {
    return this._request('DELETE', '/v1.0/api/admin/promo-codes/' + enc(id));
  }
  listPromoRedemptions(id, query) {
    return this._request('GET', '/v1.0/api/admin/promo-codes/' + enc(id) + '/redemptions', { query });
  }
  revokePromoRedemption(id, redemptionId) {
    return this._request('POST', '/v1.0/api/admin/promo-codes/' + enc(id) + '/redemptions/' + enc(redemptionId) + '/revoke');
  }
  applyPromoCode(id, tenantId, userId) {
    return this._request('POST', '/v1.0/api/admin/promo-codes/' + enc(id) + '/apply', { body: { tenantId, userId } });
  }
  // Plans resolve to [{ plan, features }] in sort order.
  getUserEntitlements(tenantId, userId) { return this._request('GET', '/v1.0/tenants/' + enc(tenantId) + '/users/' + enc(userId) + '/entitlements'); }
  setUserEntitlement(tenantId, userId, body) { return this._request('PUT', '/v1.0/tenants/' + enc(tenantId) + '/users/' + enc(userId) + '/entitlements', { body }); }
  clearUserEntitlement(tenantId, userId, featureKey) { return this._request('DELETE', '/v1.0/tenants/' + enc(tenantId) + '/users/' + enc(userId) + '/entitlements/' + enc(featureKey)); }
  listPlans(query) {
    return this._request('GET', '/v1.0/api/admin/plans', { query });
  }
  createPlan(body) {
    return this._request('POST', '/v1.0/api/admin/plans', { body });
  }
  // features: { key: value }; an empty value removes that key from the plan.
  updatePlan(id, body) {
    return this._request('PUT', '/v1.0/api/admin/plans/' + enc(id), { body });
  }
  listPlanAssignments(tenantId, userId, query) {
    return this._request('GET', '/v1.0/api/admin/plan-assignments', { query: { ...query, tenantId, userId } });
  }
  grantPlan(body) {
    return this._request('POST', '/v1.0/api/admin/plan-assignments', { body });
  }
  revokePlanAssignment(id, tenantId) {
    return this._request('DELETE', '/v1.0/api/admin/plan-assignments/' + enc(id), { query: { tenantId } });
  }
  // My effective plan: { plan, features, assignment, endsUtc, upcoming }.
  getMyBilling() { return this._request('GET', '/v1.0/api/account/billing'); }
  startCheckout(offerKey) { return this._request('POST', '/v1.0/api/account/billing/checkout', { body: { offerKey } }); }
  openBillingPortal() { return this._request('POST', '/v1.0/api/account/billing/portal'); }
  getMyProviders() { return this._request('GET', '/v1.0/api/account/providers'); }
  saveMyProvider(body) { return this._request('PUT', '/v1.0/api/account/providers', { body }); }
  testMyProvider(id) { return this._request('POST', '/v1.0/api/account/providers/' + enc(id) + '/test'); }
  deleteMyProvider(id) { return this._request('DELETE', '/v1.0/api/account/providers/' + enc(id)); }
  setMyFunding(mode) { return this._request('PUT', '/v1.0/api/account/funding', { body: { mode } }); }
  getMyPlan() {
    return this._request('GET', '/v1.0/api/account/plan');
  }
  // Resolves to my new effective plan. 409 PromoCodeInvalid carries details.reason.
  redeemPromoCode(code) {
    return this._request('POST', '/v1.0/api/promo-codes/redeem', { body: { code } });
  }
  checkPromoCode(code) {
    return this._request('GET', '/v1.0/public/promo-codes/' + enc(code));
  }

  // Hosted accounts (Phase 14). The public routes answer the same way whether or not an account exists.
  getClientConfig() {
    return this._request('GET', '/v1.0/api/client-config');
  }
  signUp(body) {
    return this._request('POST', '/v1.0/public/signup', { body });
  }
  verifyEmail(token) {
    return this._request('POST', '/v1.0/public/verify-email', { body: { token } });
  }
  resendVerification(email) {
    return this._request('POST', '/v1.0/public/verify-email/resend', { body: { email } });
  }
  forgotPassword(email) {
    return this._request('POST', '/v1.0/public/password/forgot', { body: { email } });
  }
  resetPassword(token, password) {
    return this._request('POST', '/v1.0/public/password/reset', { body: { token, password } });
  }
  // The usage meter: plan, month-to-date cost and cap, reset date, counts, and limits.
  // Custom topic count against the plan's limit (TopicSlotsResponse: limit, counted, overLimit, customized). The topics
  // in keep order are paged from listTopicSlotTopics. Saving names the topics that keep running, most important first,
  // and returns the summary.
  getTopicSlots() {
    return this._request('GET', '/v1.0/api/account/topic-slots');
  }
  listTopicSlotTopics(query) {
    return this._request('GET', '/v1.0/api/account/topic-slots/topics', { query });
  }
  enumerateTopicSlotTopics(body = {}) {
    return this._request('POST', '/v1.0/api/account/topic-slots/topics/enumerate', { body });
  }
  saveTopicSlots(keepTopicIds) {
    return this._request('PUT', '/v1.0/api/account/topic-slots', { body: { keepTopicIds: keepTopicIds || [] } });
  }

  getAccountUsage() {
    return this._request('GET', '/v1.0/api/account/usage');
  }
  // Resolves to { blob, filename, contentType, status } for the ZIP.
  exportAccount() {
    return this._requestBlob('GET', '/v1.0/api/account/export');
  }
  // Resolves to { purgeAfterUtc, message }; every session ends.
  deleteAccount() {
    return this._request('POST', '/v1.0/api/account/delete');
  }

  // Search providers (Phase 5) and the providers one topic uses (empty means the tenant defaults).
  listSearchProviders(query) {
    return this._request('GET', '/v1.0/api/search-providers', { query });
  }
  createSearchProvider(body) {
    return this._request('POST', '/v1.0/api/search-providers', { body });
  }
  updateSearchProvider(id, body) {
    return this._request('PUT', '/v1.0/api/search-providers/' + enc(id), { body });
  }
  deleteSearchProvider(id) {
    return this._request('DELETE', '/v1.0/api/search-providers/' + enc(id));
  }
  // Resolves to { providerId, kind, success, error, durationMs, hits }.
  fetchTest(url, forceRefresh = false) {
    return this._request('POST', '/v1.0/api/fetch/test', { body: { url, forceRefresh } });
  }
  testSearchProvider(id, body) {
    return this._request('POST', '/v1.0/api/search-providers/' + enc(id) + '/test', { body: body || {} });
  }
  // Search with whatever serves the web search role; nothing about a provider or endpoint is named.
  testWebSearch(body) {
    return this._request('POST', '/v1.0/api/web-search/test', { body: body || {} });
  }
  listTopicSearchProviders(topicId, query) {
    return this._request('GET', '/v1.0/api/topics/' + enc(topicId) + '/search-providers', { query });
  }
  // body: [{ searchProviderId, enabled, maxResults }]; an empty list goes back to the tenant defaults.
  setTopicSearchProviders(topicId, body) {
    return this._request('PUT', '/v1.0/api/topics/' + enc(topicId) + '/search-providers', { body });
  }

  // MCP tool servers for agentic research.
  listMcpServers(query) {
    return this._request('GET', '/v1.0/api/mcp-servers', { query });
  }
  // Resolves to { server, tools }.
  getMcpServer(id) {
    return this._request('GET', '/v1.0/api/mcp-servers/' + enc(id));
  }
  createMcpServer(body) {
    return this._request('POST', '/v1.0/api/mcp-servers', { body });
  }
  updateMcpServer(id, body) {
    return this._request('PUT', '/v1.0/api/mcp-servers/' + enc(id), { body });
  }
  deleteMcpServer(id) {
    return this._request('DELETE', '/v1.0/api/mcp-servers/' + enc(id));
  }
  // Resolves to { success, toolCount, tools } or { success: false, error }; nothing is saved.
  testMcpServer(id) {
    return this._request('POST', '/v1.0/api/mcp-servers/' + enc(id) + '/test');
  }
  discoverMcpServer(id) {
    return this._request('POST', '/v1.0/api/mcp-servers/' + enc(id) + '/discover');
  }
  setMcpToolEnabled(id, toolId, enabled) {
    return this._request('PUT', '/v1.0/api/mcp-servers/' + enc(id) + '/tools/' + enc(toolId), { body: { enabled } });
  }
  listRunToolCalls(id, query) {
    return this._request('GET', '/v1.0/api/runs/' + enc(id) + '/tool-calls', { query });
  }

  // Email (Phase 9). Administrators see the whole outbox; members see email sent to them. List items omit bodies.
  listEmailMessages(query) {
    return this._request('GET', '/v1.0/api/email-messages', { query });
  }
  getEmailMessage(id) {
    return this._request('GET', '/v1.0/api/email-messages/' + enc(id));
  }
  resendEmailMessage(id) {
    return this._request('POST', '/v1.0/api/email-messages/' + enc(id) + '/resend');
  }
  deleteEmailMessage(id) {
    return this._request('DELETE', '/v1.0/api/email-messages/' + enc(id));
  }
  sendTestEmail() {
    return this._request('POST', '/v1.0/api/email/test');
  }
  getRunEmailPreview(runId) {
    return this._request('GET', '/v1.0/api/runs/' + enc(runId) + '/email-preview');
  }
  getEmailPreferences() {
    return this._request('GET', '/v1.0/api/email-preferences');
  }
  updateEmailPreferences(body) {
    return this._request('PUT', '/v1.0/api/email-preferences', { body });
  }

  // Notifications: what the signed-in user is told in the app, and the kind-by-channel preference matrix.
  listNotifications(query) {
    return this._request('GET', '/v1.0/api/notifications', { query });
  }
  getNotificationUnreadCount() {
    return this._request('GET', '/v1.0/api/notifications/unread-count');
  }
  markNotificationRead(id) {
    return this._request('POST', '/v1.0/api/notifications/' + enc(id) + '/read');
  }
  markAllNotificationsRead() {
    return this._request('POST', '/v1.0/api/notifications/read-all');
  }
  deleteNotification(id) {
    return this._request('DELETE', '/v1.0/api/notifications/' + enc(id));
  }
  getNotificationPreferences() {
    return this._request('GET', '/v1.0/api/notifications/preferences');
  }
  updateNotificationPreferences(body) {
    return this._request('PUT', '/v1.0/api/notifications/preferences', { body });
  }

  // Feedback and learning (Phase 10). action is one of relevant, somewhat, not-relevant, accurate, partially,
  // inaccurate, too-early, useful, or not-useful.
  giveFeedback({ targetType, targetId, action, reason }) {
    return this._request('POST', '/v1.0/api/feedback', {
      body: { targetType, targetId, action, reason: reason || null, channel: 'Dashboard' }
    });
  }
  listFeedback(query) {
    return this._request('GET', '/v1.0/api/feedback', { query });
  }
  editFeedback(id, reason) {
    return this._request('PUT', '/v1.0/api/feedback/' + enc(id), { body: { reason: reason || null } });
  }
  retractFeedback(id) {
    return this._request('DELETE', '/v1.0/api/feedback/' + enc(id));
  }
  listPreferences(query) {
    return this._request('GET', '/v1.0/api/learned-preferences', { query });
  }
  getPreference(id) {
    return this._request('GET', '/v1.0/api/learned-preferences/' + enc(id));
  }
  createPreference(body) {
    return this._request('POST', '/v1.0/api/learned-preferences', { body });
  }
  updatePreference(id, body) {
    return this._request('PUT', '/v1.0/api/learned-preferences/' + enc(id), { body });
  }
  deletePreference(id) {
    return this._request('DELETE', '/v1.0/api/learned-preferences/' + enc(id));
  }
  // action: accept, reject, disable, or enable.
  setPreferenceStatus(id, action) {
    return this._request('POST', '/v1.0/api/learned-preferences/' + enc(id) + '/' + enc(action));
  }
  learnTopic(topicId) {
    return this._request('POST', '/v1.0/api/topics/' + enc(topicId) + '/learn');
  }
  getRankingRecommendation(topicId) {
    return this._request('GET', '/v1.0/api/topics/' + enc(topicId) + '/ranking-recommendation');
  }
  // report: overview, relevance, accuracy, feedback, suggestions, reasons, quality, or email. query: { topicId, from, to, userId, all }.
  getAnalytics(report, query) {
    return this._request('GET', '/v1.0/api/analytics/' + enc(report), { query });
  }
  // Runs report (charts 2 to 5 and 21 to 24). query: { topicId, from, to, userId, all, timeZone }.
  getRunsAnalytics(query) {
    return this._request('GET', '/v1.0/api/analytics/runs', { query });
  }

  // API Explorer: returns the raw Response so the explorer can show status, headers, timing, and streams.
  async executeExplorer({ method, path, query, headers, body, signal }) {
    const url = this.baseUrl + path + buildQuery(query);
    const init = { method, headers: this._headers(headers || {}), signal };
    if (body !== undefined && body !== null && body !== '' && method !== 'GET' && method !== 'HEAD') {
      init.headers['Content-Type'] = init.headers['Content-Type'] || 'application/json';
      init.body = body;
    }
    return this.fetchImpl(url, init);
  }
}
