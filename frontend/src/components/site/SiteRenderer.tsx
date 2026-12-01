 
import React from 'react';
import styles from './site.module.css';
import { SiteContactForm, SiteForm, SiteTracker, SiteZoom } from './SiteClient';
import { SitePixel } from '@/components/site-pixel/SitePixel';
import { siteFontVars } from './site-fonts';
import { layoutOf } from './site-styles';
import {
  ctaHref,
  isBlogPath,
  siteOrigin,
  whatsappHref,
  type PublicPageResponse,
  type SiteBlock,
  type SiteCta,
} from '@/lib/site-public';

type Props = {
  data: PublicPageResponse;
  /** Prefix for internal links: '' on the site's own host, '/site/{sub}' in path mode. */
  linkBase: string;
  /** Appended to internal links (preview token). */
  linkQuery?: string;
};

const s = (v: unknown): string => (typeof v === 'string' ? v : '');
const list = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

/** Year of publishing; an unpublished preview shows the current year. */
function copyrightYear(publishedAt: string | null | undefined): number {
  return (publishedAt ? new Date(publishedAt) : new Date()).getFullYear();
}

function paragraphs(text: string) {
  return text
    .split(/\n{2,}|\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p, i) => <p key={i}>{p}</p>);
}

/**
 * Renders one page section the way the public site does. The live site renders a page of them;
 * the visual editor (G3.4) renders them one at a time with the same code, so what the owner
 * edits is what visitors see.
 */
