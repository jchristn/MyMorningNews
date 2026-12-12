import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { page, renderRoute } from '../test/renderRoute.jsx';
import { resolveTaskEndpoint } from '../utils/modelKeys.js';
import { assignmentBody, canServe, roleChoices } from '../utils/taskRoles.js';
import { tasksForEndpoint } from './models/AssignmentsTab.jsx';

const BASE = { model: 'm', supportsChat: true, supportsEmbeddings: false, active: true, createdUtc: '2026-11-19T10:00:00Z' };
const OPENAI = { ...BASE, id: 'mdl_openai', name: 'OpenAI', provider: 'OpenAi', supportsWebSearch: true };
const CODEX = { ...BASE, id: 'mdl_codex', name: 'My Codex', provider: 'Codex', supportsWebSearch: true };
const OLLAMA = { ...BASE, id: 'mdl_ollama', name: 'Local Ollama', provider: 'Ollama', supportsWebSearch: false };
const SEARX = { id: 'spv_1', name: 'SearXNG', kind: 'Searxng', active: true, isDefault: true };
const TAVILY = { id: 'spv_2', name: 'Tavily', kind: 'Tavily', active: true, isDefault: false };
const HN = { id: 'spv_3', name: 'Hacker News', kind: 'HackerNews', active: true, isDefault: false };
const ROLE = { id: 'mda_ws', task: 'WebSearch', modelEndpointId: 'mdl_openai', searchProviderId: null, reasoningEffort: 'Low', active: true };

function client(extra = {}) {
  return {
    listModelEndpoints: vi.fn(async () => page([OPENAI, CODEX, OLLAMA])),
    listSearchProviders: vi.fn(async () => page([SEARX, TAVILY, HN])),
    listModelAssignments: vi.fn(async () => page([])),
    upsertModelAssignment: vi.fn(async (b) => ({ id: 'mda_ws', ...b })),
    deleteModelAssignment: vi.fn(async () => null),
    testWebSearch: vi.fn(async () => ({ providerId: 'mdl_openai', providerName: 'OpenAI', kind: 'HostedModelWebSearch', success: true, durationMs: 900, hits: [{ url: 'https://example.com/a', title: 'Grid batteries', rank: 1 }] })),
    ...extra
  };
}

describe('task role helpers', () => {
  it('knows what can serve web search and groups the choices', () => {
    expect([OPENAI, CODEX, OLLAMA].map((e) => canServe(e, 'WebSearch'))).toEqual([true, true, false]);
    const groups = roleChoices('WebSearch', [OPENAI, CODEX, OLLAMA], [SEARX, TAVILY, HN, { ...TAVILY, id: 'spv_9', active: false }]);
    expect(groups.map((g) => [g.key, g.items.map((i) => i.id)])).toEqual([
      ['groupApis', ['mdl_openai']],
      ['groupClis', ['mdl_codex']],
      ['groupSearch', ['spv_1', 'spv_2']]
    ]);
    expect(roleChoices('Scoring', [OPENAI, OLLAMA], [SEARX]).map((g) => g.key)).toEqual(['groupApis']);
    expect(tasksForEndpoint(OPENAI)).not.toContain('WebSearch');
  });

  it('sends a search provider without a model or effort', () => {
    expect(assignmentBody('WebSearch', { target: 'spv_2', modelOverride: 'x', reasoningEffort: 'Low' })).toEqual({ task: 'WebSearch', searchProviderId: 'spv_2' });
    expect(assignmentBody('WebSearch', { target: 'mdl_openai', modelOverride: ' ', reasoningEffort: 'Low' }, 'top_1')).toEqual({ task: 'WebSearch', topicId: 'top_1', modelEndpointId: 'mdl_openai', modelOverride: null, reasoningEffort: 'Low' });
  });

  it('never falls back to an endpoint for web search', () => {
    expect(resolveTaskEndpoint([OPENAI], [], 'WebSearch')).toEqual({ endpoint: null, assignment: null, scope: 'search' });
    expect(resolveTaskEndpoint([OPENAI], [ROLE], 'WebSearch')).toMatchObject({ endpoint: { id: 'mdl_openai' }, scope: 'tenant' });
    expect(resolveTaskEndpoint([OPENAI], [{ task: 'WebSearch', searchProviderId: 'spv_2' }], 'WebSearch')).toMatchObject({ endpoint: null, assignment: { searchProviderId: 'spv_2' }, scope: 'tenant' });
  });
});

