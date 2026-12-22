// HoloulEnergy KSA — compare-panels Edge Function
//
// Runs the EXISTING compute-quote engine once per available panel, for both
// offer scopes ("materials" = توريد فقط, "turnkey" = توريد وتركيب), with the
// exact same inputs the rep has on screen (HP, string/inverter adjustments,
// discount tier, special discount). It contains NO pricing logic of its own,
// so the numbers always match what the calculator would quote.
//
// STAFF ONLY (customers/guests are rejected with 401):
// - Rep session token (`token`)  -> validated by compute-quote's own checkRepToken
//   (via its `rep-config` action). Sees sell prices only (no cost, no margin).
// - Admin session token (`adminToken`) -> validated by compute-quote's `admin-view`.
//   Sees cost basis, profit and margin % unless `showCosts` is false.
// - No valid token -> 401, before any pricing work is done.

import { createClient } from "npm:@supabase/supabase-js@2";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
}

// Same presets as the "نوع العرض" buttons in the calculator (08-wiring.js).
export const SCOPE_TOGGLES: Record<string, Record<string, boolean>> = {
  materials: { panel: true, inverter: true, ip65: false, combiner: true, cables: true, mc4: true,
    structure: false, concrete: false, earth: false, reactor: false, civilworks: false, elecworks: false, supply: false },
  turnkey: { panel: true, inverter: true, ip65: true, combiner: true, cables: true, mc4: true,
    structure: true, concrete: true, earth: false, reactor: false, civilworks: true, elecworks: true, supply: true },
};

// "current" = البنود المفعّلة حاليًا على شاشة المندوب (state.toggles) — تُمرَّر كما هي للمحرّك،
// فتطابق المقارنة السعر الظاهر في الحاسبة بالضبط لكل لوح. (توريد فقط / توريد وتركيب تبقى كاختصارات جاهزة.)
const SCOPE_CURRENT = "current";

const MAX_PANELS = 20;

type CallEngine = (action: string, payload: any) => Promise<{ status: number; data: any }>;

function scopeSummary(q: any, admin: boolean) {
  const net = q.netAfterManual;
  const out: any = {
    net,                       // السعر قبل الضريبة
    vat: q.vat,
    final: q.finalTotal,       // الإجمالي شامل الضريبة
    perKw: q.calcKW ? q.finalTotal / q.calcKW : null,
  };
  if (admin) {
    out.cost = q.totalCost;    // التكلفة (قبل الضريبة)
    out.profit = q.profit;     // الهامش بالريال (السعر قبل الضريبة − التكلفة)
    out.profitPct = q.profitPct;
  }
  return out;
}

export interface CompareAuth { adminToken?: string; repToken?: string; showCosts?: boolean }

const UNAUTH = { status: 401, body: { error: "هذه الخاصية لموظفي الشركة فقط — الرجاء تسجيل الدخول" } };

// البيانات الفنية لكل لوح (كفاءة / معامل حرارة / تدهور سنوي) من إعدادات الألواح — للعرض فقط، مفيش أي حساب سعر هنا.
export type GetPanels = () => Promise<any[]>;
function numOrNull(x: any): number | null { const n = Number(x); return x === "" || x == null || !isFinite(n) ? null : n; }
function techOf(p: any) {
  if (!p) return null;
  return {
    effPct: numOrNull(p.effPct),
    tempCoefPmax: numOrNull(p.tempCoefPmax),
    annualDegPct: numOrNull(p.annualDegPct),
    firstYearDegPct: numOrNull(p.firstYearDegPct),
  };
}

