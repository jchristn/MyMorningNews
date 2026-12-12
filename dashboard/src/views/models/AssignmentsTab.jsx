import { useCallback, useEffect, useMemo, useState } from 'react';
import PropTypes from 'prop-types';
import { CopyCheck, FlaskConical, Plus, RotateCcw, Save, Trash2, TriangleAlert } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useApp } from '../../context/AppContext.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { MODEL_TASKS, REASONING_EFFORTS, STRUCTURED_TASKS } from '../../utils/enums.js';
import ConfirmModal from '../../components/ConfirmModal.jsx';
import CopyableId from '../../components/CopyableId.jsx';
import ErrorState from '../../components/ErrorState.jsx';
import FormField from '../../components/FormField.jsx';
import LoadingState from '../../components/LoadingState.jsx';
import StatusBadge from '../../components/StatusBadge.jsx';
import { WEB_SEARCH, assignmentBody, assignmentTarget, canServe, isSearchProviderId, roleChoices } from '../../utils/taskRoles.js';
import { TestModal } from '../search/TestModal.jsx';
import { endpointName } from './useModelEndpoints.js';
import useSearchProviders from './useSearchProviders.js';

function draftFrom(assignment) {
  return {
    target: assignmentTarget(assignment),
    modelOverride: assignment && assignment.modelOverride ? assignment.modelOverride : '',
    reasoningEffort: assignment && assignment.reasoningEffort ? assignment.reasoningEffort : ''
  };
}

function sameDraft(a, b) {
  return a.target === b.target && a.modelOverride.trim() === b.modelOverride.trim() && a.reasoningEffort === b.reasoningEffort;
}

