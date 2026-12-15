/**
 * /api/unfurl — "Save from URL".
 *
 * The client sends a link and gets back the page's title, description, image
 * and kind so it can create a note without the student retyping anything.
 *
 *   POST /api/unfurl  { url } → { kind, url, title, description, image, siteName }
 *
 * Three sources, cheapest first:
 *   - YouTube: the public oEmbed endpoint (no API key, gives title + thumbnail).
 *   - X/Twitter: page metadata where the network serves it; a sensible title
 *     fallback otherwise (X blocks anonymous scraping).
 *   - Everything else: Open Graph / Twitter-card / <title> tags from the page.
 *
 * The route fetches an arbitrary URL on behalf of the user, so it refuses
 * private and loopback hosts (SSRF guard), only accepts http(s), caps the
 * response size and times out. It is a Pro feature and rate-limited.
 */
import { Hono } from 'hono';
import { z } from 'zod';
import { zValidator } from '@hono/zod-validator';
import { requireAuth } from '../lib/session.js';
import { requirePro } from '../lib/tier.js';
import { rateLimitMiddleware } from '../lib/rateLimit.js';

export type UnfurlKind = 'youtube' | 'twitter' | 'article' | 'file';

export interface UnfurlResult {
  kind: UnfurlKind;
  url: string;
  title: string;
  description: string | null;
  image: string | null;
  siteName: string | null;
}

export const unfurlRouter = new Hono();
unfurlRouter.use('*', requireAuth);
unfurlRouter.use('*', requirePro);
// Fetching someone else's page is the expensive part; 20 links a minute is
// plenty for a student clipping pages.
unfurlRouter.use('*', rateLimitMiddleware(20, 60_000));

const MAX_BYTES = 400_000;
const FETCH_TIMEOUT_MS = 8_000;
const USER_AGENT = 'Mozilla/5.0 (compatible; StudyWorks/1.0; +https://studyworks.app)';

export function classifyUrl(url: URL): UnfurlKind {
  const host = url.hostname.replace(/^www\./, '').toLowerCase();
  if (host === 'youtube.com' || host === 'youtu.be' || host === 'm.youtube.com' || host.endsWith('.youtube.com')) {
    return 'youtube';
  }
  if (host === 'twitter.com' || host === 'x.com' || host === 'mobile.twitter.com' || host === 'mobile.x.com') {
    return 'twitter';
  }
  if (/\.(pdf|docx?|pptx?|xlsx?|png|jpe?g|gif|webp|mp3|mp4|zip)$/i.test(url.pathname)) {
    return 'file';
  }
  return 'article';
}

/** Refuse addresses that point back into the server's own network. */
export function isPrivateHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host) return true;
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true;
  if (host === '::1' || host === '0:0:0:0:0:0:0:1') return true;
  if (host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80')) return true; // IPv6 private/link-local
  const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
  }
  return false;
}

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
}

function stripTags(s: string): string {
  return s.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Read <meta> tags and the <title> into one lowercase-keyed map. */
export function readPageMeta(html: string): Record<string, string> {
  const out: Record<string, string> = {};
  const metaTags = html.match(/<meta\b[^>]*>/gi) ?? [];
  for (const tag of metaTags) {
    const attrs: Record<string, string> = {};
    const attrRe = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
    let m: RegExpExecArray | null;
    while ((m = attrRe.exec(tag))) {
      attrs[m[1].toLowerCase()] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? '');
    }
    const key = (attrs.property || attrs.name || '').toLowerCase();
    const value = attrs.content;
    if (key && value && out[key] === undefined) out[key] = value.trim();
  }
  const titleMatch = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  if (titleMatch && !out['og:title']) {
    out['title'] = decodeEntities(stripTags(titleMatch[1]));
  }
  return out;
}

async function fetchText(url: string, accept: string): Promise<{ text: string; contentType: string; finalUrl: string }> {
  const res = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, Accept: accept },
    redirect: 'follow',
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`The page answered ${res.status}.`);
  const contentType = res.headers.get('content-type') || '';
  const length = Number(res.headers.get('content-length') || 0);
  if (length > MAX_BYTES * 4) throw new Error('That page is too large to preview.');
  const text = (await res.text()).slice(0, MAX_BYTES);
  return { text, contentType, finalUrl: res.url || url };
}

