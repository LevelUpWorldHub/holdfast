export type PlanId = "free" | "pro" | "enterprise";
export type SubscriptionStatus = "active" | "trialing" | "past_due" | "canceled" | "unpaid" | "incomplete";
export type BillingMode = "dryrun" | "live";

export interface PlanDefinition {
  id: PlanId;
  name: string;
  tagline: string;
  monthlyPriceCents: number; // per plant for pro, flat for enterprise/free
  perPlant: boolean;
  maxPlants: number | null; // null = unlimited
  liveGateway: boolean;
  cloudAuditRetention: boolean;
  r3DualOperator: boolean;
  complianceExport: boolean;
  features: string[];
}

export const PLANS: Record<PlanId, PlanDefinition> = {
  free: {
    id: "free",
    name: "Free Demo",
    tagline: "Evaluate the deterministic twin and 5-step safety loop.",
    monthlyPriceCents: 0,
    perPlant: false,
    maxPlants: 1,
    liveGateway: false,
    cloudAuditRetention: true,
    r3DualOperator: false,
    complianceExport: false,
    features: [
      "1 sandbox plant (offline deterministic twin)",
      "15-minute dry-run physics trajectory preview",
      "R1-R4 safety class enforcement & ESTOP refusal",
      "Local + up to 50 cloud hash-chained audit receipts",
    ],
  },
  pro: {
    id: "pro",
    name: "Pro",
    tagline: "Production one-handed control for chiller & cold-storage plants.",
    monthlyPriceCents: 4900, // $49/mo per plant
    perPlant: true,
    maxPlants: 10,
    liveGateway: true,
    cloudAuditRetention: true,
    r3DualOperator: true,
    complianceExport: false,
    features: [
      "$49/mo per active plant seat (1 to 10 plants)",
      "Live FastAPI gateway & PLC/SCADA connection",
      "Unlimited Neon-backed hash-chained audit history",
      "R3 dual-operator two-person approval workflow",
      "Per-plant usage telemetry & priority support",
    ],
  },
  enterprise: {
    id: "enterprise",
    name: "Enterprise",
    tagline: "Multi-site industrial fleets with unlimited plants & compliance.",
    monthlyPriceCents: 29900, // $299/mo flat unlimited
    perPlant: false,
    maxPlants: null,
    liveGateway: true,
    cloudAuditRetention: true,
    r3DualOperator: true,
    complianceExport: true,
    features: [
      "Unlimited plants across all sites ($299/mo flat)",
      "Custom OPC-UA, Modbus TCP & Sparkplug B adapters",
      "Append-only OSHA/FDA audit export & chain proofs",
      "Dedicated onboarding, SLA & custom safety interlocks",
    ],
  },
};

export interface SubscriptionRecord {
  plan: PlanId;
  status: SubscriptionStatus;
  billing_mode: BillingMode;
  is_test: boolean;
  plant_seats: number;
  unit_amount_cents: number;
  mrr_cents: number;
}

export interface Entitlements {
  effectivePlan: PlanId;
  isPaidActive: boolean;
  maxPlants: number; // Infinity for enterprise
  liveGateway: boolean;
  r3DualOperator: boolean;
  complianceExport: boolean;
  maxAuditReceipts: number; // Infinity for paid
}

export function isActiveSubscriptionStatus(status: string | null | undefined): boolean {
  return status === "active" || status === "trialing";
}

export function computePlanMrrCents(plan: PlanId, plantSeats = 1): { unitAmountCents: number; mrrCents: number; seats: number } {
  const safeSeats = Math.max(1, Math.min(100, Math.floor(plantSeats || 1)));
  if (plan === "pro") {
    return {
      unitAmountCents: PLANS.pro.monthlyPriceCents,
      mrrCents: PLANS.pro.monthlyPriceCents * safeSeats,
      seats: safeSeats,
    };
  }
  if (plan === "enterprise") {
    return {
      unitAmountCents: PLANS.enterprise.monthlyPriceCents,
      mrrCents: PLANS.enterprise.monthlyPriceCents,
      seats: safeSeats,
    };
  }
  return { unitAmountCents: 0, mrrCents: 0, seats: 1 };
}

export function getEntitlements(sub: Pick<SubscriptionRecord, "plan" | "status" | "plant_seats"> | null | undefined): Entitlements {
  if (!sub || !isActiveSubscriptionStatus(sub.status) || sub.plan === "free") {
    return {
      effectivePlan: "free",
      isPaidActive: false,
      maxPlants: 1,
      liveGateway: false,
      r3DualOperator: false,
      complianceExport: false,
      maxAuditReceipts: 50,
    };
  }
  if (sub.plan === "pro") {
    return {
      effectivePlan: "pro",
      isPaidActive: true,
      maxPlants: Math.max(1, sub.plant_seats || 1),
      liveGateway: true,
      r3DualOperator: true,
      complianceExport: false,
      maxAuditReceipts: Infinity,
    };
  }
  return {
    effectivePlan: "enterprise",
    isPaidActive: true,
    maxPlants: Infinity,
    liveGateway: true,
    r3DualOperator: true,
    complianceExport: true,
    maxAuditReceipts: Infinity,
  };
}

export interface MrrSummary {
  totalMrrCents: number;
  liveMrrCents: number;
  testMrrCents: number;
  activePaidSubscribers: number;
  activeLiveSubscribers: number;
  activeTestSubscribers: number;
  byPlan: { free: number; pro: number; enterprise: number };
}

export function computeMrrMetrics(rows: Array<Pick<SubscriptionRecord, "plan" | "status" | "is_test" | "billing_mode" | "plant_seats" | "mrr_cents">>): MrrSummary {
  const summary: MrrSummary = {
    totalMrrCents: 0,
    liveMrrCents: 0,
    testMrrCents: 0,
    activePaidSubscribers: 0,
    activeLiveSubscribers: 0,
    activeTestSubscribers: 0,
    byPlan: { free: 0, pro: 0, enterprise: 0 },
  };

  for (const row of rows) {
    const active = isActiveSubscriptionStatus(row.status);
    if (!active) {
      summary.byPlan.free += 1;
      continue;
    }
    summary.byPlan[row.plan] = (summary.byPlan[row.plan] ?? 0) + 1;
    if (row.plan === "free") continue;

    const computed = row.mrr_cents > 0 ? row.mrr_cents : computePlanMrrCents(row.plan, row.plant_seats).mrrCents;
    const isTest = row.is_test || row.billing_mode === "dryrun";

    summary.totalMrrCents += computed;
    summary.activePaidSubscribers += 1;
    if (isTest) {
      summary.testMrrCents += computed;
      summary.activeTestSubscribers += 1;
    } else {
      summary.liveMrrCents += computed;
      summary.activeLiveSubscribers += 1;
    }
  }

  return summary;
}