describe('web search role on the Models page', () => {
  it('assigns web search to a model, offering only what can search', async () => {
    const api = renderRoute('/dashboard/models?tab=assignments', client());
    const row = await screen.findByTestId('assignment-WebSearch');
    const select = within(row).getByLabelText('Endpoint for Web search');
    expect(select).toHaveDisplayValue('Default search providers');
    expect(await within(row).findByRole('option', { name: 'Tavily' })).toBeInTheDocument();
    expect(within(row).getByRole('option', { name: 'My Codex' })).toBeInTheDocument();
    expect(within(row).queryByRole('option', { name: 'Local Ollama' })).toBeNull();
    expect(within(row).queryByRole('option', { name: 'Hacker News' })).toBeNull();
    expect(within(row).getByRole('button', { name: 'Save' })).toBeDisabled();
    await userEvent.selectOptions(select, 'mdl_openai');
    await userEvent.selectOptions(within(row).getByLabelText('Reasoning effort for Web search'), 'Low');
    await userEvent.click(within(row).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.upsertModelAssignment).toHaveBeenCalledWith({ task: 'WebSearch', modelEndpointId: 'mdl_openai', modelOverride: null, reasoningEffort: 'Low' }));
  });

  it('switches to a search API, goes back to the defaults, and tests what is saved', async () => {
    const api = renderRoute('/dashboard/models?tab=assignments', client({ listModelAssignments: vi.fn(async () => page([ROLE])) }));
    const row = await screen.findByTestId('assignment-WebSearch');
    const select = within(row).getByLabelText('Endpoint for Web search');
    expect(select).toHaveValue('mdl_openai');

    await userEvent.click(within(row).getByRole('button', { name: 'Test web search' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: /Run test/ }));
    expect(await within(dialog).findByRole('link', { name: 'Grid batteries' })).toBeInTheDocument();
    expect(within(dialog).getByText('OpenAI')).toBeInTheDocument();
    expect(api.testWebSearch).toHaveBeenCalledWith({ query: 'artificial intelligence', maxResults: 5 });
    await userEvent.keyboard('{Escape}');

    await userEvent.selectOptions(select, await within(row).findByRole('option', { name: 'Tavily' }));
    expect(within(row).queryByLabelText('Reasoning effort for Web search')).toBeNull();
    expect(within(row).getByRole('button', { name: 'Test web search' })).toBeDisabled();
    await userEvent.click(within(row).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.upsertModelAssignment).toHaveBeenCalledWith({ task: 'WebSearch', searchProviderId: 'spv_2' }));

    await waitFor(() => expect(select).toHaveValue('mdl_openai'));
    await userEvent.selectOptions(select, '');
    await userEvent.click(within(row).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.deleteModelAssignment).toHaveBeenCalledWith('mda_ws'));
  });
});

describe('web search role elsewhere', () => {
  it('says on the search providers page what does the searching', async () => {
    renderRoute('/dashboard/search-providers', client({ listModelAssignments: vi.fn(async () => page([ROLE])) }));
    expect(await screen.findByTestId('web-search-role')).toHaveTextContent('OpenAI does the web searches now.');
  });

  it('stays quiet there when nothing is assigned', async () => {
    renderRoute('/dashboard/search-providers', client());
    expect((await screen.findAllByText('SearXNG')).length).toBeGreaterThan(0);
    expect(screen.queryByTestId('web-search-role')).toBeNull();
  });
});
