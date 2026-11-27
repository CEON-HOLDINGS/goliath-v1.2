const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const crypto = require("node:crypto");

const REDIRECT_PORT = 49211;
const REDIRECT_URI = `http://127.0.0.1:${REDIRECT_PORT}/callback`;
const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo";
const GMAIL_PROFILE_URL = "https://gmail.googleapis.com/gmail/v1/users/me/profile";
const GMAIL_MESSAGES_URL = "https://gmail.googleapis.com/gmail/v1/users/me/messages";

const SCOPES = [
  "openid",
  "email",
  "profile",
  "https://www.googleapis.com/auth/gmail.readonly",
];

function base64url(value) {
  return Buffer.from(value).toString("base64url");
}

function splitScopes(value) {
  if (Array.isArray(value)) return value;
  if (typeof value !== "string" || !value.trim()) return SCOPES;
  return value.split(/\s+/).filter(Boolean);
}

async function request(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function jsonResponse(response) {
  const text = await response.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = { raw: text };
  }
  if (!response.ok) {
    const message =
      body?.error?.message ||
      body?.error_description ||
      body?.message ||
      body?.raw ||
      `HTTP ${response.status}`;
    throw new Error(message);
  }
  return body || {};
}

function oauthPage(ok, message) {
  const title = ok ? "GOLIATH Gmail linked" : "GOLIATH Gmail connection failed";
  const color = ok ? "#34d399" : "#fb7185";
  const safeMessage = String(message || "").replace(/[<>&"]/g, "");
  return `<!doctype html><html><head><title>${title}</title></head><body style="margin:0;background:#04070d;color:#d9ecff;font-family:Consolas,monospace;display:grid;place-items:center;height:100vh;text-align:center"><div style="padding:28px;border:1px solid ${color};box-shadow:0 0 28px ${color}33"><div style="color:${color};letter-spacing:2px">${title.toUpperCase()}</div><div style="margin-top:12px;font-size:12px;color:#7392ae">${safeMessage || (ok ? "You can close this window." : "Return to GOLIATH and try again.")}</div></div></body></html>`;
}

class GmailConnection {
  constructor({ filePath, log, getCredentials, openExternal, onUpdate }) {
    this.filePath = filePath;
    this.log = log || (() => {});
    this.getCredentials = getCredentials || (() => ({}));
    this.openExternal = openExternal || (() => {});
    this.onUpdate = onUpdate || (() => {});
    this.pendingServer = null;
    this.data = this.load();
  }

  load() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }

  save() {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    } catch (error) {
      this.log("Gmail token save failed:", error.message);
    }
  }

  notify() {
    this.onUpdate(this.status());
  }

  credentials(override = {}) {
    const configured = this.getCredentials() || {};
    return {
      clientId: override.clientId || configured.clientId || process.env.GMAIL_CLIENT_ID || "",
      clientSecret:
        override.clientSecret || configured.clientSecret || process.env.GMAIL_CLIENT_SECRET || "",
    };
  }

  status(override = {}) {
    const credentials = this.credentials(override);
    const tokens = this.data.tokens || {};
    const connected = Boolean(
      this.data.connected && (tokens.access_token || tokens.refresh_token)
    );
    return {
      ok: true,
      connected,
      configured: Boolean(credentials.clientId && credentials.clientSecret),
      email: this.data.account?.email || null,
      name: this.data.account?.name || null,
      picture: this.data.account?.picture || null,
      scopes: splitScopes(this.data.scopes || tokens.scope),
      stats: {
        unread: this.data.stats?.unread ?? null,
        messagesTotal: this.data.stats?.messagesTotal ?? null,
        threadsTotal: this.data.stats?.threadsTotal ?? null,
        historyId: this.data.stats?.historyId || null,
      },
      connectedAt: this.data.connectedAt || null,
      updatedAt: this.data.updatedAt || null,
      hasRefreshToken: Boolean(tokens.refresh_token),
      error: this.data.error || null,
      redirectUri: REDIRECT_URI,
    };
  }

  respond(res, ok, message) {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(oauthPage(ok, message));
  }

  waitForCallback(state) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (error, code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (error) reject(error);
        else resolve(code);
      };
      const timer = setTimeout(
        () => finish(new Error("Timed out waiting for Google sign-in")),
        5 * 60 * 1000
      );

      const server = http.createServer((req, res) => {
        let url;
        try {
          url = new URL(req.url, REDIRECT_URI);
        } catch {
          res.writeHead(400);
          res.end("Bad request");
          return;
        }
        if (url.pathname !== "/callback") {
          res.writeHead(404);
          res.end("Not found");
          return;
        }

        const returnedState = url.searchParams.get("state");
        if (returnedState !== state) {
          this.respond(res, false, "OAuth state mismatch");
          finish(new Error("OAuth state mismatch"));
          return;
        }
        const oauthError = url.searchParams.get("error");
        if (oauthError) {
          const message = `Google authorization failed: ${oauthError}`;
          this.respond(res, false, message);
          finish(new Error(message));
          return;
        }
        const code = url.searchParams.get("code");
        if (!code) {
          this.respond(res, false, "No authorization code returned");
          finish(new Error("No authorization code returned"));
          return;
        }
        this.respond(res, true, "Gmail connected. You can close this window.");
        finish(null, code);
      });

      server.once("error", (error) => {
        finish(new Error(`OAuth callback server failed: ${error.message}`));
      });

      this.pendingServer = server;
      server.listen(REDIRECT_PORT, "127.0.0.1");
    });
  }

  closeCallbackServer() {
    const server = this.pendingServer;
    this.pendingServer = null;
    if (!server) return;
    try {
      server.close();
      server.closeAllConnections?.();
    } catch {
      /* server may already be closed */
    }
  }

  authUrl(credentials, state, challenge) {
    const params = new URLSearchParams({
      client_id: credentials.clientId,
      redirect_uri: REDIRECT_URI,
      response_type: "code",
      scope: SCOPES.join(" "),
      state,
      code_challenge: challenge,
      code_challenge_method: "S256",
      access_type: "offline",
      prompt: "consent",
      include_granted_scopes: "true",
    });
    return `${AUTH_URL}?${params.toString()}`;
  }

  async connect(override = {}) {
    if (this.pendingServer) {
      return { ok: false, error: "A Gmail connection is already in progress" };
    }
    const credentials = this.credentials(override);
    if (!credentials.clientId || !credentials.clientSecret) {
      return {
        ok: false,
        error: "Add a Google OAuth Client ID and Client Secret first.",
        status: this.status(credentials),
      };
    }

    const state = crypto.randomBytes(24).toString("hex");
    const verifier = base64url(crypto.randomBytes(32));
    const challenge = base64url(crypto.createHash("sha256").update(verifier).digest());
    const url = this.authUrl(credentials, state, challenge);

    try {
      const callback = this.waitForCallback(state);
      this.log(`Gmail OAuth waiting for callback on ${REDIRECT_URI}`);
      try {
        this.openExternal(url);
      } catch (error) {
        this.closeCallbackServer();
        throw error;
      }
      const code = await callback;

      const tokenResponse = await jsonResponse(
        await request(TOKEN_URL, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            code,
            client_id: credentials.clientId,
            client_secret: credentials.clientSecret,
            redirect_uri: REDIRECT_URI,
            grant_type: "authorization_code",
            code_verifier: verifier,
          }).toString(),
        })
      );
      if (!tokenResponse.access_token) throw new Error("Google did not return an access token");

      const tokens = {
        access_token: tokenResponse.access_token,
        refresh_token:
          tokenResponse.refresh_token || this.data.tokens?.refresh_token || null,
        token_type: tokenResponse.token_type || "Bearer",
        scope: tokenResponse.scope || SCOPES.join(" "),
        expiry_date: tokenResponse.expires_in
          ? Date.now() + Number(tokenResponse.expires_in) * 1000
          : this.data.tokens?.expiry_date || null,
      };

      let snapshot = { account: null, stats: null };
      try {
        snapshot = await this.fetchSnapshot(tokens.access_token);
      } catch (error) {
        this.log("Gmail snapshot failed after connect:", error.message);
      }

      this.data = {
        ...this.data,
        connected: true,
        clientId: credentials.clientId,
        clientSecret: credentials.clientSecret,
        tokens,
        scopes: splitScopes(tokens.scope),
        account: snapshot.account || this.data.account || null,
        stats: snapshot.stats || this.data.stats || null,
        connectedAt: this.data.connectedAt || Date.now(),
        updatedAt: Date.now(),
        error: null,
      };
      this.save();
      this.notify();
      return { ok: true, status: this.status(credentials) };
    } catch (error) {
      this.data.error = error.message;
      this.save();
      this.notify();
      this.log("Gmail connect failed:", error.message);
      return { ok: false, error: error.message, status: this.status(credentials) };
    } finally {
      this.closeCallbackServer();
    }
  }

  async accessToken(override = {}) {
    const credentials = this.credentials(override);
    const tokens = this.data.tokens || {};
    if (!tokens.access_token && !tokens.refresh_token) {
      throw new Error("Gmail is not connected");
    }
    if (
      tokens.access_token &&
      (!tokens.expiry_date || Date.now() < tokens.expiry_date - 60_000)
    ) {
      return tokens.access_token;
    }
    if (!tokens.refresh_token) {
      throw new Error("Gmail session expired. Disconnect and reconnect.");
    }

    const refreshed = await jsonResponse(
      await request(TOKEN_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: credentials.clientId || this.data.clientId || "",
          client_secret: credentials.clientSecret || this.data.clientSecret || "",
          refresh_token: tokens.refresh_token,
          grant_type: "refresh_token",
        }).toString(),
      })
    );
    if (!refreshed.access_token) throw new Error("Google did not refresh the access token");

    this.data.tokens = {
      ...tokens,
      access_token: refreshed.access_token,
      refresh_token: refreshed.refresh_token || tokens.refresh_token,
      token_type: refreshed.token_type || tokens.token_type || "Bearer",
      scope: refreshed.scope || tokens.scope,
      expiry_date: refreshed.expires_in
        ? Date.now() + Number(refreshed.expires_in) * 1000
        : null,
    };
    this.save();
    return this.data.tokens.access_token;
  }

  async fetchSnapshot(accessToken) {
    const headers = { Authorization: `Bearer ${accessToken}` };
    const profile = await jsonResponse(await request(GMAIL_PROFILE_URL, { headers }));

    let unread = null;
    try {
      const list = await jsonResponse(
        await request(
          `${GMAIL_MESSAGES_URL}?${new URLSearchParams({
            q: "is:unread",
            maxResults: "1",
          }).toString()}`,
          { headers }
        )
      );
      unread = Number(list.resultSizeEstimate) || 0;
    } catch {
      /* unread count is optional */
    }

    let identity = null;
    try {
      identity = await jsonResponse(await request(USERINFO_URL, { headers }));
    } catch {
      /* Gmail profile still provides the address */
    }

    return {
      account: {
        email: profile.emailAddress || identity?.email || null,
        name: identity?.name || null,
        picture: identity?.picture || null,
      },
      stats: {
        messagesTotal: Number(profile.messagesTotal) || 0,
        threadsTotal: Number(profile.threadsTotal) || 0,
        unread,
        historyId: profile.historyId || null,
      },
    };
  }

  async refresh(override = {}) {
    const credentials = this.credentials(override);
    if (!this.data.connected) {
      return { ok: false, error: "Gmail is not connected", status: this.status(credentials) };
    }
    try {
      const accessToken = await this.accessToken(credentials);
      const snapshot = await this.fetchSnapshot(accessToken);
      this.data.account = snapshot.account || this.data.account;
      this.data.stats = snapshot.stats || this.data.stats;
      this.data.updatedAt = Date.now();
      this.data.error = null;
      this.save();
      this.notify();
      return { ok: true, status: this.status(credentials) };
    } catch (error) {
      this.data.error = error.message;
      if (/invalid_grant|revoke|expired/i.test(error.message)) this.data.connected = false;
      this.save();
      this.notify();
      return { ok: false, error: error.message, status: this.status(credentials) };
    }
  }

  async disconnect(override = {}) {
    this.closeCallbackServer();
    const credentials = this.credentials(override);
    this.data = {
      connected: false,
      tokens: null,
      account: null,
      stats: null,
      scopes: SCOPES,
      connectedAt: null,
      updatedAt: Date.now(),
      error: null,
    };
    this.save();
    this.notify();
    return { ok: true, status: this.status(credentials) };
  }
}

module.exports = { GmailConnection, REDIRECT_URI, GMAIL_SCOPES: SCOPES };
