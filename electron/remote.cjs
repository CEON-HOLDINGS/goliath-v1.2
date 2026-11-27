const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const https = require("node:https");
const os = require("node:os");
const path = require("node:path");
const selfsigned = require("selfsigned");
const { WebSocketServer, WebSocket } = require("ws");

const DIST_DIR = path.join(__dirname, "..", "dist");
const MAX_BODY = 64 * 1024;

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".wasm": "application/wasm",
  ".task": "application/octet-stream",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".pem": "application/x-pem-file",
};

function parseCookies(header) {
  const result = {};
  for (const part of String(header || "").split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    if (key) result[key] = decodeURIComponent(part.slice(index + 1).trim());
  }
  return result;
}

function lanAddresses() {
  const addresses = [];
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries || []) {
      if (!entry.internal && entry.family === "IPv4" && entry.address) addresses.push(entry.address);
    }
  }
  return addresses;
}

function writeJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
    ...extraHeaders,
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error("Request too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

class RemoteServer {
  constructor({ users, invoke, onSocketClosed, logger, certPath, distDir = DIST_DIR }) {
    this.users = users;
    this.invoke = invoke;
    this.onSocketClosed = onSocketClosed || (() => {});
    this.logger = logger || (() => {});
    this.certPath = certPath;
    this.distDir = distDir;
    this.config = null;
    this.server = null;
    this.httpServer = null;
    this.wss = null;
    this.certificate = null;
    this.sessions = new Map();
    this.failedLogins = new Map();
    this.heartbeat = null;
    this.terminalSessions = new Map();
  }

  async #certificate(regenerate = false) {
    if (!regenerate && this.certificate) return this.certificate;
    if (!regenerate) {
      try {
        const stored = JSON.parse(fs.readFileSync(this.certPath, "utf8"));
        if (stored?.private && stored?.cert) {
          this.certificate = stored;
          return stored;
        }
      } catch {
        /* generate below */
      }
    }

    this.logger("Generating self-signed TLS certificate");
    const notBeforeDate = new Date(Date.now() - 60 * 60 * 1000);
    const notAfterDate = new Date(Date.now() + 3650 * 24 * 60 * 60 * 1000);
    const altNames = [
      { type: 2, value: "localhost" },
      { type: 2, value: "goliath.local" },
      { type: 7, ip: "127.0.0.1" },
      { type: 7, ip: "::1" },
      ...lanAddresses().map((ip) => ({ type: 7, ip })),
    ];
    const pems = await selfsigned.generate(
      [{ name: "commonName", value: "GOLIATH Remote Console" }],
      {
        keySize: 2048,
        algorithm: "sha256",
        notBeforeDate,
        notAfterDate,
        extensions: [
          { name: "basicConstraints", cA: false, critical: true },
          { name: "keyUsage", digitalSignature: true, keyEncipherment: true, critical: true },
          { name: "extKeyUsage", serverAuth: true },
          { name: "subjectAltName", altNames },
        ],
      }
    );
    this.certificate = { ...pems, createdAt: Date.now() };
    try {
      fs.mkdirSync(path.dirname(this.certPath), { recursive: true });
      fs.writeFileSync(this.certPath, JSON.stringify(this.certificate, null, 2), { mode: 0o600 });
    } catch (error) {
      this.logger("Failed to persist TLS certificate:", error.message);
    }
    return this.certificate;
  }

  #sessionFrom(req, allowQueryToken = false) {
    const cookies = parseCookies(req.headers.cookie);
    let token = cookies.goliath_session;
    if (!token) {
      const auth = String(req.headers.authorization || "");
      if (auth.toLowerCase().startsWith("bearer ")) token = auth.slice(7).trim();
    }
    if (!token && allowQueryToken && req.url) {
      try {
        token = new URL(req.url, "https://localhost").searchParams.get("token");
      } catch {
        /* ignore */
      }
    }
    if (!token) return null;
    const session = this.sessions.get(token);
    if (!session) return null;
    if (session.expiresAt <= Date.now()) {
      this.sessions.delete(token);
      return null;
    }
    const user = this.users.findByUsername(session.username);
    if (!user || user.role !== session.role) {
      this.sessions.delete(token);
      return null;
    }
    session.lastSeen = Date.now();
    return { token, ...session };
  }

  #requireAuth(req, res, allowQueryToken = false) {
    const session = this.#sessionFrom(req, allowQueryToken);
    if (!session) {
      writeJson(res, 401, { ok: false, code: "AUTH_REQUIRED", error: "Authentication required" });
      return null;
    }
    return session;
  }

  #setSessionCookie(res, token, maxAgeSeconds, secure = true) {
    const attributes = [
      `goliath_session=${encodeURIComponent(token)}`,
      `Max-Age=${maxAgeSeconds}`,
      "Path=/",
    ];
    if (secure) attributes.push("Secure");
    attributes.push("HttpOnly", "SameSite=Strict");
    res.setHeader("Set-Cookie", attributes.join("; "));
  }

  #throttled(ip) {
    const record = this.failedLogins.get(ip);
    if (!record) return false;
    if (record.until <= Date.now()) {
      this.failedLogins.delete(ip);
      return false;
    }
    return record.count >= 5;
  }

  #recordFailure(ip) {
    const record = this.failedLogins.get(ip) || { count: 0, until: Date.now() + 15 * 60 * 1000 };
    record.count += 1;
    this.failedLogins.set(ip, record);
  }

  async #handleApi(req, res, pathname) {
    const method = req.method || "GET";
    const ip = req.socket.remoteAddress || "unknown";

    if (pathname === "/api/health" && method === "GET") {
      return writeJson(res, 200, { ok: true, service: "goliath-remote" });
    }

    if (pathname === "/api/auth/login" && method === "POST") {
      if (this.#throttled(ip)) {
        return writeJson(res, 429, { ok: false, error: "Too many failed attempts. Try again in a few minutes." });
      }
      let body;
      try {
        body = await readBody(req);
      } catch {
        return writeJson(res, 400, { ok: false, error: "Invalid request body" });
      }
      const user = this.users.authenticate(body.username, body.password);
      if (!user) {
        this.#recordFailure(ip);
        return writeJson(res, 401, { ok: false, error: "Invalid username or password" });
      }
      this.failedLogins.delete(ip);
      const maxAge = Math.max(1, Number(this.config?.sessionHours) || 12) * 3600;
      const token = crypto.randomBytes(32).toString("hex");
      this.sessions.set(token, {
        username: user.username,
        role: user.role,
        createdAt: Date.now(),
        expiresAt: Date.now() + maxAge * 1000,
        lastSeen: Date.now(),
      });
      this.#setSessionCookie(res, token, maxAge, Boolean(req.socket?.encrypted));
      return writeJson(res, 200, {
        ok: true,
        token,
        user,
        mustChangePassword: user.mustChangePassword,
      });
    }

    if (pathname === "/api/auth/session" && method === "GET") {
      const session = this.#sessionFrom(req);
      if (!session) return writeJson(res, 200, { ok: false, authenticated: false });
      const user = this.users.findByUsername(session.username);
      return writeJson(res, 200, {
        ok: true,
        authenticated: true,
        token: session.token,
        user: this.users.sanitize(user),
      });
    }

    if (pathname === "/api/auth/change-password" && method === "POST") {
      const session = this.#requireAuth(req, res);
      if (!session) return undefined;
      let body;
      try {
        body = await readBody(req);
      } catch {
        return writeJson(res, 400, { ok: false, error: "Invalid request body" });
      }
      const result = this.users.changePassword(session.username, body.currentPassword, body.newPassword);
      if (!result.ok) return writeJson(res, 400, result);
      return writeJson(res, 200, result);
    }

    if (pathname === "/api/auth/logout" && method === "POST") {
      const cookies = parseCookies(req.headers.cookie);
      const auth = String(req.headers.authorization || "");
      const token =
        cookies.goliath_session ||
        (auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : null) ||
        (await readBody(req).catch(() => ({}))).token;
      if (token) this.sessions.delete(token);
      this.#setSessionCookie(res, "", 0, Boolean(req.socket?.encrypted));
      return writeJson(res, 200, { ok: true });
    }

    if (pathname === "/api/cert.pem" && method === "GET") {
      const session = this.#requireAuth(req, res, true);
      if (!session) return undefined;
      const cert = await this.#certificate();
      res.writeHead(200, {
        "Content-Type": "application/x-pem-file",
        "Content-Disposition": 'attachment; filename="goliath-remote.crt"',
        "Cache-Control": "no-store",
      });
      return res.end(cert.cert);
    }

    if (pathname === "/api/remote/info" && method === "GET") {
      const session = this.#requireAuth(req, res);
      if (!session) return undefined;
      return writeJson(res, 200, { ok: true, info: this.getInfo() });
    }

    // All remaining API routes require an authenticated session.
    const session = this.#requireAuth(req, res);
    if (!session) return undefined;
    const user = this.users.findByUsername(session.username);
    if (!["admin", "full"].includes(user?.role)) {
      return writeJson(res, 403, { ok: false, error: "Full access or administrator role required" });
    }

    if (pathname === "/api/remote/cert-regenerate" && method === "POST") {
      const info = await this.regenerateCertificate();
      return writeJson(res, 200, { ok: true, info });
    }

    if (pathname === "/api/users" && method === "GET") {
      return writeJson(res, 200, { ok: true, users: this.users.list() });
    }

    if (pathname === "/api/users" && method === "POST") {
      let body;
      try {
        body = await readBody(req);
      } catch {
        return writeJson(res, 400, { ok: false, error: "Invalid request body" });
      }
      const result = this.users.create({
        username: body.username,
        password: body.password,
        role: body.role,
        forceChange: this.config?.enforcePasswordChange !== false,
      });
      return writeJson(res, result.ok ? 201 : 400, result);
    }

    const userMatch = pathname.match(/^\/api\/users\/([^/]+)(?:\/(password|role))?$/);
    if (userMatch) {
      const [, id, action] = userMatch;
      let body;
      try {
        body = await readBody(req);
      } catch {
        return writeJson(res, 400, { ok: false, error: "Invalid request body" });
      }
      if (action === "password" && method === "POST") {
        const result = this.users.setPassword(id, body.password, this.config?.enforcePasswordChange !== false);
        return writeJson(res, result.ok ? 200 : 400, result);
      }
      if (action === "role" && method === "POST") {
        const result = this.users.setRole(id, body.role);
        return writeJson(res, result.ok ? 200 : 400, result);
      }
      if (!action && method === "DELETE") {
        const removed = this.users.findById(id);
        const result = this.users.remove(id);
        if (result.ok && removed) {
          for (const [token, value] of this.sessions) {
            if (value.username === removed.username) this.sessions.delete(token);
          }
        }
        return writeJson(res, result.ok ? 200 : 400, result);
      }
    }

    return writeJson(res, 404, { ok: false, error: "Unknown API endpoint" });
  }

  #serveStatic(req, res, pathname) {
    let decoded;
    try {
      decoded = decodeURIComponent(pathname);
    } catch {
      res.writeHead(400);
      return res.end("Bad request");
    }
    let relative = decoded === "/" ? "index.html" : decoded.replace(/^\/+/, "");
    const resolved = path.resolve(this.distDir, relative);
    const root = path.resolve(this.distDir);
    if (resolved !== root && !resolved.startsWith(root + path.sep)) {
      res.writeHead(403);
      return res.end("Forbidden");
    }
    let target = resolved;
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
      if (path.extname(resolved)) {
        res.writeHead(404);
        return res.end("Not found");
      }
      target = path.join(root, "index.html");
    }
    if (!fs.existsSync(target)) {
      res.writeHead(503);
      return res.end("Dashboard build is missing — run npm run build");
    }
    const ext = path.extname(target).toLowerCase();
    const headers = {
      "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
      "Cache-Control": ext === ".html" ? "no-cache" : "public, max-age=3600",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
    };

    // The browser build uses this marker to activate the remote transport even
    // when it is served over plain HTTP (where protocol detection alone is not enough).
    if (ext === ".html") {
      const marker = "<script>window.__GOLIATH_REMOTE__=true;</script>";
      let html = fs.readFileSync(target, "utf8");
      if (!html.includes("__GOLIATH_REMOTE__")) {
        html = /<head[^>]*>/i.test(html)
          ? html.replace(/<head[^>]*>/i, (match) => `${match}${marker}`)
          : `${marker}${html}`;
      }
      res.writeHead(200, { ...headers, "Content-Length": Buffer.byteLength(html) });
      return res.end(req.method === "HEAD" ? undefined : html);
    }

    res.writeHead(200, headers);
    if (req.method === "HEAD") return res.end();
    return fs.createReadStream(target).pipe(res);
  }

  async #handleRequest(req, res) {
    try {
      const base = req.socket?.encrypted ? "https://localhost" : "http://localhost";
      const url = new URL(req.url, base);
      if (url.pathname.startsWith("/api/")) {
        await this.#handleApi(req, res, url.pathname);
        return;
      }
      this.#serveStatic(req, res, url.pathname);
    } catch (error) {
      this.logger("Remote request failed:", error.message);
      if (!res.headersSent) writeJson(res, 500, { ok: false, error: "Internal server error" });
      else res.end();
    }
  }

  async start(config) {
    const previous = this.config;
    this.config = { ...config };
    const signature = (value) => JSON.stringify({
      enabled: value?.enabled !== false,
      host: String(value?.host || "0.0.0.0"),
      port: Number(value?.port) || 8443,
      httpEnabled: value?.httpEnabled === true,
      httpPort: Number(value?.httpPort) || 8080,
    });
    const wantHttps = this.config.enabled !== false;
    const wantHttp = this.config.httpEnabled === true;
    const sameConfig =
      previous &&
      !this.config._forceRestart &&
      signature(previous) === signature(this.config) &&
      Boolean(this.server?.listening) === wantHttps &&
      Boolean(this.httpServer?.listening) === wantHttp;
    if (sameConfig) return this.getInfo();
    await this.stop();

    if (!wantHttps && !wantHttp) return this.getInfo();

    const host = String(this.config.host || "0.0.0.0");
    const port = Number(this.config.port) || 8443;
    const httpPort = Number(this.config.httpPort) || 8080;
    if (wantHttps && wantHttp && port === httpPort) {
      throw new Error("HTTP and HTTPS ports must be different");
    }

    const requestHandler = (req, res) => this.#handleRequest(req, res);
    const upgradeHandler = (req, socket, head) => {
      let pathname = "";
      try {
        const base = req.socket?.encrypted ? "https://localhost" : "http://localhost";
        pathname = new URL(req.url, base).pathname;
      } catch {
        /* ignore */
      }
      if (pathname !== "/remote") {
        socket.destroy();
        return;
      }
      const session = this.#sessionFrom(req, true);
      if (!session) {
        socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }
      this.wss.handleUpgrade(req, socket, head, (ws) => {
        this.wss.emit("connection", ws, session);
      });
    };

    if (wantHttps) {
      const cert = await this.#certificate();
      this.server = https.createServer({ key: cert.private, cert: cert.cert }, requestHandler);
      this.server.on("upgrade", upgradeHandler);
    }

    if (wantHttp) {
      this.httpServer = http.createServer(requestHandler);
      this.httpServer.on("upgrade", upgradeHandler);
    }

    this.wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 });
    this.wss.on("connection", (ws, session) => {
      ws.isAlive = true;
      const terminalId = `remote:${session.token.slice(0, 12)}`;
      this.terminalSessions.set(ws, terminalId);
      ws.on("pong", () => {
        ws.isAlive = true;
      });
      ws.on("message", async (raw) => {
        let message;
        try {
          message = JSON.parse(raw.toString());
        } catch {
          ws.send(JSON.stringify({ id: null, ok: false, error: "Invalid message" }));
          return;
        }
        if (!message || typeof message.method !== "string") {
          ws.send(JSON.stringify({ id: message?.id ?? null, ok: false, error: "Missing method" }));
          return;
        }
        try {
          const result = await this.invoke(message.method, message.params, { session, terminalId });
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ id: message.id ?? null, ok: true, result: result ?? null }));
          }
        } catch (error) {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ id: message.id ?? null, ok: false, error: error.message || "Request failed" }));
          }
        }
      });
      ws.on("close", () => {
        const id = this.terminalSessions.get(ws);
        this.terminalSessions.delete(ws);
        if (id) this.onSocketClosed(id);
      });
    });

    this.heartbeat = setInterval(() => {
      for (const ws of this.wss?.clients || []) {
        if (!ws.isAlive) {
          ws.terminate();
          continue;
        }
        ws.isAlive = false;
        try {
          ws.ping();
        } catch {
          /* ignore */
        }
      }
    }, 30000);

    const listen = (server, listenPort) => new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(listenPort, host, resolve);
    });

    try {
      if (this.server) {
        await listen(this.server, port);
        this.logger(`Remote HTTPS console listening on https://${host}:${port}`);
      }
      if (this.httpServer) {
        await listen(this.httpServer, httpPort);
        this.logger(`Remote HTTP console listening on http://${host}:${httpPort}`);
      }
    } catch (error) {
      await this.stop();
      throw error;
    }
    return this.getInfo();
  }

  async stop() {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = null;
    for (const ws of this.wss?.clients || []) {
      try {
        ws.close(1001, "Server restarting");
      } catch {
        /* ignore */
      }
    }
    if (this.wss) await new Promise((resolve) => this.wss.close(() => resolve()));
    this.wss = null;
    const closeServer = (server) => new Promise((resolve) => {
      if (!server || !server.listening) return resolve();
      server.close(() => resolve());
    });
    await closeServer(this.server);
    await closeServer(this.httpServer);
    this.server = null;
    this.httpServer = null;
  }

  async regenerateCertificate() {
    this.certificate = null;
    await this.#certificate(true);
    if (this.config) await this.start({ ...this.config, _forceRestart: true });
    return this.getInfo();
  }

  setEnabled(enabled) {
    if (this.config) this.config.enabled = Boolean(enabled);
  }

  broadcast(channel, payload) {
    if (!this.wss) return;
    const message = JSON.stringify({ event: "event", channel, payload });
    for (const ws of this.wss.clients) {
      if (ws.readyState === WebSocket.OPEN) ws.send(message);
    }
  }

  getInfo() {
    const host = String(this.config?.host || "0.0.0.0");
    const port = Number(this.config?.port) || 8443;
    const httpPort = Number(this.config?.httpPort) || 8080;
    const displayHost = host === "0.0.0.0" ? "127.0.0.1" : host;
    const lanUrls = (scheme, listenPort) => lanAddresses().map((ip) => `${scheme}://${ip}:${listenPort}`);
    const httpsEnabled = this.config?.enabled !== false;
    const httpEnabled = this.config?.httpEnabled === true;
    return {
      running: Boolean(this.server?.listening || this.httpServer?.listening),
      enabled: httpsEnabled,
      host,
      port,
      url: `https://${displayHost}:${port}`,
      lanUrls: lanUrls("https", port),
      https: {
        enabled: httpsEnabled,
        running: Boolean(this.server?.listening),
        host,
        port,
        url: `https://${displayHost}:${port}`,
        lanUrls: lanUrls("https", port),
      },
      http: {
        enabled: httpEnabled,
        running: Boolean(this.httpServer?.listening),
        host,
        port: httpPort,
        url: `http://${displayHost}:${httpPort}`,
        lanUrls: lanUrls("http", httpPort),
      },
      sessions: this.sessions.size,
      clients: this.wss?.clients.size || 0,
      fingerprint: this.certificate?.fingerprint || null,
      certificateCreatedAt: this.certificate?.createdAt || null,
      certPath: this.certPath,
      defaultCredentials: { username: "admin", password: "password" },
    };
  }
}

module.exports = { RemoteServer };
