import { Prisma, type PrismaClient } from "../../generated/prisma/client.js";
import { serializable } from "../../database/transaction.js";
import { authorizationStore } from "../../repositories/authorization.repository.js";
import { loadWorkspaces, loadUnavailableOrganizations } from "./workspaces.js";
import { AuthError } from "./errors.js";
import type { AuthStore, NewSession, ResetToken } from "./types.js";
export function prismaAuthStore(
  db: PrismaClient | Prisma.TransactionClient,
): AuthStore {
  const store: AuthStore = {
    transaction: async (work) => {
      if (!("$transaction" in db)) return work(store);
      return serializable(db as PrismaClient, (tx) =>
        work(prismaAuthStore(tx)),
      );
    },
    findUserByEmail: (email) => db.user.findUnique({ where: { email } }),
    findUserById: (id) => db.user.findUnique({ where: { id } }),
    lockUser: async (id) => {
      await db.$queryRaw`SELECT id FROM \`User\` WHERE id = ${id} FOR UPDATE`;
      return db.user.findUnique({ where: { id } });
    },
    findSession: (id) => db.session.findUnique({ where: { id } }),
    lockSession: async (id) => {
      await db.$queryRaw`SELECT id FROM \`Session\` WHERE id = ${id} FOR UPDATE`;
      return db.session.findUnique({ where: { id } });
    },
    findRefresh: (refreshTokenHash) =>
      db.session.findUnique({ where: { refreshTokenHash } }),
    lockRefresh: async (hash) => {
      await db.$queryRaw`SELECT id FROM \`Session\` WHERE refreshTokenHash = ${hash} FOR UPDATE`;
      return db.session.findUnique({ where: { refreshTokenHash: hash } });
    },
    createSession: async (data: NewSession) =>
      db.session.create({
        data: {
          ...data,
          activeContext:
            data.activeContext == null
              ? Prisma.DbNull
              : (data.activeContext as Prisma.InputJsonValue),
        },
      }),
    replaceSession: async (id, nextId, now) => {
      await db.session.update({
        where: { id },
        data: { revokedAt: now, replacedById: nextId },
      });
    },
    revokeFamily: async (familyId, now) => {
      await db.session.updateMany({
        where: { familyId, revokedAt: null },
        data: { revokedAt: now },
      });
    },
    revokeUser: async (userId, now) => {
      await db.session.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: now },
      });
    },
    listSessions: (userId, now) =>
      db.session.findMany({
        where: { userId, revokedAt: null, expiresAt: { gt: now } },
        orderBy: { createdAt: "desc" },
      }),
    setContext: async (id, key) => {
      await db.session.update({
        where: { id },
        data: { activeContext: { key }, lastSeenAt: new Date() },
      });
    },
    updateProfile: async (id, data) => {
      await db.user.update({ where: { id }, data });
    },
    setPassword: async (id, passwordHash) => {
      await db.user.update({ where: { id }, data: { passwordHash } });
    },
    deleteAccount: async (id, passwordHash, now) => {
      // Called only inside AuthService's serializable, user-locked transaction.
      const user = await db.user.findUniqueOrThrow({ where: { id } });
      const managerRole = {
        rolePermission_roleRecords: { some: { permission: { code: "platform.manage" } } },
      };
      const manager = await db.globalRoleGrant.findFirst({
        where: { userId: id, active: true, role: managerRole },
      });
      if (manager) {
        await db.$queryRaw`SELECT id FROM Role WHERE scope='GLOBAL' ORDER BY id FOR UPDATE`;
        const replacement = await db.globalRoleGrant.findFirst({
          where: { userId: { not: id }, active: true, role: { AND: [managerRole,
            { rolePermission_roleRecords: { some: { permission: { code: "workspace.access" } } } },
          ] },
            user: { status: "ACTIVE", archivedAt: null } },
        });
        if (!replacement) throw new AuthError(409, "LAST_PLATFORM_ADMIN",
          "Désignez d’abord un autre administrateur global actif pour conserver la gestion de la plateforme.");
      }
      const email = `${id}@deleted.invalid`;
      await db.globalRoleGrant.updateMany({ where: { userId: id }, data: { active: false } });
      await db.agencyMembership.updateMany({ where: { userId: id }, data: { active: false } });
      await db.companyMembership.updateMany({ where: { userId: id }, data: { active: false, employmentStatus: "INACTIVE", version: { increment: 1 } } });
      await db.shopMembership.updateMany({ where: { userId: id }, data: { active: false } });
      await db.driverProfile.updateMany({ where: { userId: id }, data: {
        status: "INACTIVE", availability: "UNAVAILABLE", availabilityChangedAt: now,
        employeeNumber: null, transport: null, notes: null, version: { increment: 1 },
      } });
      await db.userDevice.deleteMany({ where: { userId: id } });
      await db.accountToken.deleteMany({ where: { userId: id } });
      await db.session.updateMany({ where: { userId: id }, data: { replacedById: null } });
      await db.session.deleteMany({ where: { userId: id } });
      await db.customerRegistration.deleteMany({ where: { email: user.email } });
      await db.companyInvitation.updateMany({ where: { email: user.email, acceptedAt: null }, data: { revokedAt: now } });
      await db.shopInvitation.updateMany({ where: { email: user.email, acceptedAt: null }, data: { revokedAt: now } });
      await db.companyInvitation.updateMany({ where: { email: user.email }, data: { email, fullName: "Compte supprimé" } });
      await db.shopInvitation.updateMany({ where: { email: user.email }, data: { email, fullName: "Compte supprimé", payload: {} } });
      const notices = { OR: [{ recipientUserId: id }, { recipientAddress: user.email }] };
      await db.notification.updateMany({ where: { ...notices, status: { in: ["PENDING", "FAILED", "PROCESSING"] } },
        data: { status: "CANCELLED", lockedAt: null, lockedBy: null } });
      await db.notification.updateMany({ where: notices,
        data: { recipientAddress: email, payload: { accountDeleted: true }, lastError: null } });
      await db.$executeRaw`UPDATE AuthEvent SET metadata=JSON_REMOVE(metadata,'$.attemptedEmail'), ipHash=NULL WHERE userId=${id}`;
      // Keep stable foreign keys for deliveries and immutable financial records.
      // Personal profile data and authentication capabilities are erased.
      await db.user.update({ where: { id }, data: { email, fullName: "Compte supprimé", phone: null,
        passwordHash, status: "DISABLED", archivedAt: now, emailVerifiedAt: null, customerEnabled: false } });
    },
    createReset: async (data: ResetToken) => {
      await db.accountToken.create({
        data: { ...data, purpose: "PASSWORD_RESET" },
      });
    },
    lockReset: async (hash) => {
      await db.$queryRaw`SELECT id FROM \`AccountToken\` WHERE tokenHash = ${hash} AND purpose = 'PASSWORD_RESET' FOR UPDATE`;
      return db.accountToken.findFirst({
        where: { tokenHash: hash, purpose: "PASSWORD_RESET" },
      });
    },
    consumeResets: async (userId, now) => {
      await db.accountToken.updateMany({
        where: { userId, purpose: "PASSWORD_RESET", usedAt: null },
        data: { usedAt: now },
      });
    },
    event: async (userId, type, metadata) => {
      await db.authEvent.create({ data: { userId, type, metadata } });
    },
    workspaces: (userId) => loadWorkspaces(db, userId),
    unavailableOrganizations: (userId) => loadUnavailableOrganizations(db, userId),
    authorization: () => authorizationStore(db),
  };
  return store;
}
