/**
 * Lightweight Server-Sent Events (SSE) hub with clean teardown.
 */
export class SseHub {
  constructor({ heartbeatMs = 25_000 } = {}) {
    this.clients = new Set();
    this.heartbeatMs = heartbeatMs;
    this.heartbeatTimer = null;
  }

  startHeartbeat() {
    if (this.heartbeatTimer || this.heartbeatMs <= 0) return;
    this.heartbeatTimer = setInterval(() => {
      for (const res of this.clients) {
        if (res.writableEnded || res.destroyed) {
          this.clients.delete(res);
          continue;
        }
        try {
          res.write(': heartbeat\n\n');
        } catch {
          this.clients.delete(res);
        }
      }
    }, this.heartbeatMs);
    if (typeof this.heartbeatTimer.unref === 'function') {
      this.heartbeatTimer.unref();
    }
  }

  stopHeartbeat() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  formatEvent(eventName, payload) {
    const data = typeof payload === 'string' ? payload : JSON.stringify(payload);
    return `event: ${eventName}\ndata: ${data}\n\n`;
  }

  addClient(req, res, initialPayload = {}) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no'
    });
    if (typeof res.flushHeaders === 'function') {
      res.flushHeaders();
    }

    this.clients.add(res);
    this.startHeartbeat();

    res.write(
      this.formatEvent('connected', {
        ok: true,
        connectedAt: new Date().toISOString(),
        ...initialPayload
      })
    );

    const cleanup = () => {
      this.clients.delete(res);
      if (this.clients.size === 0) {
        this.stopHeartbeat();
      }
    };

    req.on('close', cleanup);
    res.on('close', cleanup);
    res.on('error', cleanup);
  }

  broadcast(eventName, payload) {
    const frame = this.formatEvent(eventName, payload);
    let sent = 0;
    for (const res of Array.from(this.clients)) {
      if (res.writableEnded || res.destroyed) {
        this.clients.delete(res);
        continue;
      }
      try {
        res.write(frame);
        sent += 1;
      } catch {
        this.clients.delete(res);
      }
    }
    return sent;
  }

  closeAll() {
    this.stopHeartbeat();
    for (const res of Array.from(this.clients)) {
      try {
        if (!res.writableEnded && !res.destroyed) {
          res.end();
        }
      } catch {
        // ignore close errors
      }
      this.clients.delete(res);
    }
  }

  get size() {
    return this.clients.size;
  }
}
