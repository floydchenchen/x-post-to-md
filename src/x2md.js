/*
 * x2md.js — turn an X (Twitter) post, thread or Article from the live DOM into Markdown.
 *
 * Pure DOM code, no dependencies. Exposes `globalThis.X2MD`.
 * It returns { markdown, title, images: [{ url, name }], meta } so the caller can
 * decide whether images are downloaded next to the .md file or linked remotely.
 */
(function () {
  'use strict';

  const ORIGIN = 'https://x.com';

  // ---------- small helpers ----------

  const q = (root, sel) => root.querySelector(sel);
  const qa = (root, sel) => Array.from(root.querySelectorAll(sel));
  const tid = (el) => (el && el.getAttribute && el.getAttribute('data-testid')) || '';

  function absUrl(href) {
    try {
      return new URL(href, ORIGIN).href;
    } catch (_) {
      return href;
    }
  }

  /** Best-quality URL for an image served by pbs.twimg.com. */
  function bestImageUrl(src) {
    try {
      const u = new URL(src, ORIGIN);
      if (u.hostname === 'pbs.twimg.com' && u.pathname.startsWith('/media/')) {
        // /media/ID.jpg:small  -> legacy form
        const legacy = u.pathname.match(/^(\/media\/[^.:]+)\.(\w+)(?::\w+)?$/);
        if (legacy) {
          u.pathname = legacy[1];
          u.search = '';
          u.searchParams.set('format', legacy[2]);
        }
        u.searchParams.set('name', 'orig');
      } else if (u.hostname === 'pbs.twimg.com' && /_(normal|bigger|mini|200x200|400x400)\./.test(u.pathname)) {
        u.pathname = u.pathname.replace(/_(normal|bigger|mini|200x200|400x400)\./, '_400x400.');
      }
      return u.href;
    } catch (_) {
      return src;
    }
  }

  function imageExt(url) {
    try {
      const u = new URL(url);
      const f = u.searchParams.get('format');
      if (f) return f === 'jpeg' ? 'jpg' : f;
      const m = u.pathname.match(/\.(jpe?g|png|gif|webp)$/i);
      if (m) return m[1].toLowerCase().replace('jpeg', 'jpg');
    } catch (_) { /* ignore */ }
    return 'jpg';
  }

  /** Characters that would break markdown when they come from user text. */
  function escapeText(s) {
    return s
      .replace(/\\/g, '\\\\')
      .replace(/([*_`~\[\]])/g, '\\$1')
      .replace(/</g, '&lt;');
  }

  function escapeLinkText(s) {
    return s.replace(/([\[\]])/g, '\\$1');
  }

  function yamlString(s) {
    return '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, ' ') + '"';
  }

  function isHidden(el) {
    if (el.getAttribute && el.getAttribute('aria-hidden') === 'true') return true;
    const st = el.getAttribute && el.getAttribute('style');
    return !!(st && /display:\s*none/.test(st));
  }

  // ---------- inline conversion ----------
  //
  // Inline content is first collected as "segments" so that neighbouring text
  // with the same style is merged into one **bold** run (Draft.js splits styled
  // text into many spans), then serialised.

  function styleOf(el, inherited) {
    const s = Object.assign({}, inherited);
    const tag = el.tagName;
    if (tag === 'B' || tag === 'STRONG') s.b = true;
    if (tag === 'I' || tag === 'EM') s.i = true;
    if (tag === 'S' || tag === 'DEL' || tag === 'STRIKE') s.s = true;
    if (tag === 'CODE') s.code = true;
    const st = el.getAttribute('style') || '';
    if (/font-weight:\s*(bold|[6-9]00)/.test(st)) s.b = true;
    if (/font-style:\s*italic/.test(st)) s.i = true;
    if (/line-through/.test(st)) s.s = true;
    if (/monospace/.test(st)) s.code = true;
    return s;
  }

  function linkHref(a) {
    const raw = a.getAttribute('href') || '';
    const href = absUrl(raw);
    // t.co links: X renders the real URL as (partly hidden) text — prefer that.
    if (/^https?:\/\/t\.co\//.test(href)) {
      const text = (a.textContent || '').replace(/…$/, '').trim();
      if (/^https?:\/\/\S+$/.test(text) && !/^https?:\/\/t\.co\//.test(text)) return text;
    }
    return href;
  }

  function collectInline(node, style, out, ctx) {
    if (node.nodeType === Node.TEXT_NODE) {
      if (node.nodeValue) out.push({ text: node.nodeValue, style });
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node;
    const tag = el.tagName;

    if (tag === 'BR') { out.push({ raw: '\n' }); return; }
    if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'svg' || tag === 'SVG') return;

    // KaTeX / MathML: use the TeX source.
    if (tag.toLowerCase() === 'math' || (el.classList && el.classList.contains('katex'))) {
      const ann = q(el, 'annotation[encoding="application/x-tex"]') || q(el, 'annotation');
      const tex = ann ? ann.textContent.trim() : el.textContent.trim();
      out.push({ raw: '$' + tex + '$' });
      return;
    }
    if (el.classList && el.classList.contains('katex-html')) return;

    if (tag === 'IMG') {
      const alt = el.getAttribute('alt') || '';
      const src = el.getAttribute('src') || '';
      // Emoji are rendered as <img alt="😀">.
      if (/\/emoji\//.test(src) || (alt && [...alt].length <= 3 && !/^image$/i.test(alt))) {
        out.push({ text: alt, style });
      } else if (src && ctx && ctx.allowInlineImages) {
        out.push({ raw: ctx.image(src, alt) });
      }
      return;
    }

    if (isHidden(el) && tag !== 'A') return;

    if (tag === 'A') {
      const href = linkHref(el);
      const inner = [];
      for (const c of el.childNodes) collectInline(c, styleOf(el, style), inner, ctx);
      let text = serialise(inner).trim();
      // Visible URL text in tweets is split into hidden + visible spans; use the clean URL.
      if (/^https?:\/\//.test((el.textContent || '').trim()) || /…$/.test(text)) {
        text = escapeLinkText((el.textContent || '').replace(/…$/, '').trim());
        if (/^https?:\/\/t\.co\//.test(text)) text = escapeLinkText(href);
      }
      if (!text) return;
      // Mentions and hashtags keep their natural look.
      out.push({ raw: '[' + text + '](' + href + ')' });
      return;
    }

    const st = styleOf(el, style);
    for (const c of el.childNodes) collectInline(c, st, out, ctx);
  }

  function sameStyle(a, b) {
    return !!a.b === !!b.b && !!a.i === !!b.i && !!a.s === !!b.s && !!a.code === !!b.code;
  }

  function wrap(text, style) {
    if (!text) return '';
    if (style.code) {
      const ticks = text.includes('`') ? '``' : '`';
      return ticks + text + ticks;
    }
    let body = escapeText(text);
    const m = body.match(/^(\s*)([\s\S]*?)(\s*)$/);
    let [, lead, core, trail] = m;
    if (!core) return body;
    if (style.s) core = '~~' + core + '~~';
    if (style.i) core = '*' + core + '*';
    if (style.b) core = '**' + core + '**';
    return lead + core + trail;
  }

  function serialise(segs) {
    let out = '';
    let buf = '';
    let bufStyle = null;
    const flush = () => {
      if (bufStyle) out += wrap(buf, bufStyle);
      buf = '';
      bufStyle = null;
    };
    for (const s of segs) {
      if (s.raw !== undefined) {
        flush();
        out += s.raw;
        continue;
      }
      if (bufStyle && sameStyle(bufStyle, s.style)) {
        buf += s.text;
      } else {
        flush();
        buf = s.text;
        bufStyle = s.style;
      }
    }
    flush();
    return out;
  }

  function inlineMd(el, ctx) {
    const segs = [];
    collectInline(el, {}, segs, ctx);
    return serialise(segs);
  }

  /** Text with newlines kept as markdown hard line breaks / paragraphs. */
  function paragraphs(md) {
    return md
      .replace(/\r/g, '')
      .split(/\n{2,}/)
      .map((p) => p.split('\n').map((l) => l.replace(/\s+$/, '').replace(/^(\s*)([#>])/, '$1\\$2')).join('  \n'))
      .filter((p) => p.trim())
      .join('\n\n');
  }

  // ---------- image registry ----------

  function makeImageCtx(options) {
    const images = [];
    const seen = new Map();
    return {
      images,
      allowInlineImages: false,
      image(src, alt) {
        const url = bestImageUrl(src);
        let ref = seen.get(url);
        if (!ref) {
          if (options.imageMode === 'local') {
            const name = 'images/' + String(images.length + 1).padStart(2, '0') + '.' + imageExt(url);
            images.push({ url, name });
            ref = name;
          } else {
            ref = url;
          }
          seen.set(url, ref);
        }
        const a = alt && !/^image$/i.test(alt) ? alt.replace(/[\[\]\n]/g, ' ') : 'image';
        return '![' + a + '](' + ref + ')';
      },
    };
  }

  // ---------- X Articles (long-form, Draft.js) ----------

  function draftBlocksContainer(root) {
    const view = q(root, '[data-testid="twitterArticleRichTextView"]') || root;
    const editor = q(view, '.public-DraftEditor-content, [data-testid="longformRichTextComponent"]');
    if (!editor) return null;
    // contenteditable root -> div[data-contents] -> blocks
    return q(editor, '[data-contents="true"]') || editor.firstElementChild || editor;
  }

  function listDepth(li) {
    const m = (li.className || '').match(/depth(\d+)/);
    return m ? parseInt(m[1], 10) : 0;
  }

  function convertSection(sec, ctx) {
    if (q(sec, '[role="separator"]') && !sec.textContent.trim()) return '---';

    const tex = q(sec, '[data-testid="tex-block"]');
    if (tex) {
      const ann = q(tex, 'annotation[encoding="application/x-tex"]') || q(tex, 'annotation');
      const src = ann ? ann.textContent.trim() : tex.textContent.trim();
      return '$$\n' + src + '\n$$';
    }

    const pre = q(sec, 'pre');
    if (pre) {
      const code = q(pre, 'code') || pre;
      const lm = (code.className || '').match(/language-([\w+#-]+)/);
      const text = code.textContent.replace(/\n$/, '');
      const fence = text.includes('```') ? '````' : '```';
      return fence + (lm ? lm[1] : '') + '\n' + text + '\n' + fence;
    }

    // Embedded post inside an article.
    const embedded = q(sec, 'article, [data-testid="tweet"]');
    if (embedded) {
      return quoteBlock(convertTweet(embedded, ctx, { nested: true }));
    }

    const parts = [];
    const imgs = qa(sec, 'img').filter((i) => !/profile_images|\/emoji\//.test(i.src));
    for (const img of imgs) parts.push(ctx.image(img.getAttribute('src'), img.getAttribute('alt')));
    const video = q(sec, 'video');
    if (video && video.getAttribute('poster')) {
      parts.push(ctx.image(video.getAttribute('poster'), 'video') + ' *(video)*');
    }
    // Caption: rich text nested inside the media section.
    const capEl = q(sec, '[data-testid="longformRichTextComponent"]');
    const cap = capEl ? inlineMd(capEl, ctx).trim() : '';
    if (cap) parts.push('*' + cap.replace(/^\*+|\*+$/g, '') + '*');
    if (parts.length) return parts.join('\n\n');

    const text = inlineMd(sec, ctx).trim();
    return text ? paragraphs(text) : '';
  }

  function convertDraftBlocks(container, ctx) {
    const out = [];
    for (const block of Array.from(container.children)) {
      const tag = block.tagName;
      const h = q(block, 'h1, h2, h3, h4, h5, h6') || (/^H[1-6]$/.test(tag) ? block : null);
      if (tag === 'SECTION') {
        const md = convertSection(block, ctx);
        if (md) out.push(md);
      } else if (h) {
        const level = parseInt(h.tagName[1], 10) + 1; // article title is the only "#"
        const text = inlineMd(h, ctx).trim().replace(/^\*\*(.*)\*\*$/, '$1');
        if (text) out.push('#'.repeat(Math.min(level, 6)) + ' ' + text);
      } else if (tag === 'BLOCKQUOTE') {
        const text = paragraphs(inlineMd(block, ctx).trim());
        if (text) out.push(quoteBlock(text));
      } else if (tag === 'UL' || tag === 'OL') {
        const items = qa(block, 'li').map((li, i) => {
          const indent = '   '.repeat(listDepth(li));
          const marker = tag === 'OL' ? i + 1 + '.' : '-';
          return indent + marker + ' ' + inlineMd(li, ctx).trim().replace(/\n/g, '  \n' + indent + '   ');
        });
        if (items.length) out.push(items.join('\n'));
      } else if (tag === 'PRE' || q(block, 'pre')) {
        const pre = tag === 'PRE' ? block : q(block, 'pre');
        out.push('```\n' + pre.textContent.replace(/\n$/, '') + '\n```');
      } else {
        const text = paragraphs(inlineMd(block, ctx).trim());
        if (text) out.push(text);
      }
    }
    return out.join('\n\n');
  }

  function quoteBlock(md) {
    return md
      .split('\n')
      .map((l) => (l ? '> ' + l : '>'))
      .join('\n');
  }

  // ---------- posts ----------

  function isInsideQuote(el, article) {
    for (let n = el.parentElement; n && n !== article; n = n.parentElement) {
      if (n.getAttribute('role') === 'link' && q(n, '[data-testid="User-Name"]')) return true;
    }
    return false;
  }

  function authorOf(article) {
    const un = q(article, '[data-testid="User-Name"]');
    if (!un) return { name: '', handle: '' };
    let handle = '';
    for (const a of qa(un, 'a')) {
      const t = (a.textContent || '').trim();
      if (t.startsWith('@')) { handle = t.slice(1); break; }
    }
    if (!handle) {
      const m = (un.textContent || '').match(/@(\w{1,15})/);
      if (m) handle = m[1];
    }
    const nameEl = q(un, 'a') || un;
    const segs = [];
    for (const c of nameEl.childNodes) collectInline(c, {}, segs, null);
    const name = segs.map((s) => s.text || '').join('').split('@')[0].trim();
    return { name, handle };
  }

  function permalinkOf(article) {
    const times = qa(article, 'time').filter((t) => !isInsideQuote(t, article));
    const time = times[0];
    const a = time && time.closest('a');
    return {
      url: a ? absUrl(a.getAttribute('href')).replace(/\/(analytics|photo\/\d+)$/, '') : location.href.split('?')[0],
      datetime: time ? time.getAttribute('datetime') : '',
    };
  }

  function statusIdOf(url) {
    const m = (url || '').match(/status\/(\d+)/);
    return m ? m[1] : '';
  }

  function convertTweet(article, ctx, opts) {
    opts = opts || {};
    const parts = [];

    const isArticle = !!q(article, '[data-testid="twitterArticleRichTextView"]');
    if (isArticle) return convertArticleBody(article, ctx);

    if (opts.nested) {
      const au = authorOf(article);
      const pl = permalinkOf(article);
      const who = au.handle ? '**' + escapeText(au.name || au.handle) + '** [@' + au.handle + '](' + ORIGIN + '/' + au.handle + ')' : '';
      parts.push(who + (pl.url && statusIdOf(pl.url) ? ' · [' + (pl.datetime ? pl.datetime.slice(0, 10) : 'link') + '](' + pl.url + ')' : ''));
    }

    const textEl = qa(article, '[data-testid="tweetText"]').find((t) => opts.nested || !isInsideQuote(t, article));
    if (textEl) parts.push(paragraphs(inlineMd(textEl, ctx).trim()));

    // Media (photos, video posters, GIFs)
    const media = [];
    for (const ph of qa(article, '[data-testid="tweetPhoto"]')) {
      if (!opts.nested && isInsideQuote(ph, article)) continue;
      const img = q(ph, 'img');
      const video = q(ph, 'video');
      if (video && video.getAttribute('poster')) {
        media.push(ctx.image(video.getAttribute('poster'), 'video') + ' *(video — [watch on X](' + permalinkOf(article).url + '))*');
      } else if (img) {
        media.push(ctx.image(img.getAttribute('src'), img.getAttribute('alt')));
      }
    }
    if (!media.length) {
      for (const v of qa(article, 'video[poster]')) {
        if (!opts.nested && isInsideQuote(v, article)) continue;
        media.push(ctx.image(v.getAttribute('poster'), 'video') + ' *(video — [watch on X](' + permalinkOf(article).url + '))*');
      }
    }
    if (media.length) parts.push(media.join('\n\n'));

    // Preview card of an X Article that the post shares
    const artCover = q(article, '[data-testid="article-cover-image"]');
    if (artCover && (opts.nested || !isInsideQuote(artCover, article))) {
      let box = artCover;
      for (let i = 0; i < 6 && box.parentElement && box.parentElement !== article; i++) {
        box = box.parentElement;
        if ((box.innerText || '').replace(/^\s*article\s*$/im, '').trim()) break;
      }
      const lines = (box.innerText || '').split('\n').map((s) => s.trim()).filter(Boolean);
      const label = lines.find((l) => !/^article$/i.test(l)) || 'X Article';
      const img = q(artCover, 'img');
      const link = (box.closest('a[href]') || q(box, 'a[href]'));
      const href = link ? absUrl(link.getAttribute('href')) : permalinkOf(article).url;
      if (img) parts.push(ctx.image(img.getAttribute('src'), 'article cover'));
      parts.push('📰 [' + escapeLinkText(label) + '](' + href + ')');
    }

    // Link preview card
    const card = q(article, '[data-testid="card.wrapper"]');
    if (card && (opts.nested || !isInsideQuote(card, article))) {
      const a = q(card, 'a[href]');
      if (a) {
        const title = (card.innerText || '').split('\n').map((s) => s.trim()).filter(Boolean);
        const label = title.find((t) => !/^[\w.-]+\.\w{2,}$/.test(t)) || title[0] || linkHref(a);
        parts.push('🔗 [' + escapeLinkText(label) + '](' + linkHref(a) + ')');
      }
    }

    // Quoted post
    if (!opts.nested) {
      const quote = qa(article, '[role="link"]').find((n) => q(n, '[data-testid="User-Name"]') && n.closest('article') === article);
      if (quote) {
        const inner = convertQuoted(quote, ctx);
        if (inner) parts.push(quoteBlock(inner));
      }
    }

    return parts.filter(Boolean).join('\n\n');
  }

  function convertQuoted(node, ctx) {
    const au = authorOf(node);
    const head = au.handle ? '**' + escapeText(au.name || au.handle) + '** [@' + au.handle + '](' + ORIGIN + '/' + au.handle + ')' : '';
    const parts = [head];
    const text = q(node, '[data-testid="tweetText"]');
    if (text) parts.push(paragraphs(inlineMd(text, ctx).trim()));
    const media = qa(node, '[data-testid="tweetPhoto"] img, video[poster]').map((m) =>
      m.tagName === 'VIDEO' ? ctx.image(m.getAttribute('poster'), 'video') : ctx.image(m.getAttribute('src'), m.getAttribute('alt'))
    );
    if (media.length) parts.push(media.join('\n\n'));
    return parts.filter(Boolean).join('\n\n');
  }

  function convertArticleBody(root, ctx) {
    const parts = [];
    const view = q(root, '[data-testid="twitterArticleRichTextView"]');
    // Cover image: the first photo that is outside the rich text body.
    const cover = qa(root, '[data-testid="tweetPhoto"] img').find((i) => !(view && view.contains(i)));
    if (cover) parts.push(ctx.image(cover.getAttribute('src'), 'cover'));
    const blocks = draftBlocksContainer(root);
    if (blocks) parts.push(convertDraftBlocks(blocks, ctx));
    return parts.join('\n\n');
  }

  // ---------- page-level export ----------

  function tweetArticles() {
    return qa(document, 'article[data-testid="tweet"], article[role="article"], article[data-testid="twitterArticleReadView"]').filter(
      (a, i, arr) => arr.indexOf(a) === i && !a.parentElement.closest('article')
    );
  }

  function currentStatusId() {
    return statusIdOf(location.pathname);
  }

  /** On a status page: the opened post and the author's own replies around it (a thread). */
  function threadFor(focal) {
    const all = tweetArticles();
    const idx = all.indexOf(focal);
    if (idx < 0) return [focal];
    const handle = authorOf(focal).handle;
    let start = idx;
    while (start > 0 && authorOf(all[start - 1]).handle === handle) start--;
    let end = idx;
    while (end + 1 < all.length && authorOf(all[end + 1]).handle === handle) end++;
    return all.slice(start, end + 1);
  }

  function findFocal() {
    const id = currentStatusId();
    const all = tweetArticles();
    if (id) {
      const hit = all.find((a) => statusIdOf(permalinkOf(a).url) === id);
      if (hit) return hit;
    }
    return all[0] || null;
  }

  /** First sentence (or line) of a post's text, used as its title. */
  function firstSentence(text, max) {
    const t = (text || '').replace(/https?:\/\/\S+/g, '').trim();
    const line = t.split(/\n/).map((l) => l.trim()).find(Boolean) || '';
    // End at the first sentence break that leaves a real sentence (skips "e.g.").
    const re = /[.!?](?=\s|$)|[。！？]/g;
    let out = line;
    let m;
    while ((m = re.exec(line))) {
      if ([...line.slice(0, m.index)].length >= 12) {
        out = line.slice(0, m.index + 1);
        break;
      }
    }
    out = out.trim();
    if ([...out].length > max) out = [...out].slice(0, max).join('').trim() + '…';
    return out;
  }

  /**
   * File name that looks like the original title. Characters that file systems
   * (or Obsidian links) reject are swapped for their full-width look-alikes.
   */
  function fileTitle(s) {
    const map = { '/': '／', '\\': '＼', ':': '：', '*': '＊', '?': '？', '"': '＂', '<': '＜', '>': '＞', '|': '｜', '#': '＃', '^': '＾', '[': '［', ']': '］', '~': '～' };
    return (s || '')
      .replace(/[\u0000-\u001f]/g, ' ')
      .replace(/[\/\\:*?"<>|#^\[\]~]/g, (c) => map[c])
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 150)
      .replace(/^\.+/, '')
      .replace(/[. ]+$/, '') || 'x-post';
  }


  /**
   * Export.
   * @param {Element|null} target  an <article> (null = the page's main post)
   * @param {{imageMode:'local'|'remote', thread:boolean, frontMatter:boolean}} options
   */
  function exportPost(target, options) {
    options = Object.assign({ imageMode: 'local', thread: true, frontMatter: true }, options || {});
    const ctx = makeImageCtx(options);

    // Stand-alone article page (x.com/i/article/...) may have no <article> wrapper.
    let focal = target || findFocal();
    if (!focal) {
      const view = q(document, '[data-testid="twitterArticleRichTextView"]');
      if (!view) throw new Error('No post found on this page.');
      focal = view.closest('article') || view.parentElement;
    }

    const au = authorOf(focal);
    const pl = permalinkOf(focal);
    const isArticle = !!q(focal, '[data-testid="twitterArticleRichTextView"]');

    let title;
    let body;
    if (isArticle) {
      const tEl = q(focal, '[data-testid="twitter-article-title"]');
      title = tEl ? tEl.textContent.trim() : 'X Article';
      body = convertArticleBody(focal, ctx);
    } else {
      // Only the post opened on its own page is expanded into the author's thread.
      const isFocal = !!currentStatusId() && statusIdOf(pl.url) === currentStatusId();
      const posts = options.thread && isFocal ? threadFor(focal) : [focal];
      const chunks = posts.map((p) => convertTweet(p, ctx));
      body = chunks.join('\n\n---\n\n');
      const firstText = q(posts[0], '[data-testid="tweetText"]');
      title = firstSentence(firstText ? firstText.textContent : '', 100) || 'Post by @' + au.handle;
    }

    const date = pl.datetime ? new Date(pl.datetime) : null;
    const dateStr = date ? date.toISOString().slice(0, 10) : '';
    const header = [];
    if (options.frontMatter) {
      header.push('---');
      header.push('title: ' + yamlString(title));
      header.push('author: ' + yamlString(au.name + (au.handle ? ' (@' + au.handle + ')' : '')));
      header.push('source: ' + pl.url);
      if (pl.datetime) header.push('published: ' + pl.datetime);
      header.push('exported: ' + new Date().toISOString());
      header.push('---');
      header.push('');
    }
    if (isArticle) header.push('# ' + title, '');
    const byline =
      '> ' +
      (au.name ? '**' + escapeText(au.name) + '** ' : '') +
      (au.handle ? '[@' + au.handle + '](' + ORIGIN + '/' + au.handle + ')' : '') +
      (dateStr ? ' · ' + dateStr : '') +
      ' · [Original post](' + pl.url + ')';
    header.push(byline, '');

    const markdown = (header.join('\n') + '\n' + body.trim() + '\n').replace(/\n{3,}/g, '\n\n');
    const baseName = fileTitle(title);
    return { markdown, title, baseName, images: ctx.images, meta: { author: au, url: pl.url, datetime: pl.datetime, isArticle } };
  }

  globalThis.X2MD = { exportPost, tweetArticles, findFocal, authorOf, permalinkOf, bestImageUrl, _inlineMd: inlineMd };
})();
