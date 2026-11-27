const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const MIN_PASSWORD_LENGTH = 8;
const SCRYPT_KEYLEN = 64;
const DEFAULT_USER = "admin";
const DEFAULT_PASSWORD = "password";
const VALID_ROLES = new Set(["user", "full", "admin"]);

function normalizeRole(value) {
  const role = String(value || "").trim().toLowerCase();
  if (role.replace(/[\s_-]+/g, "") === "fullaccess") return "full";
  return VALID_ROLES.has(role) ? role : "user";
}

function makeSalt() {
  return crypto.randomBytes(16).toString("hex");
}

function hashPassword(password, salt) {
  return crypto.scryptSync(String(password), salt, SCRYPT_KEYLEN).toString("hex");
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a || ""), "hex");
  const right = Buffer.from(String(b || ""), "hex");
  if (left.length !== right.length || left.length === 0) return false;
  return crypto.timingSafeEqual(left, right);
}

function validateUsername(username) {
  const value = String(username || "").trim().toLowerCase();
  if (!/^[a-z0-9._-]{2,32}$/.test(value)) {
    return { ok: false, error: "Username must be 2–32 characters: letters, numbers, dot, dash or underscore" };
  }
  return { ok: true, value };
}

function validatePassword(password, username) {
  const value = String(password || "");
  if (value.length < MIN_PASSWORD_LENGTH) {
    return { ok: false, error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters` };
  }
  if (username && value.toLowerCase() === String(username).toLowerCase()) {
    return { ok: false, error: "Password must be different from the username" };
  }
  return { ok: true, value };
}

class UserStore {
  constructor(filePath) {
    this.filePath = filePath;
    this.users = this.#load();
    this.ensureDefault();
  }

  #load() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
      return Array.isArray(parsed?.users) ? parsed.users : [];
    } catch {
      return [];
    }
  }

  #save() {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify({ version: 1, users: this.users }, null, 2), { mode: 0o600 });
      return true;
    } catch {
      return false;
    }
  }

  sanitize(user) {
    if (!user) return null;
    return {
      id: user.id,
      username: user.username,
      role: normalizeRole(user.role),
      mustChangePassword: Boolean(user.mustChangePassword),
      createdAt: user.createdAt || null,
      lastLogin: user.lastLogin || null,
    };
  }

  ensureDefault() {
    if (this.users.length) return false;
    const salt = makeSalt();
    this.users.push({
      id: crypto.randomUUID(),
      username: DEFAULT_USER,
      role: "admin",
      salt,
      hash: hashPassword(DEFAULT_PASSWORD, salt),
      mustChangePassword: true,
      createdAt: Date.now(),
      lastLogin: null,
    });
    this.#save();
    return true;
  }

  findByUsername(username) {
    const normalized = String(username || "").trim().toLowerCase();
    return this.users.find((user) => user.username === normalized) || null;
  }

  findById(id) {
    return this.users.find((user) => user.id === id) || null;
  }

  authenticate(username, password) {
    const user = this.findByUsername(username);
    if (!user) {
      // Burn comparable CPU time so unknown users are not trivially distinguishable.
      hashPassword(password, "00000000000000000000000000000000");
      return null;
    }
    if (!safeEqual(user.hash, hashPassword(password, user.salt))) return null;
    user.lastLogin = Date.now();
    this.#save();
    return this.sanitize(user);
  }

  list() {
    return this.users.map((user) => this.sanitize(user));
  }

  create({ username, password, role = "user", forceChange = true } = {}) {
    const check = validateUsername(username);
    if (!check.ok) return check;
    if (this.findByUsername(check.value)) return { ok: false, error: "That username already exists" };
    const pass = validatePassword(password, check.value);
    if (!pass.ok) return pass;
    const normalizedRole = normalizeRole(role);
    const salt = makeSalt();
    const user = {
      id: crypto.randomUUID(),
      username: check.value,
      role: normalizedRole,
      salt,
      hash: hashPassword(pass.value, salt),
      mustChangePassword: Boolean(forceChange),
      createdAt: Date.now(),
      lastLogin: null,
    };
    this.users.push(user);
    if (!this.#save()) return { ok: false, error: "Could not persist the user" };
    return { ok: true, user: this.sanitize(user), users: this.list() };
  }

  remove(id) {
    const user = this.findById(id);
    if (!user) return { ok: false, error: "User not found" };
    if (user.role === "admin" && this.users.filter((item) => item.role === "admin").length <= 1) {
      return { ok: false, error: "The last administrator cannot be removed" };
    }
    this.users = this.users.filter((item) => item.id !== id);
    if (!this.#save()) return { ok: false, error: "Could not persist the user list" };
    return { ok: true, users: this.list() };
  }

  setPassword(id, password, forceChange = true) {
    const user = this.findById(id);
    if (!user) return { ok: false, error: "User not found" };
    const pass = validatePassword(password, user.username);
    if (!pass.ok) return pass;
    user.salt = makeSalt();
    user.hash = hashPassword(pass.value, user.salt);
    user.mustChangePassword = Boolean(forceChange);
    if (!this.#save()) return { ok: false, error: "Could not persist the password" };
    return { ok: true, user: this.sanitize(user), users: this.list() };
  }

  changePassword(username, currentPassword, newPassword) {
    const user = this.findByUsername(username);
    if (!user) return { ok: false, error: "User not found" };
    if (!safeEqual(user.hash, hashPassword(currentPassword, user.salt))) {
      return { ok: false, error: "Current password is incorrect" };
    }
    const pass = validatePassword(newPassword, user.username);
    if (!pass.ok) return pass;
    if (safeEqual(user.hash, hashPassword(pass.value, user.salt))) {
      return { ok: false, error: "Choose a password different from the current one" };
    }
    user.salt = makeSalt();
    user.hash = hashPassword(pass.value, user.salt);
    user.mustChangePassword = false;
    if (!this.#save()) return { ok: false, error: "Could not persist the password" };
    return { ok: true, user: this.sanitize(user) };
  }

  setRole(id, role) {
    const user = this.findById(id);
    if (!user) return { ok: false, error: "User not found" };
    const next = normalizeRole(role);
    if (user.role === "admin" && next !== "admin" && this.users.filter((item) => item.role === "admin").length <= 1) {
      return { ok: false, error: "The last administrator cannot be demoted" };
    }
    user.role = next;
    if (!this.#save()) return { ok: false, error: "Could not persist the role" };
    return { ok: true, user: this.sanitize(user), users: this.list() };
  }
}

module.exports = { UserStore, DEFAULT_USER, DEFAULT_PASSWORD, MIN_PASSWORD_LENGTH, VALID_ROLES, normalizeRole };
