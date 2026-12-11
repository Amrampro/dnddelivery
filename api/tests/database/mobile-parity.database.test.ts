import "dotenv/config";
import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { randomUUID, createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { confirmationFixture } from "../helpers/confirmation-fixture.js";
import { CustomerService } from "../../src/modules/customers/service.js";
import { hashPassword } from "../../src/modules/auth/crypto.js";
import { disconnectDatabase } from "../../src/database/client.js";
import { app } from "../../src/app.js";
import type { Workspace } from "../../src/modules/auth/types.js";

type Credentials = { accessToken: string; refreshToken: string };
type Profile = { user: { id: string; email: string; fullName: string; customerEnabled?: boolean }; organizations: Workspace[]; activeContext: Workspace | null };
type Client = {
  login(email: string, password: string, device: string): Promise<void>;
  api<T>(url: string, options?: RequestInit): Promise<T>;
  switchContext<T>(key: string): Promise<T>;
  deleteAccount(password: string): Promise<void>;
};
function readPaths(w: Workspace): string[] {
  const result = new Set<string>();
  const has = (...permissions: string[]) => permissions.some(p => w.permissions.includes(p));
  const add = (...paths: string[]) => paths.forEach(p => result.add(p));
  if (has("orders.read", "shop.orders.read")) add("/orders?page=1&size=10", "/orders/options");
  if (has("deliveries.self.read", "deliveries.supervise.read", "shop.deliveries.read"))
    add("/deliveries?page=1&size=10", "/deliveries/options", "/deliveries/notifications");
  if (has("deliveries.self.read")) add("/deliveries?history=true&page=1&size=10", "/driver/handovers");
  if (has("deliveries.supervise.read")) add("/deliveries/queue?page=1&size=10");
  if (has("stocks.read", "shop.stocks.read")) add("/stocks?page=1&size=10", "/stocks/options", "/stocks/summary", "/stocks/alerts?page=1&size=10", "/stocks/movements?page=1&size=10",
    "/stock-deposits?page=1&size=10", "/stock-withdrawals?page=1&size=10", "/stock-reservations?page=1&size=10", "/stock-transfers?page=1&size=10", "/inventories?page=1&size=10");
  if (has("stocks.read", "shop.products.read")) add("/products?page=1&size=10");
  for (const [permission, url] of [
    ["company.profile.read", "/company/profile"], ["organization.self.read", "/company/organization/self"],
    ["agencies.read", "/company/agencies?page=1&size=15"], ["employees.read", "/company/employees?page=1&size=15"],
    ["drivers.read", "/company/drivers?page=1&size=15"], ["drivers.self.read", "/driver/profile"],
    ["employees.invite", "/company/staff-invitations?page=1&size=15"], ["organization.audit.read", "/company/organization/history?page=1&size=15"],
    ["shop.profile.read", "/partners/profile"], ["shop.users.read", "/partners/users?page=1&size=15"],
    ["shop.collaborations.read", "/partners/collaborations?page=1&size=15"], ["shop.history.read", "/partners/history?page=1&size=15"],
    ["shop.notifications.read", "/partners/notifications"],
  ]) if (has(permission!) && (permission !== "employees.invite" || w.scope === "COMPANY")) add(url!);
  if (w.scope === "COMPANY" && has("partners.read")) add("/company/partners?page=1&size=15", "/company/partner-requests?page=1&size=15", "/company/partner-invitations?page=1&size=15", "/company/partner-notifications");
  if (w.scope === "COMPANY" && has("subscriptions.read")) add("/company/subscription", "/company/subscription/payments?page=1&size=10");
  if (has("financial.supervise.read", "collections.self.read", "shop.collections.read")) {
    add("/financial-overview?page=1&size=10", "/financial-options", "/financial-obligations?page=1&size=10", "/collections?page=1&size=10");
    if (w.scope !== "SHOP") add("/cash-remittances?page=1&size=10", "/financial-discrepancies?page=1&size=10", "/financial-corrections?page=1&size=10", "/financial-history?page=1&size=10", "/financial-notifications");
  }
  return [...result];
}

test("real mobile transport covers every actor and erases accounts without deleting business history", async t => {
  const url = process.env.TEST_DATABASE_URL;
  assert.ok(url && process.env.NODE_ENV === "test" && process.env.DATABASE_URL === url && /^dnd_delivery\w*_test$/.test(new URL(url).pathname.slice(1)));
  const transport = await import(new URL("../../../mobileapp/src/auth/transport.ts", import.meta.url).href) as {
    createTransport(options: { baseUrl: string; storage: { read(): Promise<Credentials | null>; write(v: Credentials): Promise<void>; remove(): Promise<void> }; fetcher?: typeof fetch }): Client;
  };
  const profileParser = await import(new URL("../../../mobileapp/src/auth/contracts.ts", import.meta.url).href) as { parseProfile(value: unknown): Profile };
  const reports = await import(new URL("../../../shared/reports.ts", import.meta.url).href) as { availableReports(w: Workspace): string[] };
  const f = await confirmationFixture(true);
  const password = `Test-only-${randomUUID()}`, encoded = await hashPassword(password);
  const role = async (code: string) => (await f.db.role.findUniqueOrThrow({ where: { code } })).id;
  const user = async (name: string) => f.db.user.create({ data: { email: `${randomUUID()}@example.invalid`, fullName: name, passwordHash: encoded } });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const baseUrl = `http://127.0.0.1:${address.port}/api`;
  const requests: Array<{ actor: string; method: string; path: string }> = [];
  const results: Array<{ actor: string; path: string; success: boolean; message?: string }> = [];
  const clients: Array<{ actor: string; userId: string; client: Client; credentials: () => Credentials | null }> = [];
  try {
    const mission = await f.fresh("100");
    const product = await f.db.product.create({ data: { shopId: f.shop.id, name: "Audit mobile product", sku: randomUUID() } });
    await f.db.stock.create({ data: { companyId: f.company.id, agencyId: f.agency.id, shopId: f.shop.id, productId: product.id, physicalQuantity: 8 } });
    const actors = [
      { actor: "company_admin", account: f.admin }, { actor: "agency_manager", account: f.manager },
      { actor: "company_courier", account: f.courier }, { actor: "shop_owner", account: f.owner },
    ];
    for (const code of ["courier", "stock_manager", "agency_employee"]) {
      const account = await user(code);
      await f.db.companyMembership.create({ data: { companyId: f.company.id, userId: account.id, roleId: await role("company_member"), ...(code === "courier" ? { organizationRole: "courier" } : {}) } });
      await f.db.agencyMembership.create({ data: { companyId: f.company.id, agencyId: f.agency.id, userId: account.id, roleId: await role(code) } });
      if (code === "courier") await f.db.driverProfile.create({ data: { companyId: f.company.id, userId: account.id, availability: "AVAILABLE" } });
      actors.push({ actor: code, account });
    }
    for (const code of ["shop_manager", "shop_employee"]) {
      const account = await user(code);
      await f.db.shopMembership.create({ data: { shopId: f.shop.id, userId: account.id, roleId: await role(code) } });
      actors.push({ actor: code, account });
    }
    for (const code of ["super_admin", "customer", "unaffiliated"]) {
      const account = await user(code);
      if (code === "super_admin") {
        for (const accountId of [account.id, (await user("platform-replacement")).id])
          await f.db.globalRoleGrant.create({ data: { userId: accountId, roleId: await role("super_admin") } });
      }
      if (code === "customer") {
        await f.db.user.update({ where: { id: account.id }, data: { email: (await f.db.order.findUniqueOrThrow({ where: { id: mission.orderId } })).recipientEmail, customerEnabled: true, emailVerifiedAt: new Date() } }).then(updated => { account.email = updated.email; });
        await f.db.order.update({ where: { id: mission.orderId }, data: { customerUserId: account.id } });
      }
      actors.push({ actor: code, account });
    }
    for (const { actor, account } of actors) {
      await f.db.user.update({ where: { id: account.id }, data: { passwordHash: encoded, phone: "+237699123456" } });
      let credentials: Credentials | null = null;
      const client = transport.createTransport({ baseUrl, fetcher: (async (input, options) => {
        const target = new URL(String(input));
        requests.push({ actor, method: options?.method ?? "GET", path: target.pathname + target.search });
        return fetch(input, options);
      }) as typeof fetch, storage: {
        read: async () => credentials, write: async value => { credentials = value; }, remove: async () => { credentials = null; },
      } });
      await client.login(account.email, password, `Mobile audit ${actor}`);
      const profile = profileParser.parseProfile(await client.api("/auth/me"));
      const choices = profile.organizations.filter(w => w.roleCode === actor && (!w.companyId || w.companyId === f.company.id));
      for (const selected of choices.length ? choices : [null]) {
      const paths = ["/auth/me", "/auth/sessions"];
      if (selected) {
        profileParser.parseProfile(await client.switchContext(selected.key));
        paths.push("/auth/workspace", ...readPaths(selected));
        const kinds = reports.availableReports(selected);
        if (kinds.length) paths.push("/reports/options", ...kinds.map(kind => `/reports/${kind}?preset=today&page=1&size=10`));
      } else assert.ok(["customer", "unaffiliated"].includes(actor), `${actor} has no expected workspace`);
      if (actor === "customer") paths.push("/customers/orders?page=1");
      await t.test(`mobile API reads for ${actor} ${selected?.key ?? "personal"}`, async () => {
        for (const route of paths) {
          try {
            const value = await client.api<unknown>(route);
            assert.ok(value !== undefined, `${actor} ${route} returned an empty response`);
            if (route === "/auth/me") profileParser.parseProfile(value);
            if (route.includes("?page=") && !route.startsWith("/financial-overview")) {
              const page = value as { items: unknown[]; total: number };
              assert.ok(Array.isArray(page.items), `${actor} ${route} must return items`);
              assert.equal(typeof page.total, "number");
            }
            results.push({ actor, path: route, success: true });
          } catch (e) {
            results.push({ actor, path: route, success: false, message: e instanceof Error ? e.message : "Unknown" });
          }
        }
        assert.deepEqual(results.filter(r => r.actor === actor && !r.success), [], `${actor} has a mobile/API mismatch`);
      });
      }
      const token = `ExpoPushToken[audit_${randomUUID().replaceAll("-", "")}]`;
      const registered = await client.api<{ id: string }>("/delivery-devices", { method: "POST", body: JSON.stringify({ token, platform: "android" }) });
      await client.api("/delivery-devices/revoke", { method: "POST", body: JSON.stringify({ id: registered.id }) });
      await client.api("/delivery-devices", { method: "POST", body: JSON.stringify({ token, platform: "android" }) });
      const devices = await client.api<Array<{ id: string; platform: string }>>("/delivery-devices");
      assert.ok(devices.some(d => d.id === registered.id));
      assert.ok(!JSON.stringify(devices).includes(token));
      const previous = clients[clients.length - 1];
      if (previous) {
        const previousDevice = await f.db.userDevice.findFirstOrThrow({ where: { userId: previous.userId } });
        await client.api("/delivery-devices/revoke", { method: "POST", body: JSON.stringify({ id: previousDevice.id }) });
        assert.equal((await f.db.userDevice.findUniqueOrThrow({ where: { id: previousDevice.id } })).revokedAt, null);
        await assert.rejects(client.api("/delivery-devices", { method: "POST", body: JSON.stringify({ token: previousDevice.pushToken, platform: "android" }) }), { code: "DEVICE_IN_USE" });
      }
      if (["customer", "unaffiliated"].includes(actor))
        await assert.rejects(client.api(`/deliveries/${mission.id}/confirmation`));
      if (actor === "customer") {
        const number = (await f.db.order.findUniqueOrThrow({ where: { id: mission.orderId } })).publicNumber;
        await client.api(`/customers/orders/${number}`);
        const otp = await client.api<{ code: string }>(`/customers/orders/${number}/code`, { method: "POST", body: "{}" });
        assert.match(otp.code, /^\d{6}$/);
      }
      clients.push({ actor, userId: account.id, client, credentials: () => credentials });
    }
    for (const { actor, userId, client, credentials } of clients) await t.test(`delete ${actor} from mobile settings`, async () => {
      const before = credentials();
      assert.ok(before);
      const original = await f.db.user.findUniqueOrThrow({ where: { id: userId } });
      const hash = () => createHash("sha256").update(randomUUID()).digest("hex");
      await f.db.accountToken.create({ data: { userId, tokenHash: hash(), purpose: "PASSWORD_RESET", expiresAt: new Date(Date.now() + 600000) } });
      await f.db.customerRegistration.create({ data: { email: original.email, fullName: original.fullName, phone: "+237699123456", tokenHash: hash(), expiresAt: new Date(Date.now() + 600000) } });
      const invite = await f.db.companyInvitation.create({ data: { companyId: f.company.id, email: original.email, fullName: original.fullName, tokenHash: hash(), expiresAt: new Date(Date.now() + 600000), createdById: f.approver.id } });
      const notice = await f.db.notification.create({ data: { companyId: f.company.id, recipientUserId: userId, recipientAddress: original.email,
        channel: "EMAIL", sourceEvent: "ACCOUNT_DELETION_TEST", sourceId: userId, template: "TEST", payload: { email: original.email, name: original.fullName }, dedupeKey: randomUUID(), availableAt: new Date() } });
      await f.db.authEvent.create({ data: { userId, type: "LOGIN_FAILURE", metadata: { attemptedEmail: original.email } } });
      assert.ok(await f.db.userDevice.count({ where: { userId } }));
      await client.deleteAccount(password);
      assert.equal(credentials(), null);
      const deleted = await f.db.user.findUniqueOrThrow({ where: { id: userId } });
      assert.equal(deleted.fullName, "Compte supprimé");
      assert.equal(deleted.phone, null);
      assert.equal(deleted.email, `${userId}@deleted.invalid`);
      assert.ok(deleted.archivedAt);
      assert.equal(await f.db.session.count({ where: { userId } }), 0);
      assert.equal(await f.db.userDevice.count({ where: { userId } }), 0);
      assert.equal(await f.db.accountToken.count({ where: { userId } }), 0);
      assert.equal(await f.db.customerRegistration.count({ where: { email: original.email } }), 0);
      assert.ok((await f.db.companyInvitation.findUniqueOrThrow({ where: { id: invite.id } })).revokedAt);
      const cancelled = await f.db.notification.findUniqueOrThrow({ where: { id: notice.id } });
      assert.equal(cancelled.status, "CANCELLED");
      assert.equal(cancelled.recipientAddress, `${userId}@deleted.invalid`);
      assert.ok(!JSON.stringify(cancelled.payload).includes(original.email));
      assert.ok(!JSON.stringify(await f.db.authEvent.findMany({ where: { userId } })).includes(original.email));
      assert.equal((await fetch(baseUrl + "/auth/me", { headers: { "X-DND-Client": "mobile", Authorization: `Bearer ${before.accessToken}` } })).status, 401);
    });
    const customer = clients.find(c => c.actor === "customer")!;
    const oldEmail = actors.find(a => a.actor === "customer")!.account.email;
    const replacementCustomer = await f.db.user.create({ data: { email: oldEmail, fullName: "New verified account", passwordHash: encoded, customerEnabled: true, emailVerifiedAt: new Date() } });
    const customerService = new CustomerService(f.db, { send: async () => {} }, "http://localhost:5173");
    assert.equal((await customerService.orders(replacementCustomer.id, 1)).total, 0, "A new account cannot inherit the deleted account's orders");
    assert.equal(await f.db.companyMembership.count({ where: { userId: customer.userId, active: true } }), 0);
    assert.ok(await f.db.delivery.findUnique({ where: { id: mission.id } }));
    assert.equal((await f.db.order.findUniqueOrThrow({ where: { id: mission.orderId } })).customerUserId, clients.find(c => c.actor === "customer")!.userId);
  } finally {
    await mkdir("../.local-preserved/mobile-api-contracts", { recursive: true });
    await writeFile("../.local-preserved/mobile-api-contracts/actors.json", JSON.stringify(results, null, 2));
    await writeFile("../.local-preserved/mobile-api-contracts/requests.json", JSON.stringify(requests, null, 2));
    console.log(JSON.stringify({ actorCount: clients.length, apiRequests: requests.length }));
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await Promise.all([f.db.$disconnect(), disconnectDatabase()]);
  }
});