export function blockRenderer(data: PublicPageResponse, linkBase: string, linkQuery = '') {
  const { site, page, path } = data;
  // Every page needs one main heading (H1) for search engines: the banner has it; on a page
  // without a banner, the first section's heading takes it (styled the same).
  let mainHeadingUsed = page.blocks.some((b) => b.type === 'hero');
  const sectionHeading = (text: string) => {
    if (mainHeadingUsed) return <h2 className={styles.h2}>{text}</h2>;
    mainHeadingUsed = true;
    return <h1 className={styles.h2}>{text}</h1>;
  };
  // Crop photos around their subject (G3.5 art direction found where it is).
  const focus = (url: string | null | undefined): React.CSSProperties | undefined => {
    const position = url ? site.brand.photoFocus?.[url] : undefined;
    return position ? { objectPosition: position } : undefined;
  };
  const theme = site.theme;
  const hasContactBlock = page.blocks.some((b) => b.type === 'contact');
  // Website forms placed on this page (a form CTA scrolls to its form).
  const formIdsOnPage = page.blocks
    .filter((b) => b.type === 'form' && typeof b.formId === 'string' && data.forms?.[b.formId as string])
    .map((b) => b.formId as string);
  // G11.6: a blog page served at company.com/blog: blog links stay as they are there, the home
  // link goes to the company's own site, and other Leadhood pages keep their Leadhood address.
  const mountedBlog = Boolean(site.blogOrigin) && isBlogPath(path);
  const internal = (href: string) => {
    if (!href.startsWith('/')) return href;
    const [target, hash] = href.split('#');
    if (mountedBlog && !isBlogPath(target)) {
      if (target === '/') return `${site.blogOrigin}/`;
      const home = siteOrigin(site.subdomain, site.domain);
      if (home) return `${home}${target}${linkQuery}${hash ? `#${hash}` : ''}`;
    }
    const full = linkBase ? (target === '/' ? linkBase : `${linkBase}${target}`) : target;
    return `${full || '/'}${linkQuery}${hash ? `#${hash}` : ''}`;
  };
  const brandStyle = {
    ...(site.brand.primaryColor ? { '--primary': site.brand.primaryColor } : {}),
    ...(site.brand.accentColor ? { '--accent': site.brand.accentColor } : {}),
  } as React.CSSProperties;

  const ctaLink = (cta: SiteCta | undefined, ghost = false) => {
    if (!cta) return null;
    const href = ctaHref(cta, site, page.title, hasContactBlock, formIdsOnPage);
    if (!href) return null;
    const external = /^https?:/.test(href) && cta.action !== 'link';
    const track =
      cta.action === 'whatsapp'
        ? 'whatsapp_click'
        : cta.action === 'call'
          ? 'call_click'
          : cta.action === 'download'
            ? 'download_click'
            : undefined;
    return (
      <a
        className={ghost ? styles.btnGhost : styles.btn}
        href={href.startsWith('/') ? internal(href) : href}
        data-track={track}
        {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      >
        {cta.label}
      </a>
    );
  };

  let alt = false;
  const section = (block: SiteBlock, children: React.ReactNode, opts: { id?: string; noAlt?: boolean } = {}) => {
    const useAlt = !opts.noAlt && alt;
    if (!opts.noAlt) alt = !alt;
    return (
      <section key={block.id} id={opts.id} className={`${styles.section} ${useAlt ? styles.sectionAlt : ''}`}>
        <div className={styles.container}>{children}</div>
      </section>
    );
  };

  // Blog (G9.1): post cards, used by the blog list and an article's "related" posts.
  type PostCard = {
    title: string;
    path: string;
    excerpt: string;
    coverUrl: string | null;
    coverAlt: string;
    publishedAt: string;
    readingMinutes: number;
    tags: { label: string; path: string }[];
  };
  const postDate = (iso: string) => new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(iso));
  const tagChips = (tags: { label: string; path: string }[]) =>
    tags.length ? (
      <ul className={styles.tagList}>
        {tags.map((t) => (
          <li key={t.path}>
            <a className={styles.tagChip} href={internal(t.path)}>
              {t.label}
            </a>
          </li>
        ))}
      </ul>
    ) : null;
  const postCards = (posts: PostCard[], headingLevel: 'h2' | 'h3') => (
    <div className={styles.grid3}>
      {posts.map((p) => {
        const Title = headingLevel;
        return (
          <article key={p.path} className={styles.postCard}>
            {p.coverUrl && <img className={styles.postImage} src={p.coverUrl} alt={p.coverAlt} loading="lazy" decoding="async" style={focus(p.coverUrl)} />}
            <div className={styles.productBody}>
              {p.publishedAt ? (
                <p className={styles.tag}>
                  {postDate(p.publishedAt)} · {p.readingMinutes} min read
                </p>
              ) : null}
              <Title className={styles.h3}>
                <a className={styles.postLink} href={internal(p.path)}>
                  {p.title}
                </a>
              </Title>
              {p.excerpt && <p className={styles.muted}>{p.excerpt}</p>}
            </div>
          </article>
        );
      })}
    </div>
  );

  const renderBlock = (block: SiteBlock) => {
    const heading = s(block.heading);
    switch (block.type) {
      case 'blog_list':
        return section(
          block,
          <>
            {heading && sectionHeading(heading)}
            {postCards(list<PostCard>(block.posts), 'h2')}
          </>,
          { noAlt: true },
        );
      case 'article': {
        const tags = list<{ label: string; path: string }>(block.tags);
        const related = list<PostCard>(block.related);
        const wa = s(block.whatsappUrl);
        const updated = s(block.updatedAt);
        // G10.3: table of contents, author box, category, and the post's WhatsApp buttons.
        const toc = list<{ level: number; text: string; id: string }>(block.toc);
        const author = (block.author ?? null) as { name: string; jobTitle: string | null; bio: string | null; photoUrl: string | null } | null;
        const category = (block.category ?? null) as { label: string; path: string } | null;
        const waHref = wa || whatsappHref(site, s(block.title));
        const body = waHref
          ? s(block.html).replaceAll(
              'href="#whatsapp"',
              `href="${waHref.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}" target="_blank" rel="noopener noreferrer" data-track="whatsapp_click"`,
            )
          : s(block.html).replace(/<p data-wa-button[^>]*>[\s\S]*?<\/p>/g, '');
        mainHeadingUsed = true;
        return (
          <React.Fragment key={block.id}>
            <section className={styles.section}>
              <div className={styles.container}>
                <article className={styles.article}>
                  <nav aria-label="Breadcrumb" className={styles.breadcrumbs}>
                    <a href={internal('/')}>{site.name}</a> › <a href={internal('/blog')}>Blog</a>
                    {category && (
                      <>
                        {' '}
                        › <a href={internal(category.path)}>{category.label}</a>
                      </>
                    )}
                  </nav>
                  <h1 className={styles.articleTitle} data-speakable="title">{s(block.title)}</h1>
                  <p className={styles.tag}>
                    {s(block.authorName)} · <time dateTime={s(block.publishedAt)}>{postDate(s(block.publishedAt))}</time> · {Number(block.readingMinutes) || 1} min read
                    {updated && updated.slice(0, 10) !== s(block.publishedAt).slice(0, 10) && <> · Updated {postDate(updated)}</>}
                  </p>
                  {s(block.coverUrl) && (
                    <img className={styles.articleCover} src={s(block.coverUrl)} alt={s(block.coverAlt)} style={focus(s(block.coverUrl))} />
                  )}
                  {toc.length > 0 && (
                    <nav className={styles.toc} aria-label="Contents">
                      <p>Contents</p>
                      <ol>
                        {toc.map((h) => (
                          <li key={h.id} data-level={h.level}>
                            <a href={`#${h.id}`}>{h.text}</a>
                          </li>
                        ))}
                      </ol>
                    </nav>
                  )}
                  {/* Cleaned on the server before it was saved (G9.1, G10.3): text, links, photos and the blog's blocks. */}
                  <div className={styles.articleBody} data-speakable="body" dangerouslySetInnerHTML={{ __html: body }} />
                  {tagChips(tags)}
                  {author && (
                    <aside className={styles.authorBox} aria-label="About the author">
                      {author.photoUrl && <img src={author.photoUrl} alt={author.name} loading="lazy" />}
                      <div>
                        <p className={styles.h3}>{author.name}</p>
                        {author.jobTitle && <p className={styles.muted}>{author.jobTitle}</p>}
                        {author.bio && <p>{author.bio}</p>}
                      </div>
                    </aside>
                  )}
                  <div className={`${styles.card} ${styles.articleCta}`}>
                    <p className={styles.h3}>Questions about this? Ask {site.name} on WhatsApp.</p>
                    {wa ? (
                      <a className={styles.btn} href={wa} data-track="whatsapp_click" target="_blank" rel="noopener noreferrer">
                        Chat on WhatsApp
                      </a>
                    ) : (
                      ctaLink({ label: 'Chat on WhatsApp', action: 'whatsapp' })
                    )}
                  </div>
                </article>
              </div>
            </section>
            {related.length > 0 && (
              <section className={`${styles.section} ${styles.sectionAlt}`}>
                <div className={styles.container}>
                  <h2 className={styles.h2}>More from {site.name}</h2>
                  {postCards(related, 'h3')}
                </div>
              </section>
            )}
          </React.Fragment>
        );
      }
      case 'local_page': {
        // G9.5: a city page — the owner's words, the product's real price, real numbers only.
        const product = (block.product ?? null) as { name: string; description: string; price: string | null; imageUrl: string | null } | null;
        const faqs = list<{ q: string; a: string }>(block.faqs);
        const others = list<{ title: string; path: string }>(block.others);
        const wa = s(block.whatsappUrl);
        const customers = Number(block.customers) || 0;
        const paras = (text: string) =>
          text
            .split(/\n{2,}|\n/)
            .map((t) => t.trim())
            .filter(Boolean)
            .map((t, i) => <p key={i}>{t}</p>);
        mainHeadingUsed = true;
        return (
          <React.Fragment key={block.id}>
            <section className={styles.section}>
              <div className={styles.container}>
                <article className={styles.article}>
                  <nav aria-label="Breadcrumb" className={styles.breadcrumbs}>
                    <a href={internal('/')}>{site.name}</a> › <a href={internal('/in')}>Areas we serve</a>
                  </nav>
                  <h1 className={styles.articleTitle}>{s(block.title)}</h1>
                  {customers > 0 && (
                    <p className={styles.tag}>
                      {customers === 1 ? `A customer in ${s(block.city)} has bought from us` : `${customers} customers in ${s(block.city)} have bought from us`}
                    </p>
                  )}
                  <div className={styles.articleBody}>{paras(s(block.intro))}</div>
                  {product && (
                    <div className={`${styles.card} ${styles.articleCta}`}>
                      {product.imageUrl && <img className={styles.articleCover} src={product.imageUrl} alt={product.name} style={focus(product.imageUrl)} />}
                      <p className={styles.h3}>{product.name}</p>
                      {product.price && <p className={styles.price}>{product.price}</p>}
                      {product.description && <p className={styles.muted}>{product.description}</p>}
                    </div>
                  )}
                  {s(block.localWork) && (
                    <div className={styles.articleBody}>
                      <h2>Our work in {s(block.city)}</h2>
                      {paras(s(block.localWork))}
                    </div>
                  )}
                  {s(block.deliveryNote) && (
                    <div className={styles.articleBody}>
                      <h2>Delivery to {s(block.city)}</h2>
                      {paras(s(block.deliveryNote))}
                    </div>
                  )}
                  {faqs.length > 0 && (
                    <div className={styles.articleBody}>
                      <h2>Questions from {s(block.city)}</h2>
                      {faqs.map((f, i) => (
                        <React.Fragment key={i}>
                          <h3>{f.q}</h3>
                          <p>{f.a}</p>
                        </React.Fragment>
                      ))}
                    </div>
                  )}
                  <div className={`${styles.card} ${styles.articleCta}`}>
                    <p className={styles.h3}>Ask {site.name} on WhatsApp.</p>
                    {wa ? (
                      <a className={styles.btn} href={wa} data-track="whatsapp_click" target="_blank" rel="noopener noreferrer">
                        Chat on WhatsApp
                      </a>
                    ) : (
                      ctaLink({ label: 'Chat on WhatsApp', action: 'whatsapp' })
                    )}
                  </div>
                  {others.length > 0 && (
                    <div className={styles.tagList}>
                      {others.map((o) => (
                        <a key={o.path} className={styles.tagChip} href={internal(o.path)}>
                          {o.title}
                        </a>
                      ))}
                    </div>
                  )}
                </article>
              </div>
            </section>
          </React.Fragment>
        );
      }
      case 'hero': {
        const image = s(block.imageUrl);
        const layout = layoutOf(theme, 'hero', block.variant);
        const words = (
          <>
            <h1 className={styles.h1}>{heading}</h1>
            {s(block.subheading) && <p className={styles.lead}>{s(block.subheading)}</p>}
            <div className={styles.heroActions}>
              {ctaLink(block.primaryCta as SiteCta | undefined)}
              {ctaLink(block.secondaryCta as SiteCta | undefined, true)}
            </div>
          </>
        );
        if (layout === 'cover' && image) {
          return (
            <section key={block.id} className={styles.heroCover}>
              <img className={styles.heroCoverImage} src={image} alt={heading} style={focus(image)} fetchPriority="high" />
              <div className={styles.container}>{words}</div>
            </section>
          );
        }
        if (layout === 'banner') {
          return (
            <section key={block.id} className={styles.heroBanner}>
              <div className={styles.container}>{words}</div>
              {image && <img className={styles.heroBannerImage} src={image} alt={heading} style={focus(image)} fetchPriority="high" />}
            </section>
          );
        }
        if (layout === 'centered' || (layout === 'cover' && !image)) {
          return (
            <section key={block.id} className={`${styles.hero} ${styles.heroCentered}`}>
              <div className={styles.container}>
                {words}
                {image && <img className={styles.heroCenteredImage} src={image} alt={heading} style={focus(image)} fetchPriority="high" />}
              </div>
            </section>
          );
        }
        return (
          <section key={block.id} className={styles.hero}>
            <div className={`${styles.container} ${image ? styles.heroGrid : ''}`}>
              <div>{words}</div>
              {image && <img className={styles.heroImage} src={image} alt={heading} style={focus(image)} fetchPriority="high" />}
            </div>
          </section>
        );
      }
      case 'text':
        return section(
          block,
          <div className={`${styles.prose} ${layoutOf(theme, 'text', block.variant) === 'centered' ? styles.textCentered : ''}`}>
            {heading && sectionHeading(heading)}
            {paragraphs(s(block.body))}
          </div>,
        );
      case 'features': {
        const items = list<{ title: string; text: string }>(block.items);
        const layout = layoutOf(theme, 'features', block.variant);
        const grid = items.length === 4 ? styles.grid4 : items.length === 2 ? styles.grid2 : styles.grid3;
        return section(
          block,
          <>
            {heading && sectionHeading(heading)}
            <div className={`${grid} ${layout === 'numbered' ? styles.numbered : layout === 'lines' ? styles.lines : ''}`}>
              {items.map((f, i) => (
                <div key={i} className={styles.card}>
                  <div className={styles.featureMark} />
                  <h3 className={styles.h3}>{f.title}</h3>
                  {f.text && <p className={styles.muted}>{f.text}</p>}
                </div>
              ))}
            </div>
          </>,
        );
      }
      case 'products': {
        const items = list<{ id: string; name: string; description: string; category: string | null; price: string | null; imageUrl: string | null }>(block.items);
        const anyImage = items.some((p) => p.imageUrl);
        const layout = layoutOf(theme, 'products', block.variant);
        const wrap = layout === 'tall' ? styles.tallGrid : layout === 'list' ? styles.productList : items.length === 3 ? styles.grid3 : styles.grid4;
        return section(
          block,
          <>
            {heading && sectionHeading(heading)}
            <div className={wrap}>
              {items.map((p) => (
                <article key={p.id} className={styles.productCard}>
                  {p.imageUrl ? (
                    <img className={styles.productImage} src={p.imageUrl} alt={p.name} style={focus(p.imageUrl)} loading="lazy" />
                  ) : anyImage ? (
                    // Keep rows aligned when only some products have photos.
                    <div className={styles.productImage} />
                  ) : null}
                  <div className={styles.productBody}>
                    {p.category && <span className={styles.tag}>{p.category}</span>}
                    <h3 className={styles.h3}>{p.name}</h3>
                    {p.description && <p className={styles.muted}>{p.description.slice(0, layout === 'list' ? 260 : 140)}</p>}
                    {p.price && <span className={styles.price}>{p.price}</span>}
                  </div>
                </article>
              ))}
            </div>
          </>,
        );
      }
      case 'gallery': {
        const images = list<{ url: string; caption: string; mediaType: string }>(block.images).filter((i) => i.mediaType !== 'video');
        if (!images.length) return null;
        const layout = layoutOf(theme, 'gallery', block.variant);
        const wrap =
          layout === 'masonry'
            ? styles.masonry
            : layout === 'strip'
              ? styles.strip
              : images.length <= 2
                ? styles.grid2
                : images.length === 3
                  ? styles.grid3
                  : styles.grid4;
        return section(
          block,
          <>
            {heading && sectionHeading(heading)}
            <SiteZoom className={wrap}>
              {images.map((img, i) => {
                const alt = img.caption || heading || site.name;
                return (
                  <figure key={i} className={styles.zoomable} data-zoom={img.url} data-alt={alt} style={{ margin: 0 }}>
                    <img className={styles.galleryImage} src={img.url} alt={alt} style={focus(img.url)} loading="lazy" />
                    {img.caption && layout !== 'grid' && <figcaption>{img.caption}</figcaption>}
                  </figure>
                );
              })}
            </SiteZoom>
          </>,
        );
      }
      case 'testimonials': {
        const items = list<{ title: string; content: string }>(block.items);
        if (layoutOf(theme, 'testimonials', block.variant) === 'spotlight' && items.length) {
          const [first, ...rest] = items;
          return section(
            block,
            <>
              <div className={styles.spotlight}>
                {heading && sectionHeading(heading)}
                <blockquote className={styles.spotlightQuote}>“{first.content}”</blockquote>
                <p className={styles.muted}>— {first.title}</p>
              </div>
              {rest.length > 0 && (
                <div className={`${styles.grid3} ${styles.spotlightMore}`}>
                  {rest.slice(0, 3).map((t, i) => (
                    <figure key={i} className={styles.card}>
                      <blockquote className={styles.quote}>{t.content}</blockquote>
                      <figcaption className={styles.muted}>— {t.title}</figcaption>
                    </figure>
                  ))}
                </div>
              )}
            </>,
          );
        }
        return section(
          block,
          <>
            {heading && sectionHeading(heading)}
            <div className={styles.grid3}>
              {items.map((t, i) => (
                <figure key={i} className={styles.card}>
                  <blockquote className={styles.quote}>{t.content}</blockquote>
                  <figcaption className={styles.muted}>— {t.title}</figcaption>
                </figure>
              ))}
            </div>
          </>,
        );
      }
      case 'projects': {
        const items = list<{ title: string; summary: string }>(block.items);
        return section(
          block,
          <>
            {heading && sectionHeading(heading)}
            <div className={styles.grid2}>
              {items.map((p, i) => (
                <article key={i} className={styles.card}>
                  <h3 className={styles.h3}>{p.title}</h3>
                  <p className={styles.muted}>{p.summary}</p>
                </article>
              ))}
            </div>
          </>,
        );
      }
      case 'faq': {
        const items = list<{ q: string; a: string }>(block.items);
        return section(
          block,
          <>
            {heading && sectionHeading(heading)}
            <div>
              {items.map((f, i) => (
                <details key={i} className={styles.faqItem}>
                  <summary>{f.q}</summary>
                  <p className={styles.muted}>{f.a}</p>
                </details>
              ))}
            </div>
          </>,
        );
      }
      case 'stats': {
        const items = list<{ value: string; label: string }>(block.items);
        const band = layoutOf(theme, 'stats', block.variant) === 'band';
        const grid = (
          <div className={items.length >= 4 ? styles.grid4 : styles.grid3}>
            {items.map((st, i) => (
              <div key={i} className={styles.stat}>
                <div className={styles.statValue}>{st.value}</div>
                <div className={styles.muted}>{st.label}</div>
              </div>
            ))}
          </div>
        );
        if (band) {
          return (
            <section key={block.id} className={`${styles.section} ${styles.statsBand}`}>
              <div className={styles.container}>{grid}</div>
            </section>
          );
        }
        return section(block, grid);
      }
      case 'cta': {
        const layout = layoutOf(theme, 'cta', block.variant);
        if (layout === 'split') {
          return section(
            block,
            <div className={styles.ctaSplit}>
              <div>
                {sectionHeading(heading)}
                {s(block.text) && <p className={styles.muted}>{s(block.text)}</p>}
              </div>
              <div>{ctaLink(block.cta as SiteCta | undefined)}</div>
            </div>,
            { noAlt: true },
          );
        }
        if (layout === 'minimal') {
          return section(
            block,
            <div className={styles.ctaMinimal}>
              {sectionHeading(heading)}
              {s(block.text) && <p className={styles.lead}>{s(block.text)}</p>}
              <div className={styles.heroActions}>{ctaLink(block.cta as SiteCta | undefined)}</div>
            </div>,
            { noAlt: true },
          );
        }
        return section(
          block,
          <div className={styles.ctaBand}>
            <div>
              {sectionHeading(heading)}
              {s(block.text) && <p>{s(block.text)}</p>}
            </div>
            {ctaLink(block.cta as SiteCta | undefined)}
          </div>,
          { noAlt: true },
        );
      }
      case 'specs': {
        const columns = list<string>(block.columns);
        const rows = list<string[]>(block.rows);
        return section(
          block,
          <>
            {heading && sectionHeading(heading)}
            <div className={styles.tableWrap}>
              <table className={styles.specs}>
                <thead>
                  <tr>
                    {columns.map((c, i) => (
                      <th key={i} scope="col">
                        {c}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row, r) => (
                    <tr key={r}>
                      {columns.map((_, c) =>
                        c === 0 ? (
                          <th key={c} scope="row">
                            {row[0]}
                          </th>
                        ) : (
                          <td key={c} className={row[c] ? undefined : styles.muted}>
                            {row[c] || 'Ask us'}
                          </td>
                        ),
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {s(block.note) && <p className={`${styles.muted} ${styles.tableNote}`}>{s(block.note)}</p>}
          </>,
        );
      }
      case 'applications': {
        const items = list<{ title: string; text: string; imageUrl: string | null }>(block.items);
        // Photo tiles need photos: without any, the plain cards read better.
        const overlay = layoutOf(theme, 'applications', block.variant) === 'overlay' && items.some((a) => a.imageUrl);
        const grid = items.length === 4 ? styles.grid4 : items.length === 2 ? styles.grid2 : styles.grid3;
        return section(
          block,
          <>
            {heading && sectionHeading(heading)}
            <div className={grid}>
              {items.map((a, i) =>
                overlay ? (
                  <div key={i} className={styles.useTile}>
                    {a.imageUrl && <img src={a.imageUrl} alt={a.title} style={focus(a.imageUrl)} loading="lazy" />}
                    <div className={styles.useTileText}>
                      <h3 className={styles.h3}>{a.title}</h3>
                      {a.text && <p>{a.text}</p>}
                    </div>
                  </div>
                ) : (
                  <article key={i} className={styles.productCard}>
                    {a.imageUrl && <img className={styles.useImage} src={a.imageUrl} alt={a.title} style={focus(a.imageUrl)} loading="lazy" />}
                    <div className={styles.productBody}>
                      <h3 className={styles.h3}>{a.title}</h3>
                      {a.text && <p className={styles.muted}>{a.text}</p>}
                    </div>
                  </article>
                ),
              )}
            </div>
          </>,
        );
      }
      case 'portfolio': {
        const items = list<{ title: string; location: string; text: string; images: string[] }>(block.items);
        const alternating = layoutOf(theme, 'portfolio', block.variant) === 'alternating';
        const photos = (p: { title: string; images: string[] }) =>
          p.images?.length ? (
            <SiteZoom className={styles.projectPhotos}>
              {p.images.map((url, i) => (
                <figure key={i} className={styles.zoomable} data-zoom={url} data-alt={p.title} style={{ margin: 0 }}>
                  <img className={i === 0 ? styles.projectCover : styles.projectThumb} src={url} alt={p.title} style={focus(url)} loading="lazy" />
                </figure>
              ))}
            </SiteZoom>
          ) : null;
        return section(
          block,
          <>
            {heading && sectionHeading(heading)}
            <div className={alternating ? styles.projectRows : styles.grid2}>
              {items.map((p, i) => (
                <article key={i} className={alternating ? `${styles.projectRow} ${i % 2 ? styles.projectRowFlip : ''}` : styles.projectCard}>
                  {photos(p)}
                  <div>
                    {p.location && <span className={styles.tag}>{p.location}</span>}
                    <h3 className={styles.h3}>{p.title}</h3>
                    {p.text && <p className={styles.muted}>{p.text}</p>}
                  </div>
                </article>
              ))}
            </div>
          </>,
        );
      }
      case 'story': {
        const items = list<{ label: string; title: string; text: string; imageUrl: string | null }>(block.items);
        const timeline = layoutOf(theme, 'story', block.variant) === 'timeline';
        return section(
          block,
          <>
            {heading && sectionHeading(heading)}
            <ol className={timeline ? styles.timeline : `${styles.steps} ${items.length >= 4 ? styles.grid4 : styles.grid3}`}>
              {items.map((st, i) => (
                <li key={i} className={styles.step}>
                  <span className={styles.stepLabel}>{st.label || i + 1}</span>
                  <div>
                    {st.imageUrl && <img className={styles.stepImage} src={st.imageUrl} alt={st.title} style={focus(st.imageUrl)} loading="lazy" />}
                    <h3 className={styles.h3}>{st.title}</h3>
                    {st.text && <p className={styles.muted}>{st.text}</p>}
                  </div>
                </li>
              ))}
            </ol>
          </>,
        );
      }
      case 'form': {
        const form = data.forms?.[s(block.formId)];
        // A form that was archived or deleted leaves no empty box on the live page.
        if (!form) return null;
        const split = block.variant === 'split';
        return section(
          block,
          <div className={split ? styles.formSplit : styles.formCard}>
            <div>
              {sectionHeading(heading || form.name)}
              {s(block.text) && <p className={styles.muted}>{s(block.text)}</p>}
            </div>
            <SiteForm subdomain={site.subdomain} path={path} form={form} preview={data.preview} linkBase={linkBase} />
          </div>,
          { id: `form-${form.id}` },
        );
      }
      case 'cta_buttons': {
        const buttons = list<SiteCta>(block.buttons);
        const links = buttons.map((b, i) => <React.Fragment key={i}>{ctaLink(b, i > 0)}</React.Fragment>);
        if (block.variant === 'sticky') {
          // Fixed bar at the bottom on phones; a normal row on wide screens.
          return (
            <div key={block.id} className={styles.ctaSticky}>
              <div className={styles.ctaButtons}>{links}</div>
            </div>
          );
        }
        return section(
          block,
          <div className={block.variant === 'stacked' ? styles.ctaStacked : styles.ctaRow}>
            {heading && sectionHeading(heading)}
            {s(block.text) && <p className={styles.muted}>{s(block.text)}</p>}
            <div className={styles.ctaButtons}>{links}</div>
          </div>,
        );
      }
      case 'contact': {
        const c = site.contact;
        const wa = whatsappHref(site, page.title);
        return section(
          block,
          <>
            {sectionHeading(heading || 'Get in touch')}
            <div className={block.showForm !== false ? styles.contactGrid : ''}>
              <ul className={styles.contactList}>
                {wa && (
                  <li>
                    <strong>WhatsApp</strong>
                    <br />
                    <a href={wa} target="_blank" rel="noopener noreferrer" data-track="whatsapp_click">
                      Chat with us
                    </a>
                  </li>
                )}
                {c.phone && (
                  <li>
                    <strong>Phone</strong>
                    <br />
                    <a href={`tel:${c.phone.replace(/[^\d+]/g, '')}`} data-track="call_click">
                      {c.phone}
                    </a>
                  </li>
                )}
                {c.email && (
                  <li>
                    <strong>Email</strong>
                    <br />
                    <a href={`mailto:${c.email}`}>{c.email}</a>
                  </li>
                )}
                {c.address && (
                  <li>
                    <strong>Address</strong>
                    <br />
                    {c.address}
                    {block.showMap !== false && c.mapUrl && (
                      <>
                        <br />
                        <a href={c.mapUrl} target="_blank" rel="noopener noreferrer">
                          Open in Maps
                        </a>
                      </>
                    )}
                  </li>
                )}
                {block.showHours !== false && c.hours && (
                  <li>
                    <strong>Hours</strong>
                    <br />
                    {c.hours}
                  </li>
                )}
              </ul>
              {block.showForm !== false && <SiteContactForm subdomain={site.subdomain} path={path} preview={data.preview} />}
            </div>
          </>,
          { id: 'contact' },
        );
      }
      default:
        return null;
    }
  };

  return { renderBlock, internal, brandStyle };
}

/** Server-rendered public page: plain HTML + CSS for speed and SEO. */
export function SiteRenderer({ data, linkBase, linkQuery = '' }: Props) {
  const { site, nav, page, path } = data;
  const { renderBlock, internal, brandStyle } = blockRenderer(data, linkBase, linkQuery);
  // G11.6: at company.com/blog the menu is the company's site and the blog.
  const mountedBlog = Boolean(site.blogOrigin) && isBlogPath(path);
  const blogNav = mountedBlog
    ? [
        { title: (site.blogOrigin ?? '').replace(/^https?:\/\//, ''), path: '/' },
        { title: 'Blog', path: '/blog' },
      ]
    : nav;

  const wa = whatsappHref(site, page.title);
  return (
    <div className={`${styles.site} ${siteFontVars}`} data-theme={site.theme} style={brandStyle}>
      {data.preview && <div className={styles.previewBar}>Preview — this is your unpublished draft. Visitors don’t see it yet.</div>}
      <header className={styles.header}>
        <div className={`${styles.container} ${styles.headerInner}`}>
          <a className={styles.brand} href={internal('/')}>
            {site.brand.logoUrl && <img className={styles.logo} src={site.brand.logoUrl} alt="" />}
            {site.name}
          </a>
          {/* A landing page stays focused on its one action: no menu. */}
          {!data.landing && (mountedBlog ? blogNav : nav).length > 1 && (
            <nav className={styles.nav} aria-label="Main">
              {(mountedBlog ? blogNav : nav).map((n) => (
                <a
                  key={n.path}
                  href={internal(n.path)}
                  className={`${styles.navLink} ${n.path === path ? styles.navActive : ''}`}
                  aria-current={n.path === path ? 'page' : undefined}
                >
                  {n.title}
                </a>
              ))}
            </nav>
          )}
        </div>
      </header>
      <main>{page.blocks.map(renderBlock)}</main>
      <footer className={styles.footer}>
        <div className={`${styles.container} ${styles.footerInner}`}>
          <span>
            © {copyrightYear(site.publishedAt)} {site.name}
            {site.contact.address ? ` · ${site.contact.address}` : ''}
          </span>
          {!data.platform && (
            <span>
              Website by <a href="https://ventaiq.ai" rel="nofollow">Leadhood</a>
            </span>
          )}
        </div>
      </footer>
      {wa && (
        <a className={styles.waFloat} href={wa} target="_blank" rel="noopener noreferrer" data-track="whatsapp_click" aria-label="Chat on WhatsApp">
          <svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M17.47 14.38c-.3-.15-1.75-.86-2.02-.96-.27-.1-.47-.15-.67.15-.2.3-.77.96-.94 1.16-.17.2-.35.22-.64.07-.3-.15-1.25-.46-2.38-1.47-.88-.78-1.47-1.75-1.64-2.05-.17-.3-.02-.46.13-.6.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.03-.52-.07-.15-.67-1.6-.92-2.2-.24-.58-.49-.5-.67-.5h-.57c-.2 0-.52.07-.8.37-.27.3-1.04 1.02-1.04 2.48 0 1.46 1.07 2.88 1.21 3.08.15.2 2.1 3.2 5.08 4.49.71.31 1.26.49 1.7.62.71.23 1.36.2 1.87.12.57-.08 1.75-.72 2-1.41.25-.69.25-1.28.17-1.41-.07-.12-.27-.2-.57-.35M12.05 21.5h-.01a9.4 9.4 0 0 1-4.8-1.32l-.34-.2-3.57.94.95-3.48-.22-.36a9.43 9.43 0 1 1 7.99 4.42m8.03-17.46A11.25 11.25 0 0 0 12.05.75C5.8.75.7 5.85.7 12.1c0 2 .52 3.95 1.52 5.67L.6 23.75l6.1-1.6a11.33 11.33 0 0 0 5.35 1.36h.01c6.25 0 11.35-5.1 11.35-11.35 0-3.03-1.18-5.88-3.33-8.03" />
          </svg>
        </a>
      )}
      <SiteTracker subdomain={site.subdomain} path={path} disabled={data.preview || data.platform} />
      {/* M5: Meta pixel, only when the business switched it on, after consent. Never in previews. */}
      <SitePixel kind="site" pageRef={site.subdomain} path={path} disabled={data.preview || data.platform} />
    </div>
  );
}

/** schema.org LocalBusiness (+ products on the page) for search engines. */
/** "₹1,250 / sq ft" → "1250"; null for ranges, "on request" and other text. */
export function offerPrice(price: string | null | undefined): string | null {
  if (!price) return null;
  const amounts = price.match(/\d[\d,]*(?:\.\d+)?/g) ?? [];
  if (amounts.length !== 1) return null;
  const value = amounts[0].replace(/,/g, '');
  return Number(value) > 0 ? value : null;
}

export function siteJsonLd(data: PublicPageResponse, origin: string | null): string {
  const { site, page } = data;
  const business: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'LocalBusiness',
    name: site.name,
    ...(origin ? { url: origin } : {}),
    ...(site.contact.phone || site.contact.whatsapp ? { telephone: site.contact.phone || `+${site.contact.whatsapp}` } : {}),
    ...(site.contact.email ? { email: site.contact.email } : {}),
    ...(site.contact.address ? { address: site.contact.address } : {}),
    ...(site.brand.logoUrl ? { logo: site.brand.logoUrl, image: site.brand.logoUrl } : {}),
    ...(site.contact.hours ? { openingHours: site.contact.hours } : {}),
    ...(site.contact.mapUrl ? { hasMap: site.contact.mapUrl } : {}),
  };
  // A blog post (G9.1): the article and where it sits on the site.
  const article = page.blocks.find((b) => b.type === 'article');
  const extra: Record<string, unknown>[] = [];
  if (article) {
    const url = origin ? `${origin}${data.path}` : undefined;
    const articleAuthor = (article.author ?? null) as { name: string; jobTitle: string | null; bio: string | null; photoUrl: string | null } | null;
    const articleCategory = (article.category ?? null) as { label: string; path: string } | null;
    extra.push(
      {
        '@context': 'https://schema.org',
        '@type': ['Article', 'NewsArticle'].includes(String(article.schemaType)) ? String(article.schemaType) : 'BlogPosting',
        headline: String(article.title ?? '').slice(0, 110),
        ...(article.excerpt ? { description: article.excerpt } : {}),
        ...(article.coverUrl ? { image: article.coverUrl } : {}),
        datePublished: article.publishedAt,
        dateModified: article.updatedAt,
        // G10.3: a real person with a role and bio when the post has an author profile.
        author: articleAuthor
          ? {
              '@type': 'Person',
              name: articleAuthor.name,
              ...(articleAuthor.jobTitle ? { jobTitle: articleAuthor.jobTitle } : {}),
              ...(articleAuthor.bio ? { description: articleAuthor.bio } : {}),
              ...(articleAuthor.photoUrl ? { image: articleAuthor.photoUrl } : {}),
              worksFor: { '@type': 'Organization', name: site.name },
            }
          : { '@type': 'Organization', name: article.authorName || site.name },
        ...(articleCategory ? { articleSection: articleCategory.label } : {}),
        publisher: { '@type': 'Organization', name: site.name, ...(site.brand.logoUrl ? { logo: site.brand.logoUrl } : {}) },
        ...(url ? { mainEntityOfPage: url, url } : {}),
        // G12.1: what voice assistants read out: the headline and the opening answer.
        speakable: { '@type': 'SpeakableSpecification', cssSelector: ['[data-speakable="title"]', '[data-speakable="body"] > p:first-of-type'] },
      },
      ...(origin
        ? [
            {
              '@context': 'https://schema.org',
              '@type': 'BreadcrumbList',
              itemListElement: [
                { '@type': 'ListItem', position: 1, name: site.name, item: `${origin}/` },
                { '@type': 'ListItem', position: 2, name: 'Blog', item: `${origin}/blog` },
                ...(articleCategory
                  ? [{ '@type': 'ListItem', position: 3, name: articleCategory.label, item: `${origin}${articleCategory.path}` }]
                  : []),
                {
                  '@type': 'ListItem',
                  position: articleCategory ? 4 : 3,
                  name: String(article.title ?? ''),
                  item: `${origin}${data.path}`,
                },
              ],
            },
          ]
        : []),
    );
  }
  // G9.5: a city page: the business serving that city, its answers, and its trail.
  const localPage = page.blocks.find((b) => b.type === 'local_page');
  if (localPage) {
    const city = String(localPage.city ?? '');
    const product = localPage.product as { name?: string } | null | undefined;
    extra.push({
      '@context': 'https://schema.org',
      '@type': 'Service',
      name: String(localPage.title ?? ''),
      ...(product?.name ? { serviceType: product.name } : {}),
      provider: { '@type': 'LocalBusiness', name: site.name },
      areaServed: { '@type': 'City', name: city },
    });
    const localFaqs = list<{ q: string; a: string }>(localPage.faqs);
    if (localFaqs.length) {
      extra.push({
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        mainEntity: localFaqs.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
      });
    }
    if (origin) {
      extra.push({
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: site.name, item: `${origin}/` },
          { '@type': 'ListItem', position: 2, name: 'Areas we serve', item: `${origin}/in` },
          { '@type': 'ListItem', position: 3, name: String(localPage.title ?? ''), item: `${origin}${data.path}` },
        ],
      });
    }
  }
  // G9.4: where a page sits on the site (blog posts have their own trail above).
  if (!article && !localPage && origin && data.path !== '/' && !data.path.startsWith('/blog')) {
    extra.push({
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: site.name, item: `${origin}/` },
        { '@type': 'ListItem', position: 2, name: page.title, item: `${origin}${data.path}` },
      ],
    });
  }
  // G9.4: the questions answered on the page, as Google reads them (G10.3: and a post's FAQ block).
  const faqs = page.blocks
    .filter((b) => b.type === 'faq' || b.type === 'article')
    .flatMap((b) => list<{ q: string; a: string }>(b.type === 'article' ? b.faqs : b.items))
    .filter((f) => f.q?.trim() && f.a?.trim());
  if (faqs.length) {
    extra.push({
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: faqs.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
    });
  }
  const productBlock = page.blocks.find((b) => b.type === 'products');
  const items = list<{ name: string; imageUrl: string | null; description: string; price: string | null }>(productBlock?.items);
  const graph: Record<string, unknown>[] = [business, ...extra];
  if (items.length) {
    graph.push({
      '@context': 'https://schema.org',
      '@type': 'ItemList',
      itemListElement: items.map((p, i) => ({
        '@type': 'ListItem',
        position: i + 1,
        item: {
          '@type': 'Product',
          name: p.name,
          ...(p.imageUrl ? { image: p.imageUrl } : {}),
          ...(p.description ? { description: p.description.slice(0, 200) } : {}),
          // Only a price the page itself shows, and only when it is one clear amount.
          ...(offerPrice(p.price)
            ? {
                offers: {
                  '@type': 'Offer',
                  price: offerPrice(p.price),
                  priceCurrency: 'INR',
                  // "₹45 / sq ft": the unit stays with the price.
                  ...(p.price?.includes('/')
                    ? {
                        priceSpecification: {
                          '@type': 'UnitPriceSpecification',
                          price: offerPrice(p.price),
                          priceCurrency: 'INR',
                          unitText: p.price.split('/').slice(1).join('/').trim().slice(0, 30),
                        },
                      }
                    : {}),
                },
              }
            : {}),
        },
      })),
    });
  }
  // Escape "<" so content can't close the script tag.
  return JSON.stringify(graph.length === 1 ? business : graph).replace(/</g, '\\u003c');
}
