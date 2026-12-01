import type { CSSProperties } from 'react';
import Link from 'next/link';
import styles from './Landing.module.css';
import { CountUp, RevealRoot, RotatingWord, ScoreDial, Spotlight } from './LandingMotion';

/** Steps from the live dental hunt (2026-11-30), business names replaced with letters. */
const CONSOLE_STEPS: Array<{ text: string; api: string }> = [
  { text: 'Google Maps: 15 dental clinics in Pune', api: 'Google Maps' },
  { text: '“best dental clinic in Pune”: 0 of 15 in the top 10', api: 'Google Search' },
  { text: 'AI Mode names 3 of 15 clinics', api: 'Google AI Mode' },
  { text: 'Clinic A: no meta description, thin home page', api: 'Web Scraping' },
  { text: 'Clinic A: 2 recent 1–2★ reviews', api: 'Maps Reviews' },
];
const CONSOLE_ROWS: Array<{ name: string; score: number; tags: string[] }> = [
  { name: 'Clinic A', score: 43, tags: ['Weak website', 'Not in AI answers', 'Review complaints'] },
  { name: 'Clinic B', score: 35, tags: ['No website', 'Not on Google'] },
  { name: 'Clinic C', score: 20, tags: ['Not in AI answers'] },
];

const TICKER = [
  'Hiring: Digital Marketing Manager',
  'Missing from Google AI Mode',
  'No meta description on the home page',
  'Not in Google’s top 10 for its own city',
  '2 recent 1–2★ reviews',
  'No website on its Maps listing',
  'Opened a new outlet this year',
  'Raised a seed round',
  'LinkedIn: 11–50 employees',
  'Competitor’s customers complaining',
];

const STEPS = [
  { title: 'Say who to find', text: '“Dental clinics in Pune with weak websites.” Or let Leadhood suggest hunts from your own website.' },
  { title: 'The agent hunts', text: 'Gemini or Claude plans the Scrapingdog calls, one tool per API. You watch every step stream in.' },
  { title: 'Gaps, with proof', text: 'Each company gets a 0–100 score. Every point is a gap or a buying moment, with the page it came from.' },
  { title: 'Lead with the fix', text: 'Each first line names one real gap and how you can help. Nothing goes out until you approve it.' },
  { title: 'Monitors keep watch', text: 'Re-run a hunt on a schedule; a new hot company sends you an alert and an email.' },
];

const SIGNALS: Array<{ name: string; pts: string; text: string; tone: 'hot' | 'warm' | 'info' }> = [
  { name: 'Funding', pts: '+25', text: 'Recent rounds in Google News, money or round words required, under 12 months old.', tone: 'hot' },
  { name: 'Hiring', pts: '+15', text: 'Open marketing, sales and growth roles on Google Jobs.', tone: 'hot' },
  { name: 'Expansion', pts: '+15', text: 'New stores, outlets, plants or offices in the news.', tone: 'hot' },
  { name: 'Weak website', pts: 'up to +15', text: 'A Web Scraping audit: title, description, mobile, contact options.', tone: 'warm' },
  { name: 'Not in AI answers', pts: '+10', text: 'Left out of Google AI Overview and AI Mode for a buyer’s question.', tone: 'info' },
  { name: 'Not on Google', pts: '+10', text: 'Missing from the top 10 for what customers actually search.', tone: 'info' },
  { name: 'Review complaints', pts: 'up to +10', text: 'Recent 1–2★ Google reviews, quoted without names.', tone: 'warm' },
  { name: 'Company size', pts: '+5', text: 'Small-to-mid teams from the LinkedIn company profile.', tone: 'info' },
];

const APIS = [
  ['Google Maps', 'The businesses: name, website, phone, rating, reviews.'],
  ['Web Scraping', 'Reads each website and audits it.'],
  ['Google Search', 'Who shows up when a buyer searches; 20 companies per call.'],
  ['Google AI Overview', 'Who Google’s AI answer names and cites.'],
  ['Google AI Mode', 'Asks AI Mode the buyer’s question.'],
  ['Google Jobs', 'Open roles: budget and a need, now.'],
  ['Google News', 'Funding, launches, new outlets.'],
  ['Company Profile', 'Size, industry and HQ from LinkedIn.'],
  ['Google Maps Reviews', 'Complaints, and your competitors’ unhappy customers.'],
];

