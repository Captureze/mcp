import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import {
  SUPPORTED_PROTOCOL_VERSIONS,
  type Prompt,
  type Resource,
  type Tool,
} from '@modelcontextprotocol/sdk/types.js';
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
  try {
    await server.connect(serverTransport);
    await client.connect(clientTransport);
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
    // Whatever got as far as connecting is closed, a failed connect included.
    await client.close().catch(() => undefined);
    await server.close().catch(() => undefined);
  }
}

export const SERVER_CARD_SCHEMA = 'https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json';
export const SERVER_CARD_MEDIA_TYPE = 'application/mcp-server-card+json';
export const AI_CATALOG_MEDIA_TYPE = 'application/ai-catalog+json';

/** Reverse-DNS server name, as the Server Card and the MCP registry spell it. */
export const SERVER_CARD_NAME = 'com.captureze/mcp';

/** `_meta` keys carry this prefix, as the Server Card's `_meta` naming rules require. */
const META_PREFIX = 'com.captureze/';

/**
 * An MCP Server Card (SEP-2127, the `io.modelcontextprotocol/server-card`
 * extension): who this server is and how to connect to it, checked against
 * the published v1 JSON Schema in the tests.
 *
 * The standard card deliberately carries no tools — they are for runtime
 * listing. A directory that has no credential cannot list them, though, so
 * the same tool, prompt and resource lists an authenticated `tools/list`
 * returns ride along under `_meta`, where the card allows vendor data.
 */
export function serverCard(options: {
  surface: ServerSurface;
  endpoint: string;
  config: ServerConfig;
  oauth?: { authorizationServerUrl: string; resourceMetadataUrl: string };
}) {
  const { surface, endpoint, config, oauth } = options;
  // With a key in the environment the endpoint answers without one; with
  // OAuth a client may sign in instead of sending a header.
  const keyRequired = !config.apiKey && !oauth;
  return {
    $schema: SERVER_CARD_SCHEMA,
    name: SERVER_CARD_NAME,
    version: surface.serverInfo.version,
    title: 'Captureze',
    description:
      'Scheduled website screenshots, visual diffs, consent-banner checks and capture certificates.',
    websiteUrl: 'https://captureze.com',
    repository: { url: 'https://github.com/Captureze/mcp', source: 'github' },
    remotes: [
      {
        type: 'streamable-http' as const,
        url: endpoint,
        supportedProtocolVersions: [...SUPPORTED_PROTOCOL_VERSIONS],
        headers: [
          {
            name: 'Authorization',
            description: oauth
              ? 'A Captureze API key. Optional: clients that support OAuth sign in with a Captureze account instead.'
              : 'A Captureze API key (Captureze console -> Settings -> API keys).',
            isRequired: keyRequired,
            isSecret: true,
            value: 'Bearer {api_key}',
            variables: {
              api_key: {
                description: 'Captureze API key, starting with cap_.',
                isRequired: true,
                isSecret: true,
              },
            },
          },
        ],
      },
    ],
    _meta: {
      [`${META_PREFIX}authentication`]: {
        required: !config.apiKey,
        oauth: oauth
          ? {
              authorizationServers: [oauth.authorizationServerUrl],
              resourceMetadata: oauth.resourceMetadataUrl,
            }
          : null,
        apiKeyHeaders: ['Authorization: Bearer cap_...', 'X-API-Key: cap_...'],
      },
      [`${META_PREFIX}packages`]: [{ registryType: 'npm', identifier: '@captureze/mcp', transport: 'stdio' }],
      [`${META_PREFIX}instructions`]: surface.instructions ?? null,
      [`${META_PREFIX}tools`]: surface.tools,
      [`${META_PREFIX}prompts`]: surface.prompts,
      [`${META_PREFIX}resources`]: surface.resources,
    },
  };
}

/**
 * AI Catalog (the domain-level index the Server Card discovery flow starts
 * from at `/.well-known/ai-catalog.json`) with this server's one entry.
 */
export function aiCatalog(cardUrl: string) {
  return {
    specVersion: '1.0',
    entries: [
      {
        identifier: 'urn:air:captureze.com:mcp:captureze',
        type: SERVER_CARD_MEDIA_TYPE,
        url: cardUrl,
      },
    ],
  };
}
