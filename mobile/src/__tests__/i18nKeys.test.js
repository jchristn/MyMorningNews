import fs from 'fs';
import path from 'path';
import { parseSync, traverse } from '@babel/core';
import { en } from '@/i18n/catalog';
import { humanizeKey } from '@/i18n/humanize';
import { initI18n } from '@/i18n/runtime';

// Guards against translation keys showing on screen. i18n.test.js checks that every 'mobile.*' key the app names
// exists; this checks what that cannot see: keys outside the mobile namespace (which the app never loads), enum maps
// that miss a value the server can send, and the fallback for a key that is still missing at run time.

const srcDir = path.join(__dirname, '..');
const repoRoot = path.join(__dirname, '..', '..', '..');
const enumsDir = path.join(repoRoot, 'src', 'MyMorningNews.Core', 'Enums');

function sourceFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const full = path.join(dir, d.name);
    if (d.isDirectory()) return d.name === '__tests__' || full.endsWith(path.join('i18n', 'catalog')) ? [] : sourceFiles(full);
    return /\.(js|jsx)$/.test(d.name) ? [full] : [];
  });
}

/** The literal strings a key expression can start with: 'a', 'a' + x, `a${x}`, c ? 'a' : 'b'. Null for a variable. */
function keyStarts(node) {
  if (!node) return [];
  if (node.type === 'StringLiteral') return [node.value];
  if (node.type === 'TemplateLiteral') return [node.quasis[0].value.cooked];
  if (node.type === 'BinaryExpression' && node.operator === '+') return keyStarts(node.left);
  if (node.type === 'ConditionalExpression') return [...keyStarts(node.consequent), ...keyStarts(node.alternate)];
  if (node.type === 'LogicalExpression') return [...keyStarts(node.left), ...keyStarts(node.right)];
  return null;
}

/** Every t(...) call whose key does not start in the mobile namespace, as "file:line key". */
function keysOutsideMobile() {
  const bad = [];
  for (const file of sourceFiles(srcDir)) {
    const code = fs.readFileSync(file, 'utf8');
    const ast = parseSync(code, { filename: file, babelrc: false, configFile: false, presets: [], parserOpts: { sourceType: 'module', plugins: ['jsx'] } });
    traverse(ast, {
      CallExpression(p) {
        const callee = p.node.callee;
        const isT = (callee.type === 'Identifier' && callee.name === 't') || (callee.type === 'MemberExpression' && !callee.computed && callee.property.name === 't');
        if (!isT || p.node.arguments.length === 0) return;
        const starts = keyStarts(p.node.arguments[0]);
        if (starts === null) return;
        for (const s of starts) if (!s.startsWith('mobile.')) bad.push(path.relative(srcDir, file) + ':' + p.node.loc.start.line + ' ' + s);
      },
    });
  }
  return bad;
}

/** The member names of a C# enum in Core/Enums. */
function csharpEnum(name) {
  const text = fs.readFileSync(path.join(enumsDir, name + '.cs'), 'utf8');
  const body = text.slice(text.indexOf('{', text.indexOf(' enum ')));
  return [...body.matchAll(/^\s+([A-Z][A-Za-z0-9]*)\s*(?:=\s*-?\d+)?\s*,?\s*$/gm)].map((m) => m[1]);
}

function pick(prefix) {
  return prefix.split('.').reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), en);
}

// Catalog maps the app indexes with a value from the server, and the server enum each must cover completely.
const ENUM_MAPS = {
  'enums.topicStatus': 'TopicStatusEnum',
  'enums.tier': 'FindingTierEnum',
  'enums.category': 'FindingCategoryEnum',
  'enums.evidenceRole': 'EvidenceRoleEnum',
  'enums.predictionStatus': 'PredictionStatusEnum',
  'enums.suggestionStatus': 'SuggestionStatusEnum',
  'enums.priority': 'SuggestionPriorityEnum',
  'enums.effort': 'SuggestionEffortEnum',
  'enums.briefingStatus': 'BriefingStatusEnum',
  'enums.briefingKind': 'BriefingKindEnum',
  'enums.runStatus': 'RunStatusEnum',
  'enums.trigger': 'RunTriggerEnum',
  'enums.stageStatus': 'StageStatusEnum',
  'enums.disposition': 'SearchResultDispositionEnum',
  'enums.audience': 'AudienceLevelEnum',
  'enums.horizon': 'HorizonEnum',
  'enums.weight': 'DimensionWeightEnum',
  'enums.constraint': 'ConstraintKindEnum',
  'enums.requestStatus': 'ResearchRequestStatusEnum',
  'enums.length': 'DeliverableLengthEnum',
  'notify.kinds': 'NotificationKindEnum',
  'notify.channels': 'NotificationChannelEnum',
  'schedule.types': 'IntervalTypeEnum',
  'schedule.missedPolicies': 'MissedRunPolicyEnum',
  'plan.sources': 'PlanSourceEnum',
  'preferences.statuses': 'PreferenceStatusEnum',
  'preferences.kinds': 'PreferenceKindEnum',
  'reader.itemTypes': 'BriefingItemTypeEnum',
  'insights.feedback.targets': 'FeedbackTargetTypeEnum',
  'insights.feedback.channels': 'FeedbackChannelEnum',
  'comparison.kinds': 'BriefingDeltaKindEnum',
  'editions.lookbackModes': 'LookbackModeEnum',
  'setup.kind': 'SetupCheckKindEnum',
  'setup.state': 'SetupCheckStateEnum',
};

describe('translation keys never reach the screen', () => {
  it('passes only mobile.* keys to t(); the app loads no other namespace', () => {
    expect(keysOutsideMobile()).toEqual([]);
  });

  it.each(Object.entries(ENUM_MAPS))('names every value of the server enum in mobile.%s', (prefix, enumName) => {
    const map = pick(prefix);
    expect(map).toBeTruthy();
    expect(csharpEnum(enumName).filter((v) => typeof map[v] !== 'string')).toEqual([]);
  });

  it('names every research pipeline stage the server records', () => {
    const pipeline = fs.readFileSync(path.join(repoRoot, 'src', 'MyMorningNews.Core', 'Pipeline', 'ResearchPipeline.cs'), 'utf8');
    const list = /\{\s*("AssembleContext"[^}]*)\}/.exec(pipeline);
    expect(list).toBeTruthy();
    const stages = [...list[1].matchAll(/"([A-Za-z]+)"/g)].map((m) => m[1]);
    expect(stages.length).toBeGreaterThan(5);
    expect(stages.filter((s) => typeof en.enums.stage[s] !== 'string')).toEqual([]);
  });

  it('shows readable words, not the key, for a key that is still missing', () => {
    expect(humanizeKey('mobile.enums.stage.ComposeBriefing')).toBe('Compose briefing');
    expect(humanizeKey('common.previousPage')).toBe('Previous page');
    expect(humanizeKey('mobile.notify.kinds.TopicsOverLimit')).toBe('Topics over limit');
    expect(humanizeKey('mobile.setup.kind.API')).toBe('API');
    const i18n = initI18n('en');
    expect(i18n.t('mobile.enums.stage.SomethingNew')).toBe('Something new');
    expect(i18n.t('mobile.enums.stage.SomethingNew', { defaultValue: 'Fallback' })).toBe('Fallback');
    expect(i18n.t('mobile.common.previousPage')).toBe('Previous');
  });
});
