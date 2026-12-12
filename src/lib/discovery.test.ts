import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isDiscoveryOnly, readServerSurface } from './discovery.ts';
import { createCapturezeServer } from '../server.ts';
import { loadConfig } from './config.ts';

describe('isDiscoveryOnly', () => {
  it('accepts listing methods and refuses anything that acts as a user', () => {
    assert.equal(isDiscoveryOnly({ jsonrpc: '2.0', id: 1, method: 'tools/list' }), true);
    assert.equal(isDiscoveryOnly([{ method: 'initialize' }, { method: 'notifications/initialized' }]), true);
    assert.equal(isDiscoveryOnly({ method: 'tools/call' }), false);
    assert.equal(isDiscoveryOnly({ method: 'resources/read' }), false);
    assert.equal(isDiscoveryOnly([{ method: 'tools/list' }, { method: 'prompts/get' }]), false);
    assert.equal(isDiscoveryOnly([]), false);
    assert.equal(isDiscoveryOnly(undefined), false);
    assert.equal(isDiscoveryOnly({ id: 1, result: {} }), false);
  });
});

describe('a server without a key', () => {
  const config = loadConfig({} as NodeJS.ProcessEnv);

  it('lists its tools', async () => {
    const surface = await readServerSurface((token) => createCapturezeServer({ config, accessToken: token }));
    assert.ok(surface.tools.length > 10);
    assert.ok(surface.instructions);
  });

  it('answers a tool call with how to get a key, and sends nothing upstream', async () => {
    let fetched = 0;
    const server = createCapturezeServer({
      config,
      accessToken: '',
      fetchImpl: async () => {
        fetched += 1;
        return new Response('{}');
      },
    });
    const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
    const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 't', version: '0' });
    await server.connect(b);
    await client.connect(a);
    const result = (await client.callTool({ name: 'captureze_account_status', arguments: {} })) as {
      isError?: boolean;
      content: { text?: string }[];
    };
    assert.equal(result.isError, true);
    assert.match(result.content.map((c) => c.text).join('\n'), /CAPTUREZE_API_KEY/);
    assert.equal(fetched, 0);
    await client.close();
  });
});