export async function buildComparison(callEngine: CallEngine, input: any, auth: CompareAuth, getPanels?: GetPanels) {
  // 0) AUTH GATE — nothing is computed for anyone who is not company staff.
  let admin = false;
  const baseInput = { ...input, toggles: SCOPE_TOGGLES.materials };
  const scopeMap: Record<string, Record<string, boolean>> = {
    [SCOPE_CURRENT]: { ...((input && input.toggles) || {}) },
    ...SCOPE_TOGGLES,
  };
  const enabled = Object.keys(scopeMap[SCOPE_CURRENT]).filter((k) => scopeMap[SCOPE_CURRENT][k]);
  if (auth.adminToken) {
    const a = await callEngine("admin-view", { adminToken: auth.adminToken, input: baseInput });
    if (a.status !== 200) return UNAUTH;
    admin = auth.showCosts !== false; // admin may still ask for a cost-free view
  } else if (auth.repToken) {
    const r = await callEngine("rep-config", { token: auth.repToken });
    if (r.status !== 200) return UNAUTH;
  } else {
    return UNAUTH;
  }
  const adminToken = auth.adminToken;

  // 1) available panels = same list the calculator dropdown shows (visible + priced)
  const base = await callEngine("quote", { input: baseInput });
  if (base.status !== 200) return { status: base.status, body: { error: base.data?.error || "engine error" } };
  const options: any[] = (base.data.panelOptions || []).slice(0, MAX_PANELS);

  // 2) each panel x each scope through the real engine — كلها في طلب واحد (quote-batch)
  // عشان ما نعديش حد Supabase لعدد النداءات بين الدوال مهما زاد عدد الألواح.
  const jobs: { opt: any; scope: string; inp: any }[] = [];
  for (const opt of options) {
    for (const scope of Object.keys(scopeMap)) {
      jobs.push({ opt, scope, inp: { ...input, panelIdx: opt.idx, toggles: scopeMap[scope] } });
    }
  }
  const batch = await callEngine("quote-batch", { ...(admin ? { adminToken } : {}), inputs: jobs.map((j) => j.inp) });
  if (batch.status === 401) return UNAUTH;
  if (batch.status !== 200) return { status: batch.status, body: { error: batch.data?.error || "engine error" } };

  const rows: Record<number, any> = {};
  for (let i = 0; i < jobs.length; i++) {
    const { opt, scope } = jobs[i];
    const q = batch.data?.results?.[i]?.quote;
    if (!q) continue; // skip a panel the engine can't price
    const row = rows[opt.idx] || (rows[opt.idx] = {
      idx: opt.idx, brand: opt.brand, power: opt.power,
      totalPanels: q.totalPanels, panelsPerString: q.panelsPerString, arrays: q.arrays,
      calcKW: q.calcKW, Voc: q.Voc, Vimp: q.Vimp, Isc: q.Isc, Iimp: q.Iimp,
      combinerInputs: Array.isArray(q.combiner) ? q.combiner[0] : null, // size only — never the box cost
      invKW: q.invKW, invBrand: q.invBrandName,
      warning: q.inverterOversizeWarning ? q.inverterOversizeWarning.message : null,
      scopes: {},
    });
    row.scopes[scope] = scopeSummary(q, admin);
  }

  // أرقام فنية للمقارنة (لو القراءة فشلت المقارنة تكمل عادي من غيرها)
  if (getPanels) {
    try {
      const allPanels = await getPanels();
      for (const r of Object.values(rows) as any[]) r.tech = techOf(allPanels[r.idx]);
    } catch { /* optional */ }
  }

  const list = Object.values(rows).filter((r: any) => r.scopes.materials && r.scopes.turnkey && r.scopes[SCOPE_CURRENT]);
  return { status: 200, body: { admin, hp: input.hp, invKW: list[0]?.invKW ?? null, enabled, panels: list } };
}

if (import.meta.main !== false && typeof Deno !== "undefined") {
  Deno.serve(async (req: Request) => {
    if (req.method === "OPTIONS") return new Response("ok", { headers: CORS_HEADERS });
    if (req.method !== "POST") return json({ error: "POST only" }, 405);

    let body: any;
    try { body = await req.json(); } catch { return json({ error: "invalid JSON body" }, 400); }
    if (!body.input || typeof body.input !== "object") return json({ error: "input required" }, 400);

    const url = Deno.env.get("SUPABASE_URL")! + "/functions/v1/compute-quote";
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "Authorization": req.headers.get("authorization") || "",
      "apikey": req.headers.get("apikey") || "",
    };
    const callEngine: CallEngine = async (action, payload) => {
      const res = await fetch(url, { method: "POST", headers, body: JSON.stringify({ action, ...payload }) });
      let data: any = null;
      try { data = await res.json(); } catch { /* keep null */ }
      return { status: res.status, data };
    };

    const getPanels: GetPanels = async () => {
      const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
      const { data, error } = await sb.from("pricing_config").select("data").eq("id", 1).single();
      if (error) throw error;
      return Array.isArray(data?.data?.panels) ? data.data.panels : [];
    };

    try {
      const out = await buildComparison(callEngine, body.input, {
        adminToken: body.adminToken || undefined,
        repToken: body.token || undefined,
        showCosts: body.showCosts,
      }, getPanels);
      return json(out.body, out.status);
    } catch (e) {
      return json({ error: (e as Error).message || "compare failed" }, 500);
    }
  });
}
