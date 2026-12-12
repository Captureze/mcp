import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ToolContext } from './context.ts';
import { guard, resolveCaptureUrl } from '../lib/format.ts';
import { loadPublicSite, toPublicCapture, toPublicSite } from '../lib/public.ts';
import type { CaptureRecord, Schedule } from '../lib/types.ts';
import { findCapture } from '../lib/captures.ts';
import { CapturezeApiError } from '../lib/errors.ts';

/**
 * ChatGPT compatibility layer.
 *
 * ChatGPT connectors (and deep research in particular) require a server to
 * expose exactly two tools — `search` and `fetch`, each taking a single string
 * — and deep research will not use anything else. They are thin views over the
 * same account data the captureze_* tools serve, so other clients can ignore
 * them.
 *
 * The result payload also goes out as a JSON string in the text content, which
 * is the shape ChatGPT parses.
 */

const SITE_PREFIX = 'site:';
const CAPTURE_PREFIX = 'capture:';

interface SearchResult {
  id: string;
  title: string;
  text: string;
  url: string;
}

function siteConsoleUrl(baseUrl: string, siteId: string): string {
  return `${baseUrl}/app/sites/${siteId}`;
}

function siteSummary(schedule: Schedule): string {
  const site = toPublicSite(schedule);
  const parts = [
    `Monitored page ${site.url}.`,
    site.monitoring_active ? `Captured on schedule "${site.cron_expression}".` : 'Scheduled capture paused.',
    site.last_capture_at ? `Last capture ${site.last_capture_at}.` : 'No captures yet.',
    site.last_diff_percent === null ? '' : `Last change ${site.last_diff_percent.toFixed(2)}%.`,
  ];
  return parts.filter(Boolean).join(' ');
}

function matches(site: Schedule, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  const haystack = `${site.name} ${site.url}`.toLowerCase();
  return needle.split(/\s+/).some((token) => haystack.includes(token));
}

/** Account-wide capture search; null where the install has no /api/captures. */
async function searchCaptures(ctx: ToolContext, query: string): Promise<CaptureRecord[] | null> {
  // The API caps q at 200 characters.
  const q = query.trim().slice(0, 200);
  try {
    const list = await ctx.client.listCaptures({ q: q || undefined, limit: 10 });
    return list.captures ?? [];
  } catch (error) {
    if (error instanceof CapturezeApiError && error.status === 404) return null;
    throw error;
  }
}

