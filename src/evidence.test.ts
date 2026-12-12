import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createCapturezeServer } from './server.ts';
import { loadConfig } from './lib/config.ts';
import type { FetchLike } from './lib/client.ts';

const SITE = '33333333-3333-4333-8333-333333333333';
const CAPTURE = '44444444-4444-4444-8444-444444444444';
const PDF = Buffer.from('%PDF-1.7 certificate');
const ZIP = Buffer.from('PK\u0003\u0004 bundle');

type Call = { url: string; init?: RequestInit };

async function connect(fetchImpl: FetchLike, env: Record<string, string> = {}) {
  const config = loadConfig({ CAPTUREZE_BASE_URL: 'https://captureze.com', ...env } as NodeJS.ProcessEnv);
  const server = createCapturezeServer({ config, accessToken: 'cap_test', fetchImpl });
  const client = new Client({ name: 'test', version: '0' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(b), client.connect(a)]);
  return client;
}

function api(routes: Record<string, () => Response>) {
  const calls: Call[] = [];
  const fetchImpl: FetchLike = async (url, init) => {
    calls.push({ url, init });
    for (const [pattern, respond] of Object.entries(routes)) {
      if (url.includes(pattern)) return respond();
    }
    return new Response(JSON.stringify({ error: `unhandled ${url}` }), { status: 500 });
  };
  return { calls, fetchImpl };
}

const file = (body: Buffer, type: string, name: string) => () =>
  new Response(body, {
    headers: { 'content-type': type, 'content-disposition': `attachment; filename="${name}"` },
  });
const json =
  (body: unknown, status = 200) =>
  () =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

type Result = {
  isError?: boolean;
  content: { type: string; text?: string; resource?: { mimeType: string; blob: string; uri: string } }[];
  structuredContent?: Record<string, unknown>;
};

describe('captureze_get_certificate_pdf', () => {
  it('returns the PDF as an embedded resource, by Certificate ID', async () => {
    const { calls, fetchImpl } = api({
      '/certificates/by-id/CZ-1/download': file(PDF, 'application/pdf', 'certificate-CZ-1.pdf'),
    });
    const client = await connect(fetchImpl);
    const result = (await client.callTool({
      name: 'captureze_get_certificate_pdf',
      arguments: { certificate_id: 'CZ-1' },
    })) as Result;

    assert.notEqual(result.isError, true);
    const resource = result.content.find((part) => part.type === 'resource')!.resource!;
    assert.equal(resource.mimeType, 'application/pdf');
    assert.equal(Buffer.from(resource.blob, 'base64').toString(), PDF.toString());
    assert.match(resource.uri, /certificate-CZ-1\.pdf$/);
    assert.equal((calls[0]!.init!.headers as Record<string, string>).Authorization, 'Bearer cap_test');
  });

  it('goes through the capture when only its id is given', async () => {
    const { calls, fetchImpl } = api({
      [`/certificates/${CAPTURE}/download`]: file(PDF, 'application/pdf', 'certificate-CZ-2.pdf'),
    });
    const client = await connect(fetchImpl);
    await client.callTool({ name: 'captureze_get_certificate_pdf', arguments: { capture_id: CAPTURE } });
    assert.equal(calls[0]!.url, `https://captureze.com/api/certificates/${CAPTURE}/download`);
  });

  it('says to come back while the PDF is generating', async () => {
    const { fetchImpl } = api({ '/download': json({ code: 'PDF_PENDING' }, 202) });
    const client = await connect(fetchImpl);
    const result = (await client.callTool({
      name: 'captureze_get_certificate_pdf',
      arguments: { certificate_id: 'CZ-1' },
    })) as Result;
    assert.equal(result.structuredContent?.pending, true);
    assert.match(result.content[0]!.text!, /still being generated/);
  });

  it('reports the plan gate instead of retrying', async () => {
    const { fetchImpl } = api({
      '/download': json(
        { error: 'Certificate PDF download requires the Pro plan or higher', code: 'FEATURE_REQUIRED' },
        402,
      ),
    });
    const client = await connect(fetchImpl);
    const result = (await client.callTool({
      name: 'captureze_get_certificate_pdf',
      arguments: { certificate_id: 'CZ-1' },
    })) as Result;
    assert.equal(result.isError, true);
    assert.match(result.content[0]!.text!, /Pro plan/);
    assert.match(result.content[0]!.text!, /do not retry/);
  });

  it('asks for an id when given none', async () => {
    const client = await connect(api({}).fetchImpl);
    const result = (await client.callTool({
      name: 'captureze_get_certificate_pdf',
      arguments: {},
    })) as Result;
    assert.match(result.content[0]!.text!, /certificate_id or a capture_id/);
  });
});

