'use client';

import '@/app/marketing-sections/skills.css';
import { useCallback, useDeferredValue, useEffect, useId, useMemo, useRef, useState } from 'react';
import { IconSearch, IconX } from '@tabler/icons-react';
import type { LandingKey } from '@/i18n/landing';
import { useMkt } from '../../context';
import { Button, Container, Section } from '../../primitives';
import { SKILLS, SKILL_JOBS, isSkillJobId, type Skill, type SkillJobId } from './skills-data';

/** How many skills a job shows before "+ N more" (the `top` ones come first). */
const TOP_COUNT = 3;

const JOB_KEY: Record<SkillJobId, LandingKey> = {
  sales: 'sklJobSales',
  groups: 'sklJobGroups',
  followups: 'sklJobFollowups',
  social: 'sklJobSocial',
  ads: 'sklJobAds',
  studio: 'sklJobStudio',
  website: 'sklJobWebsite',
  operations: 'sklJobOperations',
  manager: 'sklJobManager',
  sourcing: 'sklJobSourcing',
  connect: 'sklJobConnect',
};

/** Per job: `top` skills first, then the rest in inventory order. */
const BY_JOB: Record<SkillJobId, Skill[]> = Object.fromEntries(
  SKILL_JOBS.map((job) => {
    const list = SKILLS.filter((s) => s.job === job.id);
    return [job.id, [...list.filter((s) => s.top), ...list.filter((s) => !s.top)]];
  }),
) as Record<SkillJobId, Skill[]>;

const HASH_PREFIX = '#skills-';

function jobFromHash(hash: string): SkillJobId | null {
  if (!hash.startsWith(HASH_PREFIX)) return null;
  const id = decodeURIComponent(hash.slice(HASH_PREFIX.length));
  return isSkillJobId(id) ? id : null;
}

