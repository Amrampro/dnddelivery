import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import * as delivery from "../src/modules/deliveries/validation.js";
import * as finance from "../src/modules/collections/validation.js";

type Request = { path: string; body: Record<string, unknown> };
test("every mobile logistics command satisfies the API's actual input schema", async () => {
  const actions = await import(new URL("../../shared/delivery-actions.ts", import.meta.url).href) as {
    deliveryActionDefinitions: Record<string, unknown>;
    deliveryActionRequest(m: unknown, code: string, values: unknown, key: string, h?: unknown): Request;
  };
  const id = randomUUID(), legId = randomUUID(), incidentId = randomUUID();
  const mission = { id, version: 8, order: { agencyId: randomUUID() }, incidents: [{ id: incidentId, version: 3, status: "OPEN" }], legs: [{ id: legId, version: 4 }] };
  const handover = { id: randomUUID(), deliveryId: id, deliveryVersion: 8, version: 2 };
  const values = { reason: "Motif de recette", courierId: randomUUID(), agencyId: randomUUID(), kind: "ABSENT", condition: "GOOD", blocking: true, restock: false, incidentId, decision: "RETRY" };
  for (const code of Object.keys(actions.deliveryActionDefinitions)) {
    const key = code.startsWith("TRANSFER_") && code !== "TRANSFER_CREATE" ? `${code}:${legId}` : code === "HANDOVER_CANCEL" ? `${code}:${handover.id}` : code;
    const request = actions.deliveryActionRequest(mission, key, values, randomUUID(), handover);
    let schema: z.ZodType;
    if (code === "HANDOVER_ACCEPT") schema = delivery.handover.extend({ deliveryId: z.uuid() });
    else if (["ASSIGN", "REASSIGN"].includes(code)) schema = delivery.assign;
    else if (["DEPARTED", "ARRIVED_AGENCY", "FINAL_DISTRIBUTION", "ARRIVED", "RETURN_STARTED", "RETURN_ARRIVED"].includes(code)) schema = delivery.progress;
    else if (code.startsWith("ATTEMPT_")) schema = delivery.attempt;
    else if (code === "INCIDENT") schema = delivery.incident;
    else if (code === "RESOLVE_INCIDENT") schema = delivery.resolution;
    else if (code === "TRANSFER_CREATE") schema = delivery.transfer;
    else if (["TRANSFER_RECEIVE", "TRANSFER_RETURN_ORIGIN"].includes(code)) schema = delivery.receive.extend({ legVersion: z.number().int().positive() });
    else if (["TRANSFER_DISPATCH", "TRANSFER_CANCEL"].includes(code)) schema = delivery.action.extend({ legVersion: z.number().int().positive() });
    else if (["AGENCY_RECEIVE", "RETURN_RECEIVE"].includes(code)) schema = delivery.receive;
    else if (code === "RETURN_REQUEST") schema = delivery.returnRequest;
    else {
      assert.ok(["HANDOVER_CANCEL", "PREPARE", "PICKUP", "RETRY", "RESTOCK", "RETURN_SHOP", "CANCEL"].includes(code), `Uncovered logistics command ${code}`);
      schema = delivery.action;
    }
    assert.ok(schema.safeParse(JSON.parse(JSON.stringify(request.body))).success, `${code} ${request.path} ${JSON.stringify(schema.safeParse(request.body))}`);
  }
});

test("every mobile financial command satisfies the API's actual input schema", async () => {
  const actions = await import(new URL("../../shared/finance-actions.ts", import.meta.url).href) as {
    financeActionTitles: Record<string, string>;
    initialFinanceValues(target: unknown): Record<string, unknown>;
    financeRequest(target: unknown, values: unknown, key: string): Request;
  };
  const agencyId = randomUUID(), entryId = randomUUID(), receiptId = randomUUID();
  const schemas: Record<string, z.ZodType> = { DECLARE: finance.declaration, REMIT: finance.remittance, DECIDE: finance.decision,
    CORRECT: finance.correction, EXPECTED: finance.correction, EXCEPTION: finance.correction, RECEIPT: finance.correction,
    APPROVE: finance.correctionDecision, REPORT: finance.discrepancy, RESOLVE: finance.resolution };
  for (const code of Object.keys(actions.financeActionTitles)) {
    const entry = { id: entryId, agencyId, currency: "XAF", available: "10", gross: "10", legacy: false, blocked: false };
    const target = { code, agencyId, currency: "XAF", entry, entries: [entry],
      obligation: { remaining: "10", expected: "10", currency: "XAF", mission: { id: randomUUID(), version: 8 } },
      remittance: { id: randomUUID(), version: 2, currency: "XAF", items: [{ id: receiptId, declaredAmount: "10", effectiveConfirmed: "10" }] },
      correction: { id: randomUUID(), version: 2 }, discrepancy: { id: randomUUID(), version: 3, status: "REVIEW" }, receiptItemId: receiptId };
    const values = { ...actions.initialFinanceValues(target), amount: "1.0000", reason: "Recette hors plateforme", acknowledged: true,
      currency: "XAF", kind: code === "REPORT" ? "OTHER" : "COLLECTION", ...(code === "REMIT" ? { lines: { [entryId]: "1" } } : {}) };
    const request = actions.financeRequest(target, values, randomUUID());
    assert.ok(schemas[code], `Uncovered financial command ${code}`);
    assert.ok(schemas[code]!.safeParse(JSON.parse(JSON.stringify(request.body))).success, `${code} ${request.path} ${JSON.stringify(schemas[code]!.safeParse(request.body))}`);
  }
});