const COMPARE: Array<[string, string, string]> = [
  ['Where leads come from', 'A stored database, updated on its own schedule', 'Live Google data, fetched when you hunt'],
  ['Why a company is on the list', 'It matches a filter', 'It has gaps you can fix and signs it is ready to act'],
  ['Can you check the reason?', 'Usually a match on filters', 'Every point links to its source page'],
  ['First message', 'A template with {first_name}', 'A line that cites one real signal'],
  ['What it costs', 'Seats and contact credits', 'Scrapingdog credits, counted per API, cached'],
  ['Staying current', 'Export again later', 'Monitors re-run and alert on new hot leads'],
];

/** The marketing kit's reveal contract (data-reveal + --i); primitives.reveal() is client-only. */
/** The problem, as the three questions the four apps answer. */
const PROBLEMS: Array<{ q: string; a: string; app: string }> = [
  { q: 'Who should I sell to today?', a: 'Hunts and lead checks find businesses with a real gap and a reason to act now, each point linked to its source.', app: 'Hunts · Leads' },
  { q: "Can buyers and Google's AI find me?", a: "Website Check shows your place in Google for a buyer's search, and whether AI Overview and AI Mode name you.", app: 'Website Check' },
  { q: 'What are customers unhappy about?', a: "Review watch flags new 1–2★ reviews for you and your competitors, so you fix it before it costs you.", app: 'Review watch' },
];

const rv = (i = 0) => ({ 'data-reveal': '', style: { ['--i' as string]: i } as CSSProperties });

/** Who the headline names, in turn. The first one is what screen readers and reduced motion get. */
const AUDIENCE_WORDS = ['businesses', 'clinics', 'D2C brands', 'cafés', 'enterprises'];

const AUDIENCES: Array<{ tag: string; title: string; text: string; points: string[] }> = [
  {
    tag: 'Small business and freelancers',
    title: 'Your first clients, without a sales team',
    text: 'Name a city and a kind of business. Leadhood does the digging a sales hire would, and you approve every message.',
    points: [
      'Set up with one Scrapingdog key; a Gemini or Claude key is optional',
      'Cached answers make a re-run cost few Scrapingdog credits',
      'Every opener waits for your approval',
      'Check hunts on your phone with the Android app',
    ],
  },
  {
    tag: 'Agencies and enterprise teams',
    title: 'A pipeline that keeps filling itself',
    text: 'Run many hunts across cities and industries, share them with your team, and keep watch on the markets that matter.',
    points: [
      'Monitors re-run hunts on a schedule and alert on new hot companies',
      'Team roles: owner, admin, manager and sales agent',
      'Credit usage per API, and a daily cap on automatic sending',
      'Keys stay on the server, encrypted, and are never shown again',
    ],
  },
];

const FAQ: Array<[string, string]> = [
  ['How does this help the businesses I find?', 'Each research brief lists what is holding the business back: a weak website, missing from Google or AI answers, unhappy reviews, with the page that shows it. Your first message offers a specific improvement instead of a generic pitch.'],
  ['Where does the data come from?', 'From Scrapingdog’s APIs at the moment you run a hunt: Google Maps, Search, AI Overview, AI Mode, Jobs, News, Maps Reviews, LinkedIn company profiles and Web Scraping. Leadhood keeps no database of its own.'],
  ['Does the AI make up the score?', 'No. The AI plans which checks to run. The score is computed in code from what Scrapingdog returned, and each point is a stored signal with its source URL.'],
  ['Will it send emails on its own?', 'Not by default. Every opener waits for your approval. You can choose Watch (find and score only) or Automatic with a daily cap.'],
  ['What does a hunt cost?', 'In our live demo, 15 dental clinics took 87 Scrapingdog credits. Answers are cached, so running the same hunt again costs little, and the usage panel shows credits per API.'],
  ['Which AI does it use?', 'Claude or Gemini, whichever key you set. With no AI key, Leadhood runs a fixed plan on Scrapingdog alone and writes openers from templates.'],
];

