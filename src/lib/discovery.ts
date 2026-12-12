import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { Prompt, Resource, Tool } from '@modelcontextprotocol/sdk/types.js';
import type { ServerConfig } from './config.ts';

/**
 * JSON-RPC methods that describe the server and touch no account. They are
 * what a directory or a client deciding whether to install the server asks
 * before it has any credential. `tools/call`, `resources/read` and
 * `prompts/get` are deliberately absent: those act as a user.
 */
export const DISCOVERY_METHODS: ReadonlySet<string> = new Set([
  'initialize',
  'notifications/initialized',
  'notifications/cancelled',
  'ping',
  'tools/list',
  'prompts/list',
  'resources/list',
  'resources/templates/list',
]);

/** True when every message in a JSON-RPC body (single or batch) is discovery. */
export function isDiscoveryOnly(body: unknown): boolean {
  const messages = Array.isArray(body) ? body : [body];
  if (messages.length === 0) return false;
  return messages.every(
    (message) =>
      message !== null &&
      typeof message === 'object' &&
      typeof (message as { method?: unknown }).method === 'string' &&
      DISCOVERY_METHODS.has((message as { method: string }).method),
  );
}

export interface ServerSurface {
  serverInfo: { name: string; version: string };
  instructions?: string;
  tools: Tool[];
  prompts: Prompt[];
  resources: Resource[];
}

/**
 * What the server offers, read through the protocol itself — the same answers
 * an authenticated `tools/list` gets, so the published surface cannot drift
 * from the real one. Listing calls no API, so no credential is needed.
 */
export async function readServerSurface(
  createServer: (accessToken: string) => {
    connect: (transport: InMemoryTransport) => Promise<void>;
    close: () => Promise<void>;
  },
): Promise<ServerSurface> {
  const server = createServer('');
  const client = new Client({ name: 'captureze-surface', version: '0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try {
    const [tools, prompts, resources] = await Promise.all([
      client.listTools(),
      client.listPrompts(),
      client.listResources(),
    ]);
    const info = client.getServerVersion();
    return {
      serverInfo: { name: info?.name ?? 'captureze', version: info?.version ?? '0' },
      instructions: client.getInstructions(),
      tools: tools.tools,
      prompts: prompts.prompts,
      resources: resources.resources,
    };
  } finally {
    await client.close();
    await server.close();
  }
}

/**
 * An MCP server card (the `.well-known` discovery document proposed in
 * SEP-1649): who this is, where to connect, how it authenticates, and the
 * whole tool list — so a directory can index the tools of an endpoint that
 * answers every unauthenticated `initialize` with `401`.
 */
export function serverCard(options: {
  surface: ServerSurface;
  endpoint: string;
  config: ServerConfig;
  oauth?: { authorizationServerUrl: string; resourceMetadataUrl: string };
}) {
  const { surface, endpoint, oauth } = options;
  return {
    $schema: 'https://static.modelcontextprotocol.io/schemas/mcp-server-card/v1.json',
    version: '1.0',
    protocolVersion: '2025-06-18',
    serverInfo: {
      name: surface.serverInfo.name,
      title: 'Captureze',
      version: surface.serverInfo.version,
    },
    description:
      'Scheduled website screenshots, visual diffs between captures, cookie-consent detection and ' +
      'tamper-evident capture certificates.',
    websiteUrl: 'https://captureze.com',
    repository: { url: 'https://github.com/Captureze/mcp', source: 'github' },
    packages: [{ registryType: 'npm', identifier: '@captureze/mcp', transport: { type: 'stdio' } }],
    transport: { type: 'streamable-http', endpoint },
    capabilities: { tools: {}, prompts: {}, resources: {} },
    authentication: {
      required: true,
      schemes: oauth ? ['oauth2', 'bearer'] : ['bearer'],
      ...(oauth
        ? {
            authorizationServers: [oauth.authorizationServerUrl],
            resourceMetadata: oauth.resourceMetadataUrl,
          }
        : {}),
      apiKey: { header: 'Authorization', format: 'Bearer cap_...' },
    },
    instructions: surface.instructions,
    tools: surface.tools,
    prompts: surface.prompts,
    resources: surface.resources,
  };
}
