/**
 * Server-Sent Events (SSE) hub managing connected clients and broadcasts.
 */
export class SseHub {
  constructor() {
    this.clients = new Set();
    this.nextId = 1;
  }

  addClient(req, res, initialPayload = {}) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    if (typeof res.flushHeaders === 'function') {
      res.flushHeaders();
    }

    const client = { id: this.nextId++, res };
    this.clients.add(client);

    this.sendToClient(client, 'connected', {
      type: 'connected',
      timestamp: new Date().toISOString(),
      ...initialPayload,
    });

    const cleanup = () => {
      this.clients.delete(client);
    };
    req.on('close', cleanup);
    res.on('close', cleanup);
    res.on('error', cleanup);

    return client;
  }

  sendToClient(client, eventName, data) {
    if (!client || client.res.destroyed || client.res.writableEnded) {
      this.clients.delete(client);
      return;
    }
    try {
      const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
      client.res.write(payload);
    } catch {
      this.clients.delete(client);
    }
  }

  broadcast(eventName, data) {
    for (const client of Array.from(this.clients)) {
      this.sendToClient(client, eventName, data);
    }
  }

  getClientCount() {
    return this.clients.size;
  }

  closeAll() {
    for (const client of Array.from(this.clients)) {
      try {
        if (!client.res.destroyed && !client.res.writableEnded) {
          client.res.end();
        }
      } catch {
        // ignore close errors
      }
      this.clients.delete(client);
    }
  }
}