async function unfurlYouTube(url: URL): Promise<UnfurlResult> {
  let title = '';
  let description: string | null = null;
  let image: string | null = null;
  let siteName = 'YouTube';
  try {
    const res = await fetch(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(url.toString())}&format=json`,
      { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) },
    );
    if (res.ok) {
      const data: any = await res.json();
      title = String(data?.title || '');
      siteName = String(data?.provider_name || 'YouTube');
      image = data?.thumbnail_url ? String(data.thumbnail_url) : null;
      description = data?.author_name ? `Video by ${data.author_name}` : null;
    }
  } catch { /* fall through to page metadata */ }

  if (!title) {
    try {
      const { text } = await fetchText(url.toString(), 'text/html');
      const meta = readPageMeta(text);
      title = meta['og:title'] || meta['title'] || '';
      description = description || meta['og:description'] || meta['description'] || null;
      image = image || meta['og:image'] || meta['twitter:image'] || null;
      siteName = meta['og:site_name'] || siteName;
    } catch { /* fall through to fallback title */ }
  }

  return {
    kind: 'youtube',
    url: url.toString(),
    title: title || 'YouTube video',
    description,
    image,
    siteName,
  };
}

export async function unfurlUrl(raw: string): Promise<UnfurlResult> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw Object.assign(new Error('That is not a valid link.'), { status: 400 });
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw Object.assign(new Error('Only http and https links can be saved.'), { status: 400 });
  }
  if (isPrivateHost(url.hostname)) {
    throw Object.assign(new Error('That link points to a private address.'), { status: 400 });
  }

  const kind = classifyUrl(url);
  if (kind === 'youtube') return unfurlYouTube(url);

  if (kind === 'file') {
    const name = decodeURIComponent(url.pathname.split('/').filter(Boolean).pop() || url.hostname);
    return { kind: 'file', url: url.toString(), title: name, description: null, image: null, siteName: url.hostname };
  }

  try {
    const { text, contentType, finalUrl } = await fetchText(url.toString(), 'text/html,application/xhtml+xml');
    if (contentType && !contentType.includes('html')) {
      const name = decodeURIComponent(url.pathname.split('/').filter(Boolean).pop() || url.hostname);
      return { kind: 'file', url: finalUrl, title: name, description: null, image: null, siteName: url.hostname };
    }
    const meta = readPageMeta(text);
    const title = meta['og:title'] || meta['twitter:title'] || meta['title'] || '';
    const description = meta['og:description'] || meta['twitter:description'] || meta['description'] || null;
    const image = meta['og:image'] || meta['twitter:image'] || null;
    const siteName = meta['og:site_name'] || meta['twitter:site'] || url.hostname.replace(/^www\./, '');
    const fallbackTitle = kind === 'twitter'
      ? `Post on ${url.hostname.replace(/^www\./, '')}`
      : url.hostname.replace(/^www\./, '');
    return {
      kind,
      url: finalUrl,
      title: stripTags(title).slice(0, 200) || fallbackTitle,
      description: description ? decodeEntities(stripTags(description)).slice(0, 500) : null,
      image: image || null,
      siteName,
    };
  } catch (e: any) {
    // A page that blocks bots can still be saved as a plain link note.
    if (e?.name === 'TimeoutError' || e?.name === 'AbortError') {
      throw Object.assign(new Error('That page took too long to answer.'), { status: 504 });
    }
    if (typeof e?.status === 'number') throw e;
    return {
      kind,
      url: url.toString(),
      title: url.hostname.replace(/^www\./, ''),
      description: null,
      image: null,
      siteName: url.hostname.replace(/^www\./, ''),
    };
  }
}

unfurlRouter.post('/', zValidator('json', z.object({
  url: z.string().min(1).max(2048),
})), async c => {
  const { url } = c.req.valid('json');
  try {
    const result = await unfurlUrl(url);
    return c.json(result);
  } catch (e: any) {
    const status = typeof e?.status === 'number' ? e.status : 502;
    return c.json({ error: e?.message || 'Could not fetch that URL.' }, status);
  }
});
