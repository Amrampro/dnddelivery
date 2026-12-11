import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import cookieParser from "cookie-parser";
import { once } from "node:events";
import { authFixture, fixturePassword } from "./helpers/auth-fixture.js";
import { createAuthRouter } from "../src/modules/auth/auth.routes.js";
import { errors } from "../src/middlewares/errors.js";

const meta = { client: "MOBILE" as const, deviceName: "Deletion test", userAgent: null, ipHash: null };
test("account deletion erases identity and invalidates every session and reset", async () => {
  const f = await authFixture();
  const first = await f.service.login("auth-fixture@example.invalid", fixturePassword, meta);
  const second = await f.service.login("auth-fixture@example.invalid", fixturePassword, meta);
  await f.service.forgotPassword("auth-fixture@example.invalid");
  const principal = await f.service.authenticate(first.accessToken, "MOBILE");
  await assert.rejects(f.service.deleteAccount(principal, "wrong"), { code: "PASSWORD_INCORRECT" });
  assert.equal(f.store.data.users.get(f.userId)?.status, "ACTIVE");
  await f.service.deleteAccount(principal, fixturePassword);
  assert.equal(f.store.data.users.get(f.userId)?.email, `${f.userId}@deleted.invalid`);
  assert.equal(f.store.data.users.get(f.userId)?.fullName, "Compte supprimé");
  assert.equal(f.store.data.users.get(f.userId)?.phone, null);
  assert.equal(f.store.data.resets.size, 0);
  for (const session of [first, second]) {
    await assert.rejects(f.service.authenticate(session.accessToken, "MOBILE"));
    await assert.rejects(f.service.refresh(session.refreshToken, "MOBILE"));
  }
  await assert.rejects(f.service.login("auth-fixture@example.invalid", fixturePassword, meta));
  assert.ok(f.store.data.events.some(e => e.metadata.reason === "account_deleted"));
});

test("the last platform administrator must appoint an active replacement", async () => {
  const f = await authFixture();
  f.store.data.globalGrants.set(f.userId, { active: true, scope: "GLOBAL", permissions: ["platform.manage"] });
  const session = await f.service.login("auth-fixture@example.invalid", fixturePassword, meta);
  const principal = await f.service.authenticate(session.accessToken, "MOBILE");
  await assert.rejects(f.service.deleteAccount(principal, fixturePassword), { code: "LAST_PLATFORM_ADMIN" });
  assert.equal(f.store.data.users.get(f.userId)?.status, "ACTIVE");
  const id = randomUUID();
  f.store.data.users.set(id, { ...principal.user, id, email: "replacement@example.invalid" });
  f.store.data.globalGrants.set(id, { active: true, scope: "GLOBAL", permissions: ["platform.manage"] });
  await assert.rejects(f.service.deleteAccount(principal, fixturePassword), { code: "LAST_PLATFORM_ADMIN" });
  f.store.data.globalGrants.set(id, { active: true, scope: "GLOBAL", permissions: ["platform.manage", "workspace.access"] });
  await f.service.deleteAccount(principal, fixturePassword);
  assert.equal(f.store.data.users.get(id)?.status, "ACTIVE");
});

for (const client of ["MOBILE", "WEB"] as const) test(`HTTP deletion requires confirmation, password and ${client} session protections`, async () => {
  const f = await authFixture();
  const bundle = await f.service.login("auth-fixture@example.invalid", fixturePassword, { ...meta, client });
  const app = express();
  app.use(express.json(), cookieParser());
  app.use("/api/auth", createAuthRouter(() => f.service, ["http://localhost:5173"]));
  app.use(errors);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const url = `http://127.0.0.1:${address.port}/api/auth/me`;
    const headers: Record<string, string> = { "Content-Type": "application/json", "X-DND-Client": client.toLowerCase(), Origin: "http://localhost:5173" };
    assert.equal((await fetch(url, { method: "DELETE", headers, body: "{}" })).status, 401);
    if (client === "WEB") {
      headers.Cookie = `dnd_access=${bundle.accessToken}`;
      assert.equal((await fetch(url, { method: "DELETE", headers, body: JSON.stringify({ password: fixturePassword, confirmation: "SUPPRIMER" }) })).status, 403);
      headers["X-CSRF-Token"] = bundle.csrfToken!;
    } else headers.Authorization = `Bearer ${bundle.accessToken}`;
    assert.equal((await fetch(url, { method: "DELETE", headers, body: JSON.stringify({ password: fixturePassword }) })).status, 400);
    assert.equal((await fetch(url, { method: "DELETE", headers, body: JSON.stringify({ password: fixturePassword, confirmation: "SUPPRIMER", userId: randomUUID() }) })).status, 400);
    const response = await fetch(url, { method: "DELETE", headers, body: JSON.stringify({ password: fixturePassword, confirmation: "SUPPRIMER" }) });
    assert.equal(response.status, 204);
    if (client === "WEB") assert.ok(response.headers.getSetCookie().some(c => c.startsWith("dnd_access=;")));
    assert.equal((await fetch(url, { headers })).status, 401);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
