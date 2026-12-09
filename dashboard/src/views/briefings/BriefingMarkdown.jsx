import { useMemo, useState } from 'react';
import PropTypes from 'prop-types';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import MarkdownView from '../../components/MarkdownView.jsx';
import { citationAnchor, linkCitations, matchSections, sectionAnchor, splitBriefingMarkdown, splitSourceList, splitSubsections } from '../../utils/briefing.js';

const CITE_PREFIX = '#briefing-cite-';

export function scrollToAnchor(id) {
  const el = typeof document !== 'undefined' ? document.getElementById(id) : null;
  if (!el) return;
  if (typeof el.scrollIntoView === 'function') el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  el.classList.add('anchor-flash');
  window.setTimeout(() => el.classList.remove('anchor-flash'), 1600);
}

// In-page citation links scroll to the Sources entry; every other link opens in a new tab.
function BriefingLink({ node: _node, href, children, ...props }) {
  const { t } = useTranslation();
  if (href && href.startsWith(CITE_PREFIX)) {
    const number = href.slice(CITE_PREFIX.length);
    return (
      <a
        href={href}
        className="citation-link"
        aria-label={t('briefings.reader.citation', { number })}
        onClick={(e) => {
          e.preventDefault();
          scrollToAnchor(citationAnchor(number));
        }}
      >
        {children}
      </a>
    );
  }
  return (
    <a {...props} href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  );
}

BriefingLink.propTypes = { node: PropTypes.object, href: PropTypes.string, children: PropTypes.node };

const COMPONENTS = { a: BriefingLink };

// A section's level-three groups (one per topic in an edition) as cards that open and close, all open at first.
// With more than one card, one button collapses or expands them all.
function BriefingGroups({ intro, groups }) {
  const { t } = useTranslation();
  const [closed, setClosed] = useState({});
  const anyOpen = groups.some((_, i) => !closed[i]);
  function setAll(open) {
    setClosed(open ? {} : Object.fromEntries(groups.map((_, i) => [i, true])));
  }
  return (
    <>
      {intro ? <MarkdownView source={linkCitations(intro)} components={COMPONENTS} /> : null}
      {groups.length > 1 ? (
        <div className="briefing-group-actions">
          <button type="button" className="button secondary small" onClick={() => setAll(!anyOpen)}>
            {anyOpen ? t('briefings.reader.collapseAll') : t('briefings.reader.expandAll')}
          </button>
        </div>
      ) : null}
      <div className="briefing-groups">
        {groups.map((g, i) => {
          const open = !closed[i];
          return (
            <details
              key={i + ':' + g.heading}
              className="briefing-group"
              open={open}
              onToggle={(e) => {
                const next = e.currentTarget.open;
                setClosed((c) => (Boolean(c[i]) === !next ? c : { ...c, [i]: !next }));
              }}
            >
              <summary>
                {open ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronRight size={16} aria-hidden="true" />}
                <h3>{g.heading}</h3>
                {g.count > 0 ? <span className="muted small">{t('briefings.reader.groupItems', { count: g.count })}</span> : null}
              </summary>
              <div className="briefing-group-body">
                <MarkdownView source={linkCitations(g.body)} components={COMPONENTS} />
              </div>
            </details>
          );
        })}
      </div>
    </>
  );
}

BriefingGroups.propTypes = { intro: PropTypes.string, groups: PropTypes.array.isRequired };

function isSources(chunk) {
  return (chunk.section && chunk.section.source === 'citations') || /^sources$/i.test(chunk.heading);
}

// A composed briefing, rendered sanitized: the opening, then each section under an anchor the outline links to.
// Numbered citations link to the Sources list, whose entries carry their own anchors. sectionExtra(chunk) renders
// extra content under a section (the inline feedback slot). showTitle renders the level-one title. currentSectionId
// highlights the section the audio player is reading. collapsibleGroups shows each level-three group in a section (an
// edition's topics) as a card that opens and closes.
export default function BriefingMarkdown({ markdown, sections = [], showTitle = false, sectionExtra = null, currentSectionId = null, collapsibleGroups = false }) {
  const parsed = useMemo(() => splitBriefingMarkdown(markdown), [markdown]);
  const chunks = useMemo(() => matchSections(parsed.chunks, sections), [parsed, sections]);
  return (
    <article className="briefing-article">
      {showTitle && parsed.title ? <h1 className="briefing-title">{parsed.title}</h1> : null}
      {parsed.preamble ? <MarkdownView source={linkCitations(parsed.preamble)} components={COMPONENTS} className="briefing-opening" /> : null}
      {chunks.map((chunk) => {
        const list = isSources(chunk) ? splitSourceList(chunk.body) : { entries: [], trailing: '' };
        const sources = list.entries;
        const speaking = Boolean(currentSectionId && chunk.section && chunk.section.id === currentSectionId);
        const grouped = collapsibleGroups && sources.length === 0 ? splitSubsections(chunk.body) : null;
        return (
          <section
            key={chunk.key}
            id={sectionAnchor(chunk.key)}
            className={'briefing-section' + (speaking ? ' speaking' : '')}
            aria-label={chunk.heading}
            aria-current={speaking ? 'true' : undefined}
            data-speaking={speaking ? 'true' : undefined}
            tabIndex={-1}
          >
            <h2>{chunk.heading}</h2>
            {sources.length > 0 ? (
              <ol className="briefing-sources markdown-view">
                {sources.map((s) => (
                  <li key={s.number} id={citationAnchor(s.number)} value={s.number} tabIndex={-1}>
                    <MarkdownView source={s.text} className="inline" />
                  </li>
                ))}
              </ol>
            ) : null}
            {sources.length > 0 && list.trailing ? <MarkdownView source={list.trailing} components={COMPONENTS} className="briefing-sources-note" /> : null}
            {sources.length === 0 && grouped && grouped.groups.length > 0 ? <BriefingGroups intro={grouped.intro} groups={grouped.groups} /> : null}
            {sources.length > 0 || (grouped && grouped.groups.length > 0) ? null : (
              <MarkdownView source={linkCitations(chunk.body)} components={COMPONENTS} />
            )}
            {sectionExtra ? sectionExtra(chunk) : null}
          </section>
        );
      })}
    </article>
  );
}

BriefingMarkdown.propTypes = {
  markdown: PropTypes.string,
  sections: PropTypes.array,
  showTitle: PropTypes.bool,
  sectionExtra: PropTypes.func,
  currentSectionId: PropTypes.string,
  collapsibleGroups: PropTypes.bool
};