function fill(text: string, vars: Record<string, string | number>): string {
  return text.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

/**
 * "Everything it can do" (#skills), landing spec §3 item 6 and §6. A dense, searchable list of
 * every skill, grouped by job. No props: data from skills-data.ts, strings skl* from
 * i18n/landing-sections/skills.ts.
 *
 * Hash contract: `#skills-<job>` (job id from SKILL_JOB_IDS) on load or on `hashchange`
 * selects that job and scrolls the section into view. Picking a chip rewrites the hash with
 * history.replaceState (`#skills-<job>`, or `#skills` for All), so it never adds history entries.
 */
export default function Skills() {
  const { t, whatsappUrl, scrollToId } = useMkt();
  const uid = useId();
  const [query, setQuery] = useState('');
  const [job, setJob] = useState<SkillJobId | null>(null);
  const [open, setOpen] = useState<ReadonlySet<SkillJobId>>(() => new Set());
  const inputRef = useRef<HTMLInputElement>(null);
  const chipRefs = useRef<Partial<Record<SkillJobId | 'all', HTMLButtonElement | null>>>({});
  const deferredQuery = useDeferredValue(query);

  // #skills-<job> on load and on hashchange (session A's job cards link here).
  useEffect(() => {
    const apply = () => {
      const fromHash = jobFromHash(window.location.hash);
      if (!fromHash) return;
      setJob(fromHash);
      setQuery('');
      requestAnimationFrame(() => {
        // Bring the chip into the sideways row by hand: chip.scrollIntoView() would also
        // scroll the page and cancel the smooth scroll to the section.
        const chip = chipRefs.current[fromHash];
        const row = chip?.parentElement;
        if (chip && row) row.scrollLeft = chip.offsetLeft - row.offsetLeft - (row.clientWidth - chip.offsetWidth) / 2;
        scrollToId('skills');
      });
    };
    apply();
    window.addEventListener('hashchange', apply);
    return () => window.removeEventListener('hashchange', apply);
  }, [scrollToId]);

  const pickJob = useCallback((next: SkillJobId | null) => {
    setJob(next);
    try {
      const url = `${window.location.pathname}${window.location.search}${next ? HASH_PREFIX + next : '#skills'}`;
      window.history.replaceState(window.history.state, '', url);
    } catch {
      /* ignore (sandboxed frames) */
    }
  }, []);

  const terms = useMemo(
    () =>
      deferredQuery
        .toLocaleLowerCase()
        .split(/\s+/)
        .filter(Boolean),
    [deferredQuery],
  );

  const groups = useMemo(() => {
    const jobs = job ? SKILL_JOBS.filter((j) => j.id === job) : SKILL_JOBS;
    return jobs
      .map((j) => {
        const haystackJob = `${j.name} ${t(JOB_KEY[j.id])}`.toLocaleLowerCase();
        const items = terms.length
          ? BY_JOB[j.id].filter((s) => {
              const hay = `${s.title.toLocaleLowerCase()} ${haystackJob}`;
              return terms.every((term) => hay.includes(term));
            })
          : BY_JOB[j.id];
        return { job: j.id, items };
      })
      .filter((g) => g.items.length > 0);
  }, [job, terms, t]);

  const shown = groups.reduce((n, g) => n + g.items.length, 0);
  const searching = terms.length > 0;
  const filtered = searching || job !== null;

  const toggle = (id: SkillJobId) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const clear = () => {
    setQuery('');
    inputRef.current?.focus();
  };

  const chips: { id: SkillJobId | null; label: string }[] = [
    { id: null, label: t('sklAll') },
    ...SKILL_JOBS.map((j) => ({ id: j.id, label: t(JOB_KEY[j.id]) })),
  ];

  return (
    <Section id="skills" labelledBy="mkt-h-skills" className="mkt-skl">
      <Container>
        <header className="mkt-skl-head">
          <h2 id="mkt-h-skills" className="mkt-h2 mkt-skl-title">
            {t('sklTitle')}
          </h2>
          <p className="mkt-skl-count">
            {fill(t('sklCount'), { count: SKILLS.length, jobs: SKILL_JOBS.length })}
          </p>
          <p className="mkt-lead mkt-skl-lead">{t('sklLead')}</p>
          <p className="mkt-skl-evolving">{t('sklEvolving')}</p>
        </header>

        <div className="mkt-skl-tools">
          <div className="mkt-skl-search" role="search">
            <label htmlFor={`${uid}-q`} className="mkt-sr-only">
              {t('sklSearchLabel')}
            </label>
            <IconSearch size={18} aria-hidden="true" className="mkt-skl-search-icon" />
            <input
              ref={inputRef}
              id={`${uid}-q`}
              type="search"
              className="mkt-skl-input"
              placeholder={t('sklSearchPlaceholder')}
              value={query}
              autoComplete="off"
              spellCheck={false}
              enterKeyHint="search"
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && query) {
                  e.preventDefault();
                  setQuery('');
                }
              }}
            />
            {query ? (
              <button type="button" className="mkt-skl-clear" onClick={clear} aria-label={t('sklClear')}>
                <IconX size={16} aria-hidden="true" />
              </button>
            ) : null}
          </div>

          <div className="mkt-skl-chips" role="group" aria-label={t('sklJobsLabel')}>
            {chips.map((c) => {
              const pressed = job === c.id;
              return (
                <button
                  key={c.id ?? 'all'}
                  ref={(el) => {
                    chipRefs.current[c.id ?? 'all'] = el;
                  }}
                  type="button"
                  className="mkt-skl-chip"
                  aria-pressed={pressed}
                  data-track="skills_job"
                  data-track-detail={c.id ?? 'all'}
                  onClick={() => pickJob(c.id)}
                >
                  {c.label}
                  {c.id ? <span className="mkt-skl-chip-n">{BY_JOB[c.id].length}</span> : null}
                </button>
              );
            })}
          </div>

          <p className="mkt-skl-status" role="status" aria-live="polite">
            {filtered ? (shown === 1 ? t('sklShowingOne') : fill(t('sklShowing'), { count: shown })) : ''}
          </p>
        </div>

        {groups.length === 0 ? (
          <div className="mkt-skl-empty">
            <p className="mkt-skl-empty-text">{fill(t('sklEmpty'), { query: deferredQuery.trim() })}</p>
            <Button variant="wa" href={whatsappUrl}>
              {t('sklAskWa')}
            </Button>
          </div>
        ) : (
          <div className="mkt-skl-groups">
            {groups.map((g) => {
              // While searching or with one job picked, every match shows; otherwise top 3.
              const full = filtered || open.has(g.job);
              const items = full ? g.items : g.items.slice(0, TOP_COUNT);
              const hidden = g.items.length - TOP_COUNT;
              const listId = `${uid}-${g.job}`;
              return (
                <section key={g.job} className="mkt-skl-group" aria-labelledby={`${listId}-h`}>
                  <div className="mkt-skl-group-head">
                    <h3 id={`${listId}-h`} className="mkt-skl-group-title">
                      {t(JOB_KEY[g.job])}
                    </h3>
                    <span className="mkt-skl-group-n">
                      {fill(t('sklGroupCount'), { count: BY_JOB[g.job].length })}
                    </span>
                  </div>
                  <ul id={listId} className="mkt-skl-list" lang="en" data-cols={items.length > 4 ? 2 : undefined}>
                    {items.map((s) => (
                      <li key={s.id} className="mkt-skl-item" data-top={s.top ? '' : undefined}>
                        {s.title}
                      </li>
                    ))}
                  </ul>
                  {!filtered && hidden > 0 ? (
                    <button
                      type="button"
                      className="mkt-skl-more"
                      aria-expanded={full}
                      aria-controls={listId}
                      onClick={() => toggle(g.job)}
                    >
                      {full ? t('sklLess') : fill(t('sklMore'), { count: hidden })}
                    </button>
                  ) : null}
                </section>
              );
            })}
          </div>
        )}
      </Container>
    </Section>
  );
}
