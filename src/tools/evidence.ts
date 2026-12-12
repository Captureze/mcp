import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ToolContext } from './context.ts';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { formatBytes, guard, jsonBlock, toolResult } from '../lib/format.ts';
import { FileTooLargeError } from '../lib/errors.ts';
import type { DownloadedFile } from '../lib/client.ts';

export function registerEvidenceTools(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'captureze_get_capture_certificate',
    {
      title: 'Get the capture certificate',
      description:
        'Returns the Certificate of Capture for a capture: SHA-256 of the image, capture timestamp, HTTP status, ' +
        'viewport, the country/city the capture was made from, a public verification URL, and — when present — an ' +
        'RFC 3161 timestamp from an outside authority that anyone can check with openssl without trusting Captureze. ' +
        'This is what makes a capture usable as evidence (GDPR/consent audits, IP or ad disputes). ' +
        'Requires the Starter plan or higher.',
      inputSchema: {
        capture_id: z.string().uuid().describe('Capture id from captureze_list_captures.'),
      },
      annotations: { title: 'Get the capture certificate', readOnlyHint: true, openWorldHint: true },
    },
    guard(async ({ capture_id }) => {
      const certificate = await ctx.client.getCertificate(capture_id);
      // Stated either way: whether anyone besides Captureze vouches for the
      // time is the first thing someone relying on this will ask.
      const stamp = certificate.timestamp;
      const timestampLine = stamp
        ? `Independently timestamped (${stamp.standard}) by ${stamp.authority} at ${stamp.time}; token: ${stamp.token_url}.`
        : certificate.timestamp_status === 'pending'
          ? 'Independent timestamp pending: it is still being obtained — ask again in a minute.'
          : 'No independent timestamp: the capture time is recorded by Captureze only.';
      return toolResult(
        `Certificate ${certificate.certificate_id} for ${certificate.page_url}, captured ${certificate.captured_at}. ` +
          `${timestampLine} Verify at ${certificate.verify_url}. ` +
          'The signed PDF comes from captureze_get_certificate_pdf (Pro plan).' +
          `\n\n${jsonBlock(certificate)}`,
        { certificate },
      );
    }),
  );

  server.registerTool(
    'captureze_get_certificate_pdf',
    {
      title: 'Get the certificate PDF',
      description:
        'Returns the Certificate of Capture as the signed PDF a person files or sends — the same document the ' +
        'Captureze console downloads. Give the Certificate ID (works even after the capture or its site was ' +
        'deleted) or the capture id. Requires the Pro plan or higher. Right after a capture the PDF may still be ' +
        'generating: then ask again in a minute.',
      inputSchema: {
        certificate_id: z
          .string()
          .min(1)
          .max(100)
          .optional()
          .describe(
            'Certificate ID, as captureze_get_capture_certificate or captureze_find_captures report it.',
          ),
        capture_id: z
          .string()
          .uuid()
          .optional()
          .describe('Capture id, when the Certificate ID is not at hand.'),
      },
      annotations: { title: 'Get the certificate PDF', readOnlyHint: true, openWorldHint: true },
    },
    guard(async ({ certificate_id, capture_id }) => {
      if (!certificate_id && !capture_id) {
        return toolResult('Give a certificate_id or a capture_id.', { found: false });
      }
      const label = certificate_id
        ? `Certificate ${certificate_id}`
        : `The certificate of capture ${capture_id}`;
      const target = certificate_id ?? capture_id!;
      return deliverFile({
        label: `${label} as PDF`,
        defaultName: `certificate-${target}.pdf`,
        pending: `${label}: the PDF is still being generated. Ask again in a minute.`,
        // The capture page takes a Certificate ID or a capture id alike.
        consoleUrl: `${ctx.client.baseUrl}/app/captures/${encodeURIComponent(target)}`,
        maxInlineBytes: ctx.config.maxInlineImageBytes,
        fetch: () => ctx.client.certificatePdf({ certificateId: certificate_id, captureId: capture_id }),
      });
    }),
  );

  server.registerTool(
    'captureze_get_evidence_bundle',
    {
      title: 'Get the consent evidence bundle',
      description:
        'Returns the evidence bundle of one consent_flow capture as a ZIP: the image of every stage ' +
        '(pre_consent, post_accept, post_reject) with its certificate, the network requests the page made before ' +
        'any consent was given, a multi-state PDF, a README and the methodology. This is the package for a GDPR / ' +
        'ePrivacy complaint or audit. Take session_group from captureze_list_captures — the three stages of one ' +
        'run share it.',
      inputSchema: {
        site_id: z.string().uuid().describe('The consent_flow site, from captureze_list_sites.'),
        session_group: z
          .string()
          .min(1)
          .max(100)
          .describe('session_group of the capture, from captureze_list_captures.'),
      },
      annotations: { title: 'Get the consent evidence bundle', readOnlyHint: true, openWorldHint: true },
    },
    guard(async ({ site_id, session_group }) => {
      return deliverFile({
        label: `Evidence bundle for session ${session_group} of site ${site_id}`,
        defaultName: `evidence-${session_group}.zip`,
        pending: 'The evidence bundle is not ready yet. Ask again in a minute.',
        consoleUrl: `${ctx.client.baseUrl}/app/sites/${encodeURIComponent(site_id)}`,
        maxInlineBytes: ctx.config.maxInlineImageBytes,
        fetch: () => ctx.client.evidenceBundle(site_id, session_group),
      });
    }),
  );
}

/**
 * A file the API serves, as an embedded resource a client can save or hand
 * on. Not every client keeps a binary attachment, so the answer always names
 * the console page a person can download it from too; above the inline limit,
 * or too large to fetch at all, that page is the answer.
 */
async function deliverFile(options: {
  label: string;
  defaultName: string;
  pending: string;
  consoleUrl: string;
  maxInlineBytes: number;
  fetch: () => Promise<DownloadedFile | null>;
}): Promise<CallToolResult> {
  const { label, consoleUrl } = options;
  let file: DownloadedFile | null;
  try {
    file = await options.fetch();
  } catch (error) {
    if (!(error instanceof FileTooLargeError)) throw error;
    return toolResult(`${label} is too large to fetch here. Download it from ${consoleUrl}`, {
      inlined: false,
      console_url: consoleUrl,
    });
  }
  if (!file) return toolResult(options.pending, { pending: true, console_url: consoleUrl });

  const filename = file.filename ?? options.defaultName;
  const meta = { filename, mime_type: file.mimeType, bytes: file.bytes, console_url: consoleUrl };
  if (file.bytes > options.maxInlineBytes) {
    return toolResult(
      `${label} is ${formatBytes(file.bytes)}, too large to return inline. Download it from ${consoleUrl}`,
      { ...meta, inlined: false },
    );
  }
  return toolResult(
    `${label}: ${filename} (${formatBytes(file.bytes)}), attached. ` +
      `If this client cannot save the attachment, download it from ${consoleUrl}`,
    { ...meta, inlined: true },
    [
      {
        type: 'resource',
        resource: {
          uri: `captureze://files/${encodeURIComponent(filename)}`,
          mimeType: file.mimeType,
          blob: file.data,
        },
      },
    ],
  );
}
