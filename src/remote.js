const TOKEN_KEY = "goliath-remote-token";
const USER_KEY = "goliath-remote-user";

function readStoredUser() {
  try {
    return JSON.parse(sessionStorage.getItem(USER_KEY) || "null");
  } catch {
    return null;
  }
}

class RemoteTransport {
  constructor() {
    this.token = sessionStorage.getItem(TOKEN_KEY) || null;
    this.user = readStoredUser();
    this.terminalId = this.token ? `remote:${this.token.slice(0, 12)}` : null;
    this.socket = null;
    this.ready = null;
    this.pending = new Map();
    this.listeners = new Map();
    this.nextId = 1;
    this.reconnectTimer = null;
    this.closedByUser = false;
  }

  get authenticated() {
    return Boolean(this.token);
  }

  emitLocal(channel, payload) {
    for (const handler of this.listeners.get(channel) || []) {
      try {
        handler(payload);
      } catch {
        /* handler errors must not break the transport */
      }
    }
  }

  storeSession(token, user) {
    this.token = token || null;
    this.user = user || null;
    this.terminalId = token ? `remote:${token.slice(0, 12)}` : null;
    if (token) sessionStorage.setItem(TOKEN_KEY, token);
    else sessionStorage.removeItem(TOKEN_KEY);
    if (user) sessionStorage.setItem(USER_KEY, JSON.stringify(user));
    else sessionStorage.removeItem(USER_KEY);
  }

  async api(path, { method = "GET", body, skipAuth = false } = {}) {
    const headers = { Accept: "application/json" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (!skipAuth && this.token) headers.Authorization = `Bearer ${this.token}`;
    let response;
    try {
      response = await fetch(path, {
        method,
        headers,
        credentials: "same-origin",
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (error) {
      throw new Error(`Cannot reach the GOLIATH host: ${error.message}`);
    }
    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }
    if (response.status === 401 && !skipAuth) {
      this.storeSession(null, null);
      this.closedByUser = true;
      this.socket?.close();
      this.emitLocal("auth:required", {});
    }
    if (!response.ok && !data?.ok) throw new Error(data?.error || `Request failed (${response.status})`);
    return data;
  }

  async login(username, password) {
    const result = await this.api("/api/auth/login", {
      method: "POST",
      body: { username, password },
      skipAuth: true,
    });
    if (!result?.ok) throw new Error(result?.error || "Login failed");
    this.closedByUser = false;
    this.storeSession(result.token, result.user);
    await this.connect();
    return result;
  }

  async session() {
    const result = await this.api("/api/auth/session");
    if (!result?.authenticated) {
      this.storeSession(null, null);
      return { ok: false, authenticated: false };
    }
    this.storeSession(result.token, result.user);
    await this.connect();
    return result;
  }

  async changePassword(currentPassword, newPassword) {
    const result = await this.api("/api/auth/change-password", {
      method: "POST",
      body: { currentPassword, newPassword },
    });
    if (result?.ok && result.user) this.storeSession(this.token, result.user);
    return result;
  }

  async logout() {
    try {
      await this.api("/api/auth/logout", { method: "POST", body: { token: this.token } });
    } catch {
      /* always clear local state */
    }
    this.closedByUser = true;
    this.socket?.close();
    this.storeSession(null, null);
    return { ok: true };
  }

  listUsers() {
    return this.api("/api/users");
  }

  addUser(payload) {
    return this.api("/api/users", { method: "POST", body: payload });
  }

  removeUser(id) {
    return this.api(`/api/users/${encodeURIComponent(id)}`, { method: "DELETE" });
  }

  resetUserPassword(id, password) {
    return this.api(`/api/users/${encodeURIComponent(id)}/password`, { method: "POST", body: { password } });
  }

  setUserRole(id, role) {
    return this.api(`/api/users/${encodeURIComponent(id)}/role`, { method: "POST", body: { role } });
  }

  info() {
    return this.api("/api/auth/session").then(() => this.api("/api/remote/info"));
  }

  certUrl() {
    return `/api/cert.pem?token=${encodeURIComponent(this.token || "")}`;
  }

  connect() {
    if (!this.token || this.closedByUser) return Promise.resolve(false);
    if (this.socket && (this.socket.readyState === WebSocket.OPEN || this.socket.readyState === WebSocket.CONNECTING)) {
      return this.ready || Promise.resolve(true);
    }
    const scheme = window.location.protocol === "https:" ? "wss:" : "ws:";
    const url = `${scheme}//${window.location.host}/remote?token=${encodeURIComponent(this.token)}`;
    this.ready = new Promise((resolve) => {
      let socket;
      try {
        socket = new WebSocket(url);
      } catch {
        resolve(false);
        return;
      }
      this.socket = socket;
      let settled = false;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        resolve(value);
      };
      socket.onopen = () => finish(true);
      socket.onerror = () => finish(false);
      socket.onclose = () => {
        finish(false);
        for (const [id, pending] of this.pending) {
          clearTimeout(pending.timer);
          pending.reject(new Error("Connection lost"));
          this.pending.delete(id);
        }
        if (!this.closedByUser && this.token) {
          clearTimeout(this.reconnectTimer);
          this.reconnectTimer = setTimeout(() => this.connect(), 1500);
        }
      };
      socket.onmessage = (event) => {
        let message;
        try {
          message = JSON.parse(event.data);
        } catch {
          return;
        }
        if (message?.event === "event") {
          let payload = message.payload;
          if (String(message.channel).startsWith("term:") && payload?.id && payload.id !== this.terminalId) return;
          this.emitLocal(message.channel, payload);
          return;
        }
        const pending = this.pending.get(message?.id);
        if (!pending) return;
        clearTimeout(pending.timer);
        this.pending.delete(message.id);
        if (message.ok) pending.resolve(message.result);
        else pending.reject(new Error(message.error || "Request failed"));
      };
    });
    return this.ready;
  }

  async call(method, params) {
    const connected = await this.connect();
    if (!connected || this.socket?.readyState !== WebSocket.OPEN) throw new Error("Remote link is offline");
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Timed out: ${method}`));
      }, 120000);
      this.pending.set(id, { resolve, reject, timer });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  subscribe(channel, handler) {
    if (typeof handler !== "function") return () => {};
    if (!this.listeners.has(channel)) this.listeners.set(channel, new Set());
    this.listeners.get(channel).add(handler);
    return () => this.listeners.get(channel)?.delete(handler);
  }
}

export const remote = new RemoteTransport();