describe('captureze_get_evidence_bundle', () => {
  it('returns the session ZIP as an embedded resource', async () => {
    const { calls, fetchImpl } = api({
      [`/schedules/${SITE}/sessions/g1/bundle`]: file(ZIP, 'application/zip', 'evidence-g1.zip'),
    });
    const client = await connect(fetchImpl);
    const result = (await client.callTool({
      name: 'captureze_get_evidence_bundle',
      arguments: { site_id: SITE, session_group: 'g1' },
    })) as Result;
    const resource = result.content.find((part) => part.type === 'resource')!.resource!;
    assert.equal(resource.mimeType, 'application/zip');
    assert.equal(Buffer.from(resource.blob, 'base64').toString(), ZIP.toString());
    assert.equal(calls[0]!.url, `https://captureze.com/api/schedules/${SITE}/sessions/g1/bundle`);
  });

  it('above the inline limit, says how large it is and where to get it', async () => {
    const { fetchImpl } = api({ '/bundle': file(ZIP, 'application/zip', 'evidence-g1.zip') });
    const client = await connect(fetchImpl, { CAPTUREZE_MAX_INLINE_IMAGE_BYTES: '4' });
    const result = (await client.callTool({
      name: 'captureze_get_evidence_bundle',
      arguments: { site_id: SITE, session_group: 'g1' },
    })) as Result;
    assert.equal(result.structuredContent?.inlined, false);
    assert.ok(!result.content.some((part) => part.type === 'resource'));
    assert.match(result.content[0]!.text!, new RegExp(`/app/sites/${SITE}`));
  });

  it('refuses something that is not a ZIP', async () => {
    const { fetchImpl } = api({ '/bundle': json({ ok: true }) });
    const client = await connect(fetchImpl);
    const result = (await client.callTool({
      name: 'captureze_get_evidence_bundle',
      arguments: { site_id: SITE, session_group: 'g1' },
    })) as Result;
    assert.equal(result.isError, true);
  });
});

const FORECAST = {
  generated_at: '2026-12-12T10:00:00Z',
  account_active: true,
  period: { kind: 'monthly', start: '2026-12-01T00:00:00Z', end: '2027-01-01T00:00:00Z' },
  screenshots: {
    limit: 1500,
    used: 1200,
    existing_schedules: 200,
    this_site: 360,
    projected: 1760,
    over: 260,
    limit_reached_at: '2026-12-24T08:00:00Z',
  },
  sites: { limit: 10, used: 10, this_site: 1 },
  this_site: {
    stages_per_run: 3,
    runs_per_month: 120,
    screenshots_per_month: 360,
    capture_now: true,
    next_runs: ['2026-12-12T12:00:00Z'],
  },
};

describe('captureze_forecast_usage', () => {
  it('sends the proposal and warns when it would run past the limit', async () => {
    const { calls, fetchImpl } = api({ '/schedules/forecast': json(FORECAST) });
    const client = await connect(fetchImpl);
    const result = (await client.callTool({
      name: 'captureze_forecast_usage',
      arguments: {
        cron_expression: '0 */6 * * *',
        timezone: 'Europe/Madrid',
        capture_recipe: 'consent_flow',
        reject_selector: '#reject',
      },
    })) as Result;

    assert.equal(calls[0]!.init!.method, 'POST');
    assert.deepEqual(JSON.parse(String(calls[0]!.init!.body)), {
      cron_expression: '0 */6 * * *',
      timezone: 'Europe/Madrid',
      capture_recipe: 'consent_flow',
      recipe_config: { reject_selector: '#reject' },
    });
    const text = result.content[0]!.text!;
    assert.match(text, /120 run\(s\) a month × 3 screenshot\(s\) = 360/);
    assert.match(text, /Over the limit by 260, reached around 2026-12-24T08:00:00Z/);
    assert.match(text, /exceed the site limit \(10 of 10\)/);
  });

  it('replaces the site being edited instead of adding a site', async () => {
    const { calls, fetchImpl } = api({
      '/schedules/forecast': json({ ...FORECAST, screenshots: { ...FORECAST.screenshots, over: 0 } }),
    });
    const client = await connect(fetchImpl);
    const result = (await client.callTool({
      name: 'captureze_forecast_usage',
      arguments: { cron_expression: '0 9 * * *', site_id: SITE },
    })) as Result;
    assert.equal(JSON.parse(String(calls[0]!.init!.body)).schedule_id, SITE);
    assert.match(result.content[0]!.text!, /Within the limit/);
    assert.doesNotMatch(result.content[0]!.text!, /site limit/);
  });
});
