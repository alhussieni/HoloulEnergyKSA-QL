// HoloulEnergy — brokers-api Edge Function (الوسطاء والبروكرز + تواريخ العملاء)
// Actions:
//   brokers-list | brokers-save | brokers-delete   -> أدمن فقط (فيها نسب عمولة)
//   brokers-customer-dates                          -> أدمن أو مندوب (المندوب: عملاؤه فقط) — بيرجّع created_at لقائمة العملاء (والأدمن كمان: الوسيط المرتبط بكل عميل)
//   brokers-customer-link | brokers-set-customer    -> أدمن فقط — قراءة/ربط العميل بالوسيط اللي جابه (customers.broker_id)
//   brokers-leaderboard                             -> أدمن فقط — تقييم وترتيب الوسطاء (نتائج فعلية + فرص مفتوحة + تحويل + قدرة شرائية + فئة معارف)
// بيتحقق من نفس توكنات الجلسة اللي بتصدرها compute-quote (HMAC / SESSION_SECRET). مفيش تعديل على crm-api.
import { createClient } from "npm:@supabase/supabase-js@2";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
}
function b64urlToString(s: string): string {
  s = s.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  return atob(s);
}
function b64urlFromBytes(bytes: Uint8Array): string {
  let bin = "";
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
async function hmacSign(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64urlFromBytes(new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data))));
}
function sessionSecret(): string {
  const s = Deno.env.get("SESSION_SECRET");
  if (!s) throw new Error("SESSION_SECRET is not configured for this project");
  return s;
}
async function readToken(token: string | undefined): Promise<{ sub: string; ver: number; exp: number } | null> {
  if (!token || token.split(".").length !== 2) return null;
  const [payloadB64, sig] = token.split(".");
  if ((await hmacSign(sessionSecret(), payloadB64)) !== sig) return null;
  try {
    const payload = JSON.parse(b64urlToString(payloadB64));
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch { return null; }
}

const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

async function checkAdminToken(token: string | undefined): Promise<boolean> {
  const payload = await readToken(token);
  if (!payload || payload.sub !== "admin") return false;
  const { data, error } = await supabase.from("admin_secret").select("session_version").eq("id", 1).single();
  if (error || !data) return false;
  return payload.ver === data.session_version;
}
async function checkRepToken(token: string | undefined): Promise<string | null> {
  const payload = await readToken(token);
  if (!payload || !payload.sub.startsWith("rep:")) return null;
  const username = payload.sub.slice(4);
  const { data, error } = await supabase.from("reps").select("username, active, session_version").eq("username", username).single();
  if (error || !data || !data.active || payload.ver !== data.session_version) return null;
  return data.username;
}
async function logAudit(actionType: string, entityId: number | null, label: string | null, oldValue: unknown, newValue: unknown, entityType = "broker") {
  try {
    await supabase.from("audit_log").insert({
      actor: "admin", actor_role: "admin", action_type: actionType, entity_type: entityType,
      entity_id: entityId, entity_label: label, old_value: oldValue ?? null, new_value: newValue ?? null,
    });
  } catch { /* logging must never break the action */ }
}

function phoneKey(raw: string) {
  let digits = (raw || "").replace(/\D/g, "");
  if (digits.startsWith("00966")) digits = digits.slice(5);
  else if (digits.startsWith("966") && digits.length > 9) digits = digits.slice(3);
  if (digits.length === 9) digits = "0" + digits;
  return digits;
}

const TIER_SCORE: Record<string, number> = { large: 100, medium: 60, small: 30 };   // فئة معارف الوسيط
const POWER_SCORE: Record<string, number> = { high: 100, medium: 60, low: 30 };    // القدرة الشرائية لمعارفه
const DEFAULT_WEIGHTS = { results: 35, pipeline: 15, conversion: 10, power: 20, network: 20 }; // المجموع 100
const DEFAULT_OPEN_PROB = 30; // لو الصفقة المفتوحة مفيهاش نسبة احتمال

function pickWeights(raw: any) {
  const w: Record<string, number> = { ...DEFAULT_WEIGHTS };
  if (raw && typeof raw === "object") {
    for (const k of Object.keys(w)) {
      const n = Number(raw[k]);
      if (isFinite(n) && n >= 0 && n <= 100) w[k] = n;
    }
  }
  const sum = Object.values(w).reduce((a, b) => a + b, 0);
  if (sum <= 0) return { ...DEFAULT_WEIGHTS };
  for (const k of Object.keys(w)) w[k] = Math.round((w[k] / sum) * 1000) / 10; // تطبيع لـ 100
  return w;
}
const round1 = (n: number) => Math.round(n * 10) / 10;
function gradeOf(score: number) { return score >= 70 ? "A" : score >= 45 ? "B" : "C"; }

async function buildLeaderboard(rawWeights: any) {
  const weights = pickWeights(rawWeights);
  const { data: brokers, error: be } = await supabase.from("brokers").select("*").limit(2000);
  if (be) throw be;
  const { data: custs, error: ce } = await supabase.from("customers")
    .select("id, name, phone, status, broker_id, created_at").not("broker_id", "is", null).is("merged_into_id", null).limit(10000);
  if (ce) throw ce;
  const custIds = (custs || []).map((c: any) => c.id);
  const projByCust: Record<number, number> = {};
  const projIdsByCust: Record<number, number[]> = {};
  const oppByCust: Record<number, { open: number; weighted: number; openCount: number; won: boolean }> = {};
  const paidByProject: Record<number, number> = {};
  if (custIds.length) {
    const { data: projs, error: pe } = await supabase.from("projects").select("id, customer_id, contract_value").in("customer_id", custIds);
    if (pe) throw pe;
    for (const p of projs || []) {
      projByCust[p.customer_id] = (projByCust[p.customer_id] || 0) + Number(p.contract_value || 0);
      (projIdsByCust[p.customer_id] ||= []).push(p.id);
    }
    const projIds = (projs || []).map((p: any) => p.id);
    if (projIds.length) {
      const { data: pays, error: ye } = await supabase.from("payments").select("project_id, amount").in("project_id", projIds);
      if (ye) throw ye;
      for (const y of pays || []) paidByProject[y.project_id] = (paidByProject[y.project_id] || 0) + Number(y.amount || 0);
    }
    const { data: opps, error: oe } = await supabase.from("opportunities").select("customer_id, stage, estimated_value, probability").in("customer_id", custIds);
    if (oe) throw oe;
    for (const o of opps || []) {
      const r = (oppByCust[o.customer_id] ||= { open: 0, weighted: 0, openCount: 0, won: false });
      if (o.stage === "won") r.won = true;
      else if (o.stage !== "lost") {
        const v = Number(o.estimated_value || 0);
        const pr = o.probability == null ? DEFAULT_OPEN_PROB : Number(o.probability);
        r.open += v; r.weighted += v * (pr / 100); r.openCount += 1;
      }
    }
  }
  const byBroker: Record<number, any> = {};
  for (const b of brokers || []) {
    byBroker[b.id] = { ...b, customers_count: 0, won_customers: 0, realized_value: 0, collected: 0, open_pipeline: 0, weighted_pipeline: 0, customers: [] };
  }
  for (const c of custs || []) {
    const b = byBroker[c.broker_id]; if (!b) continue;
    const realized = projByCust[c.id] || 0;
    const collected = (projIdsByCust[c.id] || []).reduce((a, id) => a + (paidByProject[id] || 0), 0);
    const o = oppByCust[c.id] || { open: 0, weighted: 0, openCount: 0, won: false };
    const won = realized > 0 || o.won || c.status === "won";
    b.customers_count++; if (won) b.won_customers++;
    b.realized_value += realized; b.collected += collected;
    b.open_pipeline += o.open; b.weighted_pipeline += o.weighted;
    b.customers.push({ id: c.id, name: c.name, phone: c.phone, status: c.status, won, realized_value: realized, collected, open_value: o.open, open_count: o.openCount });
  }
  const list: any[] = Object.values(byBroker);
  const maxRealized = Math.max(0, ...list.map((b) => b.realized_value));
  const maxWeighted = Math.max(0, ...list.map((b) => b.weighted_pipeline));
  for (const b of list) {
    const s = {
      results: maxRealized > 0 ? (b.realized_value / maxRealized) * 100 : 0,
      pipeline: maxWeighted > 0 ? (b.weighted_pipeline / maxWeighted) * 100 : 0,
      conversion: b.customers_count > 0 ? (b.won_customers / b.customers_count) * 100 : 0,
      power: POWER_SCORE[b.purchasing_power] ?? 0,
      network: TIER_SCORE[b.network_tier] ?? 0,
    };
    const total = (s.results * weights.results + s.pipeline * weights.pipeline + s.conversion * weights.conversion + s.power * weights.power + s.network * weights.network) / 100;
    b.scores = Object.fromEntries(Object.entries(s).map(([k, v]) => [k, round1(v as number)]));
    b.score = round1(total);
    b.grade = gradeOf(total);
    b.conversion_pct = b.customers_count ? round1((b.won_customers / b.customers_count) * 100) : null;
    b.unrated = !b.network_tier || !b.purchasing_power;          // ناقص تصنيف يدوي
    b.small_sample = b.customers_count > 0 && b.customers_count < 3; // عينة صغيرة
    b.customers.sort((x: any, y: any) => y.realized_value - x.realized_value || y.open_value - x.open_value);
  }
  list.sort((a, b) => b.score - a.score || b.realized_value - a.realized_value);
  list.forEach((b, i) => (b.rank = i + 1));
  return { weights, brokers: list };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS_HEADERS });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  let body: any;
  try { body = await req.json(); } catch { return json({ error: "invalid JSON body" }, 400); }

  const isAdmin = body.adminToken ? await checkAdminToken(body.adminToken) : false;
  const repName = !isAdmin && body.token ? await checkRepToken(body.token) : null;
  if (!isAdmin && !repName) return json({ error: "الجلسة منتهية، الرجاء تسجيل الدخول مجددًا" }, 401);

  const action = body.action;
  try {
    // تواريخ العملاء (تاريخ الإضافة) — المندوب يشوف عملاءه بس
    if (action === "brokers-customer-dates") {
      const ids = (Array.isArray(body.ids) ? body.ids : []).map(Number).filter((n: number) => Number.isInteger(n) && n > 0).slice(0, 5000);
      if (!ids.length) return json({ ok: true, dates: {} });
      let q = supabase.from("customers").select("id, created_at, crm_created_at, broker_id").in("id", ids);
      if (repName) q = q.eq("assigned_to", repName);
      const { data, error } = await q;
      if (error) throw error;
      const dates: Record<string, string | null> = {};
      for (const c of data || []) dates[String(c.id)] = c.created_at || c.crm_created_at || null;
      if (isAdmin) {
        // الوسيط المرتبط بكل عميل (للأدمن بس — فيه معلومات عمولات)
        const brokerOf: Record<string, number> = {};
        for (const c of data || []) if (c.broker_id) brokerOf[String(c.id)] = c.broker_id;
        const bids = [...new Set(Object.values(brokerOf))];
        const brokerNames: Record<string, string> = {};
        if (bids.length) {
          const { data: bs } = await supabase.from("brokers").select("id, name").in("id", bids);
          for (const b of bs || []) brokerNames[String(b.id)] = b.name;
        }
        return json({ ok: true, dates, brokerOf, brokerNames });
      }
      return json({ ok: true, dates });
    }

    if (!isAdmin) return json({ error: "قائمة الوسطاء متاحة للأدمن بس" }, 403);

    if (action === "brokers-list") {
      let q = supabase.from("brokers").select("*").order("created_at", { ascending: false }).limit(2000);
      if (body.type) q = q.eq("broker_type", body.type);
      if (body.activeOnly) q = q.eq("active", true);
      if (body.search) {
        const t = String(body.search).replace(/[%,()]/g, " ").trim();
        if (t) q = q.or(`name.ilike.%${t}%,phone.ilike.%${t}%,company.ilike.%${t}%`);
      }
      const { data, error } = await q;
      if (error) throw error;
      return json({ ok: true, brokers: data || [] });
    }

    if (action === "brokers-save") {
      const f = body.fields || {};
      const row: Record<string, unknown> = {};
      if ("name" in f) { const n = String(f.name || "").trim(); if (!n) return json({ error: "الاسم مطلوب" }, 400); row.name = n.slice(0, 200); }
      if ("phone" in f) row.phone = f.phone ? phoneKey(String(f.phone)) : null;
      if ("company" in f) row.company = f.company ? String(f.company).slice(0, 200) : null;
      if ("city" in f) row.city = f.city ? String(f.city).slice(0, 100) : null;
      if ("notes" in f) row.notes = f.notes ? String(f.notes).slice(0, 2000) : null;
      if ("broker_type" in f) row.broker_type = f.broker_type === "intermediary" ? "intermediary" : "broker";
      if ("active" in f) row.active = !!f.active;
      if ("commission_pct" in f) {
        if (f.commission_pct === "" || f.commission_pct == null) row.commission_pct = null;
        else {
          const c = Number(f.commission_pct);
          if (!isFinite(c) || c < 0 || c > 100) return json({ error: "نسبة العمولة لازم تكون بين 0 و100" }, 400);
          row.commission_pct = c;
        }
      }
      if ("network_tier" in f) {
        if (!f.network_tier) row.network_tier = null;
        else if (["large", "medium", "small"].includes(f.network_tier)) row.network_tier = f.network_tier;
        else return json({ error: "فئة المعارف غير صحيحة" }, 400);
      }
      if ("purchasing_power" in f) {
        if (!f.purchasing_power) row.purchasing_power = null;
        else if (["high", "medium", "low"].includes(f.purchasing_power)) row.purchasing_power = f.purchasing_power;
        else return json({ error: "القدرة الشرائية غير صحيحة" }, 400);
      }
      if ("last_contact_at" in f) row.last_contact_at = f.last_contact_at ? new Date(f.last_contact_at).toISOString() : null;
      row.updated_at = new Date().toISOString();
      if (body.brokerId) {
        const { data, error } = await supabase.from("brokers").update(row).eq("id", body.brokerId).select().maybeSingle();
        if (error) throw error;
        if (!data) return json({ error: "الوسيط غير موجود" }, 404);
        await logAudit("update", data.id, data.name, null, row);
        return json({ ok: true, broker: data });
      }
      if (!row.name) return json({ error: "الاسم مطلوب" }, 400);
      row.created_by = "admin";
      const { data, error } = await supabase.from("brokers").insert(row).select().maybeSingle();
      if (error) throw error;
      await logAudit("create", data.id, data.name, null, { name: data.name });
      return json({ ok: true, broker: data });
    }

    if (action === "brokers-customer-link") {
      const cid = Number(body.customerId);
      if (!Number.isInteger(cid) || cid <= 0) return json({ error: "customerId required" }, 400);
      const { data: cu, error } = await supabase.from("customers").select("id, broker_id").eq("id", cid).maybeSingle();
      if (error) throw error;
      if (!cu) return json({ error: "العميل غير موجود" }, 404);
      const { data: bs, error: be } = await supabase.from("brokers").select("id, name, phone, broker_type, active").order("name").limit(2000);
      if (be) throw be;
      return json({ ok: true, brokerId: cu.broker_id || null, brokers: bs || [] });
    }

    if (action === "brokers-set-customer") {
      const cid = Number(body.customerId);
      if (!Number.isInteger(cid) || cid <= 0) return json({ error: "customerId required" }, 400);
      const bid = body.brokerId == null || body.brokerId === "" ? null : Number(body.brokerId);
      if (bid !== null && (!Number.isInteger(bid) || bid <= 0)) return json({ error: "brokerId غير صحيح" }, 400);
      const { data: cu, error: ce } = await supabase.from("customers").select("id, name, phone, broker_id").eq("id", cid).maybeSingle();
      if (ce) throw ce;
      if (!cu) return json({ error: "العميل غير موجود" }, 404);
      let brokerName: string | null = null;
      if (bid !== null) {
        const { data: br, error: be } = await supabase.from("brokers").select("id, name").eq("id", bid).maybeSingle();
        if (be) throw be;
        if (!br) return json({ error: "الوسيط غير موجود" }, 404);
        brokerName = br.name;
      }
      const { error } = await supabase.from("customers").update({ broker_id: bid }).eq("id", cid);
      if (error) throw error;
      await logAudit("update", cid, cu.name || cu.phone || null, { broker_id: cu.broker_id }, { broker_id: bid, broker: brokerName }, "customer");
      return json({ ok: true, brokerId: bid });
    }

    if (action === "brokers-leaderboard") {
      return json({ ok: true, ...(await buildLeaderboard(body.weights)) });
    }

    if (action === "brokers-delete") {
      if (!body.brokerId) return json({ error: "brokerId required" }, 400);
      const { data: cur } = await supabase.from("brokers").select("name").eq("id", body.brokerId).maybeSingle();
      const { error } = await supabase.from("brokers").delete().eq("id", body.brokerId);
      if (error) throw error;
      await logAudit("delete", Number(body.brokerId), cur?.name || null, null, null);
      return json({ ok: true });
    }

    return json({ error: "unknown_action" }, 400);
  } catch (err) {
    return json({ error: String((err as any)?.message || err) }, 500);
  }
});
