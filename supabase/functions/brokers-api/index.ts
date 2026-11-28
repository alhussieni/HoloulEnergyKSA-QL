// HoloulEnergy — brokers-api Edge Function (الوسطاء والبروكرز + تواريخ العملاء)
// Actions:
//   brokers-list | brokers-save | brokers-delete   -> أدمن فقط (فيها نسب عمولة)
//   brokers-customer-dates                          -> أدمن أو مندوب (المندوب: عملاؤه فقط) — بيرجّع created_at لقائمة العملاء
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
async function logAudit(actionType: string, entityId: number | null, label: string | null, oldValue: unknown, newValue: unknown) {
  try {
    await supabase.from("audit_log").insert({
      actor: "admin", actor_role: "admin", action_type: actionType, entity_type: "broker",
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
      let q = supabase.from("customers").select("id, created_at, crm_created_at").in("id", ids);
      if (repName) q = q.eq("assigned_to", repName);
      const { data, error } = await q;
      if (error) throw error;
      const dates: Record<string, string | null> = {};
      for (const c of data || []) dates[String(c.id)] = c.created_at || c.crm_created_at || null;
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