export default function LeadhoodLanding() {
  return (
    <RevealRoot className={styles.page}>
      <span className={styles.stars} aria-hidden />
      <div className={styles.mesh} aria-hidden>
        <span className={styles.blobA} />
        <span className={styles.blobB} />
        <span className={styles.blobC} />
      </div>

      <header className={styles.navWrap}>
        <nav className={styles.nav} aria-label="Leadhood">
          <Link className={styles.brand} href="/">
            <img src="/brand/leadhood-wordmark-dark.svg" alt="Leadhood" />
          </Link>
          <span className={styles.navLinks}>
            <a className={styles.link} href="#who">Who it’s for</a>
            <a className={styles.link} href="#how">How it works</a>
            <a className={styles.link} href="#signals">Signals</a>
            <a className={styles.link} href="#data">Data</a>
            <a className={styles.link} href="/download/leadhood.apk" download>Android app</a>
            <a className={styles.ghost} href="/login">Sign in</a>
            <a className={styles.ctaSmall} href="/register">Start a hunt</a>
          </span>
        </nav>
      </header>

      <section className={styles.hero}>
        <div className={styles.heroCopy}>
          <span className={styles.eyebrow}>
            <span className={styles.pulse} /> Live Google data · 9 Scrapingdog APIs
          </span>
          <h1 className={styles.h1}>
            Find <RotatingWord words={AUDIENCE_WORDS} /> ready to grow —{' '}
            <span className={styles.gradientText}>and show them how.</span>
          </h1>
          <p className={styles.lead}>
            Small businesses make sales and growth decisions blind, and the answers are on Google. Leadhood reads them
            live through Scrapingdog: who to sell to today, whether buyers and Google&apos;s AI can find you, and what
            customers complain about. Every answer comes with its proof.
          </p>
          <div className={styles.ctaRow}>
            <a className={styles.cta} href="/register">Start a hunt</a>
            <a className={styles.ghost} href="#how">See how it works</a>
          </div>
          <p className={styles.proof}>
            Live demo: 45 companies across 3 hunts · 503 credits · every score traced to a source
          </p>
        </div>

        <Spotlight className={styles.consoleFrame}>
        <div className={styles.console} aria-label="A hunt running" data-spot="">
          <div className={styles.consoleBar}>
            <span className={styles.dots}><i /><i /><i /></span>
            <span className={styles.consoleTitle}>Hunt · Dental clinics in Pune with weak websites</span>
            <span className={styles.live}><span className={styles.pulse} /> live</span>
          </div>
          <ol className={styles.steps}>
            {CONSOLE_STEPS.map((s, i) => (
              <li key={s.text} className={styles.step} style={{ animationDelay: `${0.4 + i * 0.7}s` }}>
                <span className={styles.check}>✓</span>
                <span className={styles.stepText}>{s.text}</span>
                <span className={styles.api}>{s.api}</span>
              </li>
            ))}
          </ol>
          <div className={styles.rows}>
            {CONSOLE_ROWS.map((r, i) => (
              <div key={r.name} className={styles.row} style={{ animationDelay: `${4.2 + i * 0.45}s` }}>
                <span className={`${styles.score} ${r.score >= 40 ? styles.hot : r.score >= 25 ? styles.warm : styles.cold}`}>{r.score}</span>
                <span className={styles.co}>{r.name}</span>
                <span className={styles.tags}>
                  {r.tags.map((t) => (
                    <span key={t} className={styles.tag}>{t}</span>
                  ))}
                </span>
              </div>
            ))}
          </div>
        </div>
        </Spotlight>
      </section>

      <div className={styles.ticker} aria-label="Signals Leadhood finds">
        <div className={styles.tickerTrack}>
          {[...TICKER, ...TICKER].map((t, i) => (
            <span key={i} className={styles.tickerItem}>
              <span className={styles.tickerDot} />
              {t}
            </span>
          ))}
        </div>
      </div>

      <section className={styles.stats}>
        {[
          ['9', 'Scrapingdog APIs in every hunt'],
          ['0', 'scores made up by the AI'],
          ['87', 'credits for 15 clinics, live'],
          ['40+', 'is hot: several real reasons to talk now'],
        ].map(([n, t], i) => (
          <div key={t} className={styles.stat} {...rv(i)}>
            <CountUp className={styles.statN} value={n} />
            <div className={styles.statT}>{t}</div>
          </div>
        ))}
      </section>

      <section className={styles.section} id="problem">
        <h2 className={styles.h2} {...rv()}>Small businesses decide blind. The answers are on Google.</h2>
        <p className={styles.sub} {...rv(1)}>
          Three questions an owner asks every day. The live web answers them, but nobody has time to read it.
        </p>
        <div className={styles.grid} style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))' }}>
          {PROBLEMS.map((q, i) => (
            <div key={q.q} className={styles.apiCard} {...rv(i + 2)}>
              <span className={styles.apiNo}>{q.app}</span>
              <div className={styles.cardTitle}>{q.q}</div>
              <div className={styles.cardText}>{q.a}</div>
            </div>
          ))}
        </div>
        <div style={{ marginTop: 20 }}>
        <p className={styles.sub} {...rv(5)}>
          In one live hunt of 15 dental clinics in Pune: 0 were in Google&apos;s top results for &ldquo;best dental clinic in
          Pune&rdquo;, and 12 were never named by Google AI Mode. One clinic rated 4.7★ overall averaged 3.4★ in its latest
          10 reviews. None of them knew.
        </p>
        </div>
      </section>

      <section className={styles.section} id="who">
        <h2 className={styles.h2} {...rv()}>From a one-person agency to a full sales team</h2>
        <p className={styles.sub} {...rv(1)}>
          The same live hunt at any size, from one search on a phone to a team watching a whole market.
        </p>
        <Spotlight className={styles.audiences}>
          {AUDIENCES.map((a, i) => (
            <article key={a.tag} className={`${styles.audience} ${i === 1 ? styles.audienceBig : ''}`} data-spot="" {...rv(i + 2)}>
              <span className={styles.audienceTag}>{a.tag}</span>
              <h3 className={styles.audienceTitle}>{a.title}</h3>
              <p className={styles.cardText}>{a.text}</p>
              <ul className={styles.audienceList}>
                {a.points.map((pt) => (
                  <li key={pt}>{pt}</li>
                ))}
              </ul>
              <a className={i === 1 ? styles.cta : styles.ghost} href="/register">Start a hunt</a>
            </article>
          ))}
        </Spotlight>
      </section>

      <section className={styles.section} id="how">
        <h2 className={styles.h2} {...rv()}>From one sentence to a ranked list</h2>
        <p className={styles.sub} {...rv(1)}>Five steps, all of them visible while they happen.</p>
        <div className={styles.timeline}>
          {STEPS.map((s, i) => (
            <div key={s.title} className={styles.tStep} {...rv(i + 2)}>
              <span className={styles.tNo}>{i + 1}</span>
              <div className={styles.cardTitle}>{s.title}</div>
              <div className={styles.cardText}>{s.text}</div>
            </div>
          ))}
        </div>
      </section>

      <section className={styles.section} id="signals">
        <div className={styles.split}>
          <div>
            <h2 className={styles.h2} {...rv()}>Every point is something you can help fix</h2>
            <p className={styles.sub} {...rv(1)}>
              Scores are added up in code from what Scrapingdog returned, capped per type, so no single loud signal fills
              the score. Hot starts at 40.
            </p>
            <div className={styles.dialWrap} {...rv(2)}>
              <ScoreDial score={43} label="Hot" />
              <div className={styles.dialNotes}>
                <div><b>+15</b> weak website <span>· Web Scraping</span></div>
                <div><b>+10</b> not on Google <span>· Google Search</span></div>
                <div><b>+10</b> not in AI answers <span>· Google AI Mode</span></div>
                <div><b>+8</b> review complaints <span>· Maps Reviews</span></div>
              </div>
            </div>
          </div>
          <Spotlight className={styles.bento}>
            {SIGNALS.map((s, i) => (
              <div key={s.name} className={`${styles.bentoCard} ${styles[`tone_${s.tone}`]}`} data-spot="" {...rv(i)}>
                <div className={styles.bentoTop}>
                  <span className={styles.cardTitle}>{s.name}</span>
                  <span className={styles.pts}>{s.pts}</span>
                </div>
                <div className={styles.cardText}>{s.text}</div>
              </div>
            ))}
          </Spotlight>
        </div>
      </section>

      <section className={styles.section} id="data">
        <h2 className={styles.h2} {...rv()}>Nine Scrapingdog APIs, one hunt</h2>
        <p className={styles.sub} {...rv(1)}>Each API is one tool the agent can call. Answers are cached and every credit is counted per API.</p>
        <Spotlight className={styles.grid}>
          {APIS.map(([name, what], i) => (
            <div key={name} className={styles.apiCard} data-spot="" {...rv(i)}>
              <span className={styles.apiNo}>{String(i + 1).padStart(2, '0')}</span>
              <div className={styles.cardTitle}>{name}</div>
              <div className={styles.cardText}>{what}</div>
            </div>
          ))}
        </Spotlight>
      </section>

      <section className={styles.section}>
        <h2 className={styles.h2} {...rv()}>Not another lead list</h2>
        <p className={styles.sub} {...rv(1)}>What changes when leads come from live signals instead of a database.</p>
        <div className={styles.compare} role="table" {...rv(2)}>
          <div className={styles.cHead} role="row">
            <span role="columnheader" />
            <span role="columnheader">Lead databases</span>
            <span role="columnheader" className={styles.cUs}>Leadhood</span>
          </div>
          {COMPARE.map(([k, them, us]) => (
            <div key={k} className={styles.cRow} role="row">
              <span role="cell" className={styles.cKey}>{k}</span>
              <span role="cell" className={styles.cThem}>{them}</span>
              <span role="cell" className={styles.cUsCell}>{us}</span>
            </div>
          ))}
        </div>
      </section>

      <section className={styles.section}>
        <h2 className={styles.h2} {...rv()}>You stay in charge</h2>
        <div className={styles.modes}>
          {[
            ['Watch', 'Find and score only. No openers.'],
            ['Approve first', 'The default. Every opener waits for you.'],
            ['Automatic', 'Approves openers up to a daily cap you set.'],
          ].map(([t, d], i) => (
            <div key={t} className={`${styles.mode} ${i === 1 ? styles.modeOn : ''}`} {...rv(i + 1)}>
              <div className={styles.cardTitle}>{t}</div>
              <div className={styles.cardText}>{d}</div>
            </div>
          ))}
        </div>
        <p className={styles.sub} style={{ marginTop: 16 }}>
          Your Scrapingdog key stays on the server, encrypted, and is never shown again after you save it.
        </p>
      </section>

      <section className={styles.section}>
        <h2 className={styles.h2} {...rv()}>Questions</h2>
        <div className={styles.faq}>
          {FAQ.map(([q, a], i) => (
            <details key={q} className={styles.faqItem} {...rv(i + 1)}>
              <summary>{q}</summary>
              <p>{a}</p>
            </details>
          ))}
        </div>
      </section>

      <section className={styles.finalCta} {...rv()}>
        <span className={styles.aurora} aria-hidden />
        <h2 className={styles.finalH}>Your next customers are ready to grow. Show them how.</h2>
        <p className={styles.finalP}>Set up in minutes with your Scrapingdog key. A Gemini or Claude key is optional.</p>
        <div className={styles.ctaRow}>
          <a className={styles.ctaLight} href="/register">Start a hunt</a>
          <a className={styles.ghostLight} href="/login">Sign in</a>
        </div>
      </section>

      <footer className={styles.footer}>Leadhood · built on Scrapingdog</footer>
    </RevealRoot>
  );
}