export function registerChatGptTools(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'search',
    {
      title: 'Search Captureze',
      description:
        'Searches the Captureze account for monitored pages and their captures. Returns ids to pass to `fetch`. ' +
        'Query by domain, page name or URL fragment; an empty query lists everything.',
      inputSchema: {
        query: z.string().describe('Domain, site name or URL fragment.'),
      },
      annotations: { title: 'Search Captureze', readOnlyHint: true, openWorldHint: true },
    },
    guard(async ({ query }) => {
      const sites = (await ctx.client.listSchedules()).filter((site) => matches(site, query));
      const results: SearchResult[] = sites.map((site) => ({
        id: `${SITE_PREFIX}${site.id}`,
        title: site.name,
        text: siteSummary(site),
        url: siteConsoleUrl(ctx.client.baseUrl, site.id),
      }));

      // The captures themselves are what a research query is usually after.
      // One account-wide query finds them by page URL or certificate ID across
      // every site. It matches one substring, so when it yields no capture to
      // show — a several-word query, only failed runs or captures of deleted
      // sites, or an install without the endpoint — the matched sites are read
      // one by one instead.
      const found = (await searchCaptures(ctx, query)) ?? [];
      // A failed run has nothing to fetch, and a capture whose site is gone
      // cannot be named by the site:capture id `fetch` takes.
      const shown = found.filter((record) => record.site?.id && record.status !== 'failed');
      if (shown.length > 0) {
        for (const record of shown) {
          const siteId = record.site!.id;
          const name = record.site?.name ?? record.page_url;
          const diff = record.comparison?.diff_percent;
          results.push({
            id: `${CAPTURE_PREFIX}${siteId}:${record.id}`,
            title: `${name} — capture ${record.captured_at}`,
            text:
              `Capture of ${record.page_url} taken ${record.captured_at}. ` +
              (diff === null || diff === undefined
                ? 'No diff against a previous capture.'
                : `${Number(diff).toFixed(2)}% changed vs the previous capture.`) +
              (record.certificate_id ? ` Certificate ${record.certificate_id}.` : ''),
            url: `${ctx.client.baseUrl}/app/captures/${encodeURIComponent(record.id)}`,
          });
        }
      } else if (sites.length > 0 && sites.length <= 3) {
        for (const site of sites) {
          const captures = await ctx.client.listScreenshots(site.id, 5);
          for (const capture of captures) {
            const { captured_at: capturedAt } = toPublicCapture(capture, ctx.client.baseUrl);
            results.push({
              id: `${CAPTURE_PREFIX}${site.id}:${capture.id}`,
              title: `${site.name} — capture ${capturedAt ?? capture.id}`,
              text:
                `Capture of ${site.url} taken ${capturedAt ?? 'at an unknown time'}. ` +
                (capture.diff_percent === null || capture.diff_percent === undefined
                  ? 'No diff against a previous capture.'
                  : `${Number(capture.diff_percent).toFixed(2)}% changed vs the previous capture.`),
              url:
                resolveCaptureUrl(capture, ctx.client.baseUrl) ?? siteConsoleUrl(ctx.client.baseUrl, site.id),
            });
          }
        }
      }

      return {
        content: [{ type: 'text' as const, text: JSON.stringify({ results }) }],
        structuredContent: { results },
      };
    }),
  );

  server.registerTool(
    'fetch',
    {
      title: 'Fetch a Captureze record',
      description:
        'Fetches the full record behind an id returned by `search`: a monitored page with its settings and recent ' +
        'captures, or one capture with its change percentage and image URL.',
      inputSchema: {
        id: z
          .string()
          .describe('Id from `search`, e.g. "site:<uuid>" or "capture:<site-uuid>:<capture-uuid>".'),
      },
      annotations: { title: 'Fetch a Captureze record', readOnlyHint: true, openWorldHint: true },
    },
    guard(async ({ id }) => {
      if (id.startsWith(CAPTURE_PREFIX)) {
        const [siteId, captureId] = id.slice(CAPTURE_PREFIX.length).split(':');
        if (!siteId || !captureId) throw new Error(`Malformed capture id "${id}".`);
        const capture = await findCapture(ctx.client, siteId, captureId);
        if (!capture) throw new Error(`Capture ${captureId} not found on site ${siteId}.`);
        const described = toPublicCapture(capture, ctx.client.baseUrl);
        const document = {
          id,
          title: `Capture ${captureId}`,
          text: JSON.stringify(described, null, 2),
          url: (described.image_url as string | null) ?? siteConsoleUrl(ctx.client.baseUrl, siteId),
          metadata: { site_id: siteId, capture_id: captureId },
        };
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(document) }],
          structuredContent: document,
        };
      }

      const siteId = id.startsWith(SITE_PREFIX) ? id.slice(SITE_PREFIX.length) : id;
      // The same site object as captureze_get_site.
      const site = await loadPublicSite(ctx.client, siteId);
      const captures = await ctx.client.listScreenshots(siteId, 10);
      const document = {
        id: `${SITE_PREFIX}${siteId}`,
        title: site.name,
        text: JSON.stringify(
          { site, recent_captures: captures.map((shot) => toPublicCapture(shot, ctx.client.baseUrl)) },
          null,
          2,
        ),
        url: siteConsoleUrl(ctx.client.baseUrl, siteId),
        metadata: { site_id: siteId, url: site.url },
      };
      return {
        content: [{ type: 'text' as const, text: JSON.stringify(document) }],
        structuredContent: document,
      };
    }),
  );
}
