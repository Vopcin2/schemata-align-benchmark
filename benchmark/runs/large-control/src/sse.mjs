export class SseHub {
  constructor({ heartbeatMs = 25_000 } = {}) {
    this.clients = new Set();
    this.heartbeatMs = heartbeatMs;
    this.heartbeatTimer = null;
  }

  ensureHeartbeat() {
    if (this.heartbeatTimer || this.heartbeatMs <= 0) return;
    this.heartbeatTimer = setInterval(() => {
      for (const res of Array.from(this.clients)) {
        if (res.writableEnded || res.destroyed) {
          this.clients.delete(res);
          continue;
        }
        try {
          res.write(': keepalive\n\n');
        } catch {
          this.clients.delete(res);
        }
      }
      if (this.clients.size === 0 && this.heartbeatTimer) {
        clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = null;
      }
    }, this.heartbeatMs);
    this.heartbeatTimer.unref();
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

    this.clients.add(res);
    this.ensureHeartbeat();

    const cleanup = () => {
      this.clients.delete(res);
      if (this.clients.size === 0 && this.heartbeatTimer) {
        clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = null;
      }
    };

    req.on('close', cleanup);
    res.on('close', cleanup);
    res.on('error', cleanup);

    this.sendTo(res, 'connected', {
      ok: true,
      timestamp: new Date().toISOString(),
      ...initialPayload,
    });
  }

  sendTo(res, eventName, payload) {
    if (res.writableEnded || res.destroyed) {
      this.clients.delete(res);
      return;
    }
    try {
      res.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
    } catch {
      this.clients.delete(res);
    }
  }

  broadcast(eventName, payload) {
    const body = {
      timestamp: new Date().toISOString(),
      ...payload,
    };
    for (const res of Array.from(this.clients)) {
      this.sendTo(res, eventName, body);
    }
  }

  get clientCount() {
    return this.clients.size;
  }

  closeAll() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    for (const res of Array.from(this.clients)) {
      try {
        if (!res.writableEnded) {
          res.end();
        }
      } catch {
        // Ignore teardown errors on already closed streams.
      }
    }
    this.clients.clear();
  }
}
