import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTelemetryServer } from '../src/server.mjs';
import { TelemetryService } from '../src/service.mjs';

const FIXTURES_ROOT = 'F:\\schemata-align-benchmark\\benchmark\\fixtures\\brain';

function createSseReader(bodyStream) {
  const reader = bodyStream.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  async function nextEvent() {
    while (true) {
      const sepIndex = buffer.indexOf('\n\n');
      if (sepIndex !== -1) {
        const block = buffer.slice(0, sepIndex);
        buffer = buffer.slice(sepIndex + 2);
        let event = 'message';
        let dataLine = '';
        for (const line of block.split('\n')) {
          if (line.startsWith('event:')) event = line.slice('event:'.length).trim();
          if (line.startsWith('data:')) dataLine += line.slice('data:'.length).trim();
        }
        if (dataLine) {
          return { event, data: JSON.parse(dataLine) };
        }
        continue;
      }

      const { value, done } = await reader.read();
      if (done) return null;
      buffer += decoder.decode(value, { stream: true });
    }
  }

  return {
    nextEvent,
    async cancel() {
      await reader.cancel().catch(() => {});
    },
  };
}

test('GET /api/events sends connected greeting and broadcasts reindex events', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ag-telemetry-sse-'));
  const service = new TelemetryService({
    rootDir: FIXTURES_ROOT,
    storePath: path.join(tmpDir, 'store.json'),
    heartbeatMs: 0,
  });
  await service.init();
  const server = createTelemetryServer(service);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const abortController = new AbortController();
  let sseReader = null;

  try {
    const res = await fetch(`${baseUrl}/api/events`, {
      signal: abortController.signal,
    });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') || '', /text\/event-stream/i);

    sseReader = createSseReader(res.body);
    const connectedEvent = await sseReader.nextEvent();
    assert.equal(connectedEvent.event, 'connected');
    assert.equal(connectedEvent.data.ok, true);
    assert.equal(connectedEvent.data.sessions, 8);

    const reindexRes = await fetch(`${baseUrl}/api/reindex`, { method: 'POST' });
    assert.equal(reindexRes.status, 200);

    const reindexEvent = await sseReader.nextEvent();
    assert.equal(reindexEvent.event, 'reindex');
    assert.equal(reindexEvent.data.ok, true);
    assert.equal(reindexEvent.data.indexed, 8);
  } finally {
    abortController.abort();
    if (sseReader) {
      await sseReader.cancel();
    }
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