// Choose what serves a role: model APIs, agent CLIs, and for web search also search APIs or nothing (the defaults).
function TargetSelect({ id, task, endpoints, searchProviders, value, onChange, disabled, label, allowDefault }) {
  const { t } = useTranslation();
  const groups = roleChoices(task, endpoints, searchProviders);
  // What is assigned stays visible even when it could no longer be chosen (a provider that was turned off).
  const listed = groups.some((g) => g.items.some((item) => item.id === value));
  const current = value && !listed ? endpointName([...endpoints, ...searchProviders], value) : null;
  return (
    <select id={id} value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled} aria-label={label}>
      {allowDefault ? <option value="">{t('models.assignments.defaultSearch')}</option> : null}
      {!allowDefault && !value ? <option value="">{t('models.assignments.pickEndpoint')}</option> : null}
      {current ? <option value={value}>{current}</option> : null}
      {groups.map((g) => (
        <optgroup key={g.key} label={t('models.assignments.' + g.key)}>
          {g.items.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name + (e.active ? '' : ' (' + t('common.inactive') + ')')}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}

TargetSelect.propTypes = {
  id: PropTypes.string,
  task: PropTypes.string.isRequired,
  endpoints: PropTypes.array.isRequired,
  searchProviders: PropTypes.array.isRequired,
  value: PropTypes.string.isRequired,
  onChange: PropTypes.func.isRequired,
  disabled: PropTypes.bool,
  label: PropTypes.string.isRequired,
  allowDefault: PropTypes.bool
};

// Web search takes a model name and effort only when a model serves it.
function takesModel(task, target) {
  return task !== WEB_SEARCH || Boolean(target && !isSearchProviderId(target));
}

function EffortSelect({ id, value, onChange, disabled, label }) {
  const { t } = useTranslation();
  return (
    <select id={id} value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled} aria-label={label}>
      <option value="">{t('models.assignments.endpointDefault')}</option>
      {REASONING_EFFORTS.map((r) => (
        <option key={r} value={r}>
          {t('enums.reasoningEffort.' + r)}
        </option>
      ))}
    </select>
  );
}

EffortSelect.propTypes = { id: PropTypes.string, value: PropTypes.string.isRequired, onChange: PropTypes.func.isRequired, disabled: PropTypes.bool, label: PropTypes.string.isRequired };

const EMPTY_OVERRIDE = { task: 'Synthesis', topicId: '', target: '', modelOverride: '', reasoningEffort: '' };

// The tasks one endpoint can take over together: every chat task when it supports chat, and Embedding when it supports
// embeddings. Web search is chosen on its own, since it may belong to a search provider and costs extra on a model.
export function tasksForEndpoint(endpoint) {
  if (!endpoint) return [];
  return MODEL_TASKS.filter((task) => task !== WEB_SEARCH && canServe(endpoint, task));
}

// The assignment bodies that move every task an endpoint can serve onto it. Each task keeps its reasoning effort;
// its model override is cleared, since that model name belonged to the previous endpoint.
export function bulkAssignments(endpoint, defaults) {
  return tasksForEndpoint(endpoint).map((task) => ({
    task,
    modelEndpointId: endpoint.id,
    modelOverride: null,
    reasoningEffort: task === 'Embedding' ? null : (defaults[task] && defaults[task].reasoningEffort) || null
  }));
}

function TopicSelect({ id, topics, value, onChange }) {
  const { t } = useTranslation();
  return (
    <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{t('models.assignments.pickTopic')}</option>
      {topics.map((topic) => (
        <option key={topic.id} value={topic.id}>
          {topic.name}
        </option>
      ))}
    </select>
  );
}

TopicSelect.propTypes = { id: PropTypes.string, topics: PropTypes.array.isRequired, value: PropTypes.string.isRequired, onChange: PropTypes.func.isRequired };

// initialTopicId (from ?topic=, the topic page's link) preselects that topic for a new override.
export default function AssignmentsTab({ endpoints, canWrite, initialTopicId }) {
  const { t } = useTranslation();
  const { apiClient } = useAuth();
  const { addNotification } = useApp();
  const [assignments, setAssignments] = useState(null);
  const [error, setError] = useState(null);
  const [drafts, setDrafts] = useState({});
  const [rowErrors, setRowErrors] = useState({});
  const [saving, setSaving] = useState(null);
  const [override, setOverride] = useState(() => ({ ...EMPTY_OVERRIDE, topicId: initialTopicId || '' }));
  const [overrideError, setOverrideError] = useState(null);
  const [addingOverride, setAddingOverride] = useState(false);
  const [deleting, setDeleting] = useState(null);
  const [topics, setTopics] = useState([]);
  const [bulkEndpointId, setBulkEndpointId] = useState('');
  const [bulkConfirm, setBulkConfirm] = useState(false);
  const [savingAll, setSavingAll] = useState(false);
  const [testingSearch, setTestingSearch] = useState(false);
  const searchProviders = useSearchProviders();

  useEffect(() => {
    let live = true;
    Promise.resolve()
      .then(() => apiClient.listTopics({ pageSize: 1000, sortBy: 'name', sortDirection: 'Ascending' }))
      .then((r) => live && setTopics((r && r.objects) || []))
      .catch(() => live && setTopics([]));
    return () => {
      live = false;
    };
  }, [apiClient]);
  const topicName = (topicId) => (topics.find((x) => x.id === topicId) || {}).name || null;

  const load = useCallback(async () => {
    try {
      const page = await apiClient.listModelAssignments({ pageSize: 1000 });
      const items = page && page.objects ? page.objects : [];
      setAssignments(items);
      const next = {};
      for (const task of MODEL_TASKS) next[task] = draftFrom(items.find((a) => a.task === task && !a.topicId));
      setDrafts(next);
      setError(null);
    } catch (err) {
      setError(err);
    }
  }, [apiClient]);

  useEffect(() => {
    load();
  }, [load]);

  const defaults = useMemo(() => {
    const map = {};
    for (const a of assignments || []) if (!a.topicId) map[a.task] = a;
    return map;
  }, [assignments]);
  const overrides = (assignments || []).filter((a) => a.topicId).sort((a, b) => (a.topicId + a.task).localeCompare(b.topicId + b.task));

  function update(task, patch) {
    setDrafts((d) => ({ ...d, [task]: { ...d[task], ...patch } }));
  }

  // Clearing the web search role removes its assignment, which hands it back to the default search providers.
  async function saveDraft(task, draft) {
    if (draft.target) await apiClient.upsertModelAssignment(assignmentBody(task, draft));
    else if (defaults[task]) await apiClient.deleteModelAssignment(defaults[task].id);
  }

  async function saveRow(task) {
    const draft = drafts[task];
    setSaving(task);
    setRowErrors((e) => ({ ...e, [task]: null }));
    try {
      await saveDraft(task, draft);
      addNotification(t('models.assignments.saved', { role: t('enums.task.' + task) }), 'success');
      await load();
    } catch (err) {
      setRowErrors((e) => ({ ...e, [task]: err }));
    } finally {
      setSaving(null);
    }
  }

  // Save every role whose draft differs from what is stored, one request each, then reload once.
  async function saveAll(tasks) {
    setSavingAll(true);
    let failed = 0;
    for (const task of tasks) {
      const draft = drafts[task];
      try {
        await saveDraft(task, draft);
        setRowErrors((e) => ({ ...e, [task]: null }));
      } catch (err) {
        failed++;
        setRowErrors((e) => ({ ...e, [task]: err }));
      }
    }
    setSavingAll(false);
    if (failed === 0) addNotification(t('models.assignments.savedAll', { count: tasks.length }), 'success');
    else addNotification(t('models.assignments.savedSome', { saved: tasks.length - failed, total: tasks.length }), 'warning', 8000);
    await load();
  }

  // Move every task the chosen endpoint can serve onto it.
  async function applyBulk() {
    const endpoint = endpoints.find((e) => e.id === bulkEndpointId);
    const bodies = bulkAssignments(endpoint, defaults);
    let failed = 0;
    for (const body of bodies) {
      try {
        await apiClient.upsertModelAssignment(body);
      } catch {
        failed++;
      }
    }
    await load();
    if (failed > 0) throw new Error(t('models.assignments.savedSome', { saved: bodies.length - failed, total: bodies.length }));
    addNotification(t('models.assignments.bulkDone', { name: endpoint.name, count: bodies.length }), 'success');
    setBulkEndpointId('');
  }

  async function addOverride() {
    setAddingOverride(true);
    setOverrideError(null);
    try {
      await apiClient.upsertModelAssignment(assignmentBody(override.task, override, override.topicId));
      addNotification(t('models.assignments.overrideAdded'), 'success');
      setOverride(EMPTY_OVERRIDE);
      await load();
    } catch (err) {
      setOverrideError(err);
    } finally {
      setAddingOverride(false);
    }
  }

  if (error && !assignments) return <ErrorState error={error} onRetry={load} />;
  if (!assignments) return <LoadingState />;

  const dirtyTasks = MODEL_TASKS.filter((task) => drafts[task] && (drafts[task].target || task === WEB_SEARCH) && !sameDraft(drafts[task], draftFrom(defaults[task])));
  const bulkEndpoint = endpoints.find((e) => e.id === bulkEndpointId) || null;
  const bulkCandidates = endpoints.filter((e) => e.supportsChat || e.supportsEmbeddings);

  const toolWarning = (task, endpointId) => {
    const e = endpoints.find((x) => x.id === endpointId);
    return STRUCTURED_TASKS.includes(task) && e && e.supportsTools === false;
  };

  return (
    <div className="stack">
      <p className="muted">{t('models.assignments.intro')}</p>
      {canWrite ? (
        <div className="toolbar-row assign-bulk" data-testid="assign-bulk">
          <label className="inline-field">
            <span>{t('models.assignments.bulkLabel')}</span>
            <select value={bulkEndpointId} onChange={(e) => setBulkEndpointId(e.target.value)}>
              <option value="">{t('models.assignments.pickEndpoint')}</option>
              {bulkCandidates.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name + (e.active ? '' : ' (' + t('common.inactive') + ')')}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="button secondary small" disabled={!bulkEndpoint || savingAll} onClick={() => setBulkConfirm(true)}>
            <CopyCheck size={14} aria-hidden="true" /> {t('models.assignments.bulkApply')}
          </button>
          <button type="button" className="button primary small" disabled={dirtyTasks.length === 0 || savingAll || saving !== null} onClick={() => saveAll(dirtyTasks)} data-testid="assign-save-all">
            <Save size={14} aria-hidden="true" /> {savingAll ? t('common.saving') : t('models.assignments.saveAll', { count: dirtyTasks.length })}
          </button>
        </div>
      ) : null}
      <div className="table-scroll">
        <table className="assign-table">
          <thead>
            <tr>
              <th scope="col">{t('models.assignments.role')}</th>
              <th scope="col">{t('models.assignments.endpoint')}</th>
              <th scope="col">{t('models.assignments.modelOverride')}</th>
              <th scope="col">{t('models.assignments.reasoningEffort')}</th>
              <th scope="col">
                <span className="sr-only">{t('table.actions')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {MODEL_TASKS.map((task) => {
              const draft = drafts[task] || draftFrom(null);
              const original = draftFrom(defaults[task]);
              const dirty = !sameDraft(draft, original);
              const endpoint = endpoints.find((e) => e.id === draft.target);
              const roleLabel = t('enums.task.' + task);
              return (
                <tr key={task} data-testid={'assignment-' + task}>
                  <td>
                    <span className="assign-role">
                      <strong>{roleLabel}</strong>
                      <span className="muted small">{t('models.assignments.uses.' + task)}</span>
                      {toolWarning(task, draft.target) ? (
                        <StatusBadge tone="warning" title={t('models.assignments.noToolsHelp')}>
                          <TriangleAlert size={12} aria-hidden="true" /> {t('models.assignments.noTools')}
                        </StatusBadge>
                      ) : null}
                      {task === WEB_SEARCH ? <span className="muted small">{t('models.assignments.webSearchHelp')}</span> : null}
                      {rowErrors[task] ? <ErrorState error={rowErrors[task]} inline onDismiss={() => setRowErrors((e) => ({ ...e, [task]: null }))} /> : null}
                    </span>
                  </td>
                  <td>
                    <TargetSelect
                      task={task}
                      endpoints={endpoints}
                      searchProviders={searchProviders}
                      value={draft.target}
                      onChange={(v) => update(task, takesModel(task, v) ? { target: v } : { target: v, modelOverride: '', reasoningEffort: '' })}
                      disabled={!canWrite}
                      label={t('models.assignments.endpointFor', { role: roleLabel })}
                      allowDefault={task === WEB_SEARCH}
                    />
                  </td>
                  <td>
                    {takesModel(task, draft.target) ? (
                      <input
                        className="mono"
                        value={draft.modelOverride}
                        onChange={(e) => update(task, { modelOverride: e.target.value })}
                        placeholder={endpoint ? (task === 'Embedding' ? endpoint.embeddingModel : endpoint.model) || '' : ''}
                        disabled={!canWrite}
                        aria-label={t('models.assignments.modelOverrideFor', { role: roleLabel })}
                      />
                    ) : (
                      <span className="muted">{t('models.assignments.notApplicable')}</span>
                    )}
                  </td>
                  <td>
                    {task === 'Embedding' || !takesModel(task, draft.target) ? (
                      <span className="muted">{t('models.assignments.notApplicable')}</span>
                    ) : (
                      <EffortSelect value={draft.reasoningEffort} onChange={(v) => update(task, { reasoningEffort: v })} disabled={!canWrite} label={t('models.assignments.effortFor', { role: roleLabel })} />
                    )}
                  </td>
                  <td className="align-right">
                    {canWrite ? (
                      <span className="row-actions">
                        {task === WEB_SEARCH ? (
                          <button type="button" className="button secondary small" onClick={() => setTestingSearch(true)} disabled={dirty}>
                            <FlaskConical size={14} aria-hidden="true" /> {t('models.assignments.testSearch')}
                          </button>
                        ) : null}
                        <button type="button" className="button primary small" onClick={() => saveRow(task)} disabled={!dirty || (!draft.target && task !== WEB_SEARCH) || saving === task}>
                          <Save size={14} aria-hidden="true" /> {saving === task ? t('common.saving') : t('common.save')}
                        </button>
                        <button type="button" className="icon-button" onClick={() => update(task, original)} disabled={!dirty} aria-label={t('models.assignments.undo')} title={t('models.assignments.undo')}>
                          <RotateCcw size={14} aria-hidden="true" />
                        </button>
                      </span>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="section-title">
        <h3>{t('models.assignments.overridesTitle')}</h3>
      </div>
      <p className="muted small">{t('models.assignments.overridesIntro')}</p>
      {overrides.length === 0 ? <p className="muted">{t('models.assignments.noOverrides')}</p> : null}
      {overrides.length > 0 ? (
        <div className="table-scroll">
          <table className="assign-table">
            <thead>
              <tr>
                <th scope="col">{t('models.assignments.topic')}</th>
                <th scope="col">{t('models.assignments.role')}</th>
                <th scope="col">{t('models.assignments.endpoint')}</th>
                <th scope="col">{t('models.assignments.modelOverride')}</th>
                <th scope="col">{t('models.assignments.reasoningEffort')}</th>
                <th scope="col">
                  <span className="sr-only">{t('table.actions')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {overrides.map((a) => (
                <tr key={a.id}>
                  <td>
                    {topicName(a.topicId) ? (
                      <span className="stack-tight">
                        <span>{topicName(a.topicId)}</span>
                        <CopyableId value={a.topicId} />
                      </span>
                    ) : (
                      <CopyableId value={a.topicId} />
                    )}
                  </td>
                  <td>{t('enums.task.' + a.task)}</td>
                  <td>{endpointName([...endpoints, ...searchProviders], assignmentTarget(a))}</td>
                  <td className="mono">{a.modelOverride || ''}</td>
                  <td>{a.reasoningEffort ? t('enums.reasoningEffort.' + a.reasoningEffort) : ''}</td>
                  <td className="align-right">
                    {canWrite ? (
                      <button type="button" className="icon-button" onClick={() => setDeleting(a)} aria-label={t('common.delete')} title={t('common.delete')}>
                        <Trash2 size={14} aria-hidden="true" />
                      </button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {canWrite ? (
        <fieldset className="form-field wide">
          <legend className="field-label">{t('models.assignments.addOverride')}</legend>
          <ErrorState error={overrideError} inline onDismiss={() => setOverrideError(null)} />
          <div className="form-grid">
            <FormField id="ovr-topic" label={t('models.assignments.topic')} help={t('models.assignments.topicHelp')}>
              <TopicSelect id="ovr-topic" topics={topics} value={override.topicId} onChange={(v) => setOverride({ ...override, topicId: v })} />
            </FormField>
            <FormField id="ovr-task" label={t('models.assignments.role')}>
              <select id="ovr-task" value={override.task} onChange={(e) => setOverride({ ...override, task: e.target.value, target: '', modelOverride: '', reasoningEffort: '' })}>
                {MODEL_TASKS.map((task) => (
                  <option key={task} value={task}>
                    {t('enums.task.' + task)}
                  </option>
                ))}
              </select>
            </FormField>
            <FormField id="ovr-endpoint" label={t('models.assignments.endpoint')}>
              <TargetSelect
                id="ovr-endpoint"
                task={override.task}
                endpoints={endpoints}
                searchProviders={searchProviders}
                value={override.target}
                onChange={(v) => setOverride({ ...override, target: v })}
                label={t('models.assignments.endpoint')}
              />
            </FormField>
            {isSearchProviderId(override.target) ? null : (
              <FormField id="ovr-model" label={t('models.assignments.modelOverride')}>
                <input id="ovr-model" className="mono" value={override.modelOverride} onChange={(e) => setOverride({ ...override, modelOverride: e.target.value })} autoComplete="off" />
              </FormField>
            )}
            {override.task !== 'Embedding' && !isSearchProviderId(override.target) ? (
              <FormField id="ovr-effort" label={t('models.assignments.reasoningEffort')}>
                <EffortSelect id="ovr-effort" value={override.reasoningEffort} onChange={(v) => setOverride({ ...override, reasoningEffort: v })} label={t('models.assignments.reasoningEffort')} />
              </FormField>
            ) : null}
          </div>
          <div className="form-actions">
            <button type="button" className="button secondary" onClick={addOverride} disabled={addingOverride || !override.topicId || !override.target}>
              <Plus size={14} aria-hidden="true" /> {addingOverride ? t('common.working') : t('models.assignments.addOverride')}
            </button>
          </div>
        </fieldset>
      ) : null}

      <TestModal
        open={testingSearch}
        title={t('models.assignments.testSearch')}
        run={(b) => apiClient.testWebSearch(b)}
        onClose={() => setTestingSearch(false)}
      />
      <ConfirmModal
        open={bulkConfirm && Boolean(bulkEndpoint)}
        title={t('models.assignments.bulkTitle')}
        message={bulkEndpoint ? t('models.assignments.bulkMessage', { name: bulkEndpoint.name, count: tasksForEndpoint(bulkEndpoint).length }) : ''}
        confirmLabel={t('models.assignments.bulkApply')}
        onClose={() => setBulkConfirm(false)}
        onConfirm={applyBulk}
      />
      <ConfirmModal
        open={Boolean(deleting)}
        title={t('models.assignments.deleteTitle')}
        message={deleting ? t('models.assignments.deleteMessage', { role: t('enums.task.' + deleting.task), topic: topicName(deleting.topicId) || deleting.topicId }) : ''}
        confirmLabel={t('common.delete')}
        danger
        onClose={() => setDeleting(null)}
        onConfirm={async () => {
          await apiClient.deleteModelAssignment(deleting.id);
          addNotification(t('admin.deleted'), 'success');
          await load();
        }}
      />
    </div>
  );
}

AssignmentsTab.propTypes = {
  endpoints: PropTypes.array.isRequired,
  canWrite: PropTypes.bool,
  initialTopicId: PropTypes.string
};
