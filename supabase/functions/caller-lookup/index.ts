// HoloulEnergy — caller-lookup
// يستقبل رقم المتصل من تطبيق أتمتة على هاتف أندرويد (MacroDroid/Tasker) ويعيد بيانات العميل وآخر عرض سعر.
// POST { key, phone, format?: "text" }  — المفتاح لكل جهاز (يُخزَّن مجزّأً SHA-256 في device_api_keys) ويمكن إلغاؤه.
// إجراءات إدارة المفاتيح (لأي مندوب/أدمن مسجّل دخول): issue-key | list-keys | revoke-key  — { action, token, ... }
// format:"text" يعيد نص الإشعار الجاهز فقط (فارغ لو لا يوجد عميل). لا يُعاد أي هامش أو تكلفة أبدًا.
import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" } });
const text = (t: string, s = 200) =>
  new Response(t, { status: s, headers: { ...CORS, "Content-Type": "text/plain; charset=utf-8" } });

async function sha256Hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(d)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
function normDigits(s: string): string {
  return s
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
    .replace(/\D/g, "");
}
function daysAgo(iso: string): string {
  const d = Math.floor((Date.now() - Date.parse(iso)) / 86400000);
  return d <= 0 ? "اليوم" : d === 1 ? "أمس" : `قبل ${d} يوم`;
}
const money = (n: unknown) => Math.round(Number(n)).toLocaleString("en-US");

function buildMessage(matches: any[]): string {
  const lines: string[] = [];
  for (const m of matches.slice(0, 3)) {
    if (m.restricted) { lines.push(`رقم مسجّل لدى مندوب آخر (${m.owner ?? "—"})`); continue; }
    lines.push(`📞 ${m.name}` + (m.city ? ` — ${m.city}` : ""));
    if (m.status) lines.push(`الحالة: ${m.status}`);
    const q = m.last_quote;
    if (q && q.total != null) {
      lines.push(`آخر عرض: ${q.code ?? ""}${q.revision > 1 ? ` (تعديل ${q.revision})` : ""} — ${money(q.total)} ريال — ${daysAgo(q.at)}`);
    } else lines.push("لا توجد عروض أسعار");
    if (m.rep) lines.push(`المندوب: ${m.rep}`);
    if (m.next_follow_up_date) lines.push(`المتابعة: ${m.next_follow_up_date}`);
  }
  if (matches.length > 3) lines.push(`+${matches.length - 3} عملاء آخرين بنفس الرقم`);
  return lines.join("\n");
}


// ---------- إدارة مفاتيح الأجهزة (self-service) ----------
const MAX_ACTIVE_KEYS = 5;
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
function safeEq(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
async function hmacSign(secret: string, data: string): Promise<string> {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64urlFromBytes(new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(data))));
}
// نفس تحقق auth-api: توقيع HMAC + انتهاء + session_version. المسموح: أدمن أو مندوب فقط.
async function verifyActor(token: unknown): Promise<{ actor: string; kind: "admin" | "rep" } | null> {
  if (typeof token !== "string" || token.split(".").length !== 2) return null;
  const secret = Deno.env.get("SESSION_SECRET");
  if (!secret) throw new Error("SESSION_SECRET is not configured");
  const [p, sig] = token.split(".");
  if (!safeEq(await hmacSign(secret, p), sig)) return null;
  let t: any;
  try { t = JSON.parse(b64urlToString(p)); } catch { return null; }
  if (!t?.exp || t.exp < Math.floor(Date.now() / 1000) || typeof t.sub !== "string") return null;
  if (t.sub === "admin") {
    const { data } = await supabase.from("admin_secret").select("session_version").eq("id", 1).maybeSingle();
    return data && data.session_version === t.ver ? { actor: "admin", kind: "admin" } : null;
  }
  if (t.sub.startsWith("rep:")) {
    const { data } = await supabase.from("reps").select("active, session_version").eq("username", t.sub.slice(4)).maybeSingle();
    return data?.active && data.session_version === t.ver ? { actor: t.sub, kind: "rep" } : null;
  }
  return null;
}
async function handleKeyAction(body: any): Promise<Response> {
  const a = await verifyActor(body.token);
  if (!a) return json({ error: "الجلسة منتهية أو الحساب غير مصرّح له" }, 401);

  if (body.action === "list-keys") {
    let q = supabase.from("device_api_keys").select("id, label, actor, created_at, last_used_at, revoked_at")
      .is("revoked_at", null).order("created_at", { ascending: false }).limit(100);
    if (a.kind !== "admin") q = q.eq("actor", a.actor);   // المندوب يرى أجهزته فقط؛ الأدمن يرى الكل
    const { data, error } = await q;
    if (error) throw error;
    return json({ ok: true, keys: data, is_admin: a.kind === "admin" });
  }

  if (body.action === "issue-key") {
    const label = String(body.label ?? "").trim().slice(0, 40) || "هاتف أندرويد";
    const { count, error: ce } = await supabase.from("device_api_keys")
      .select("id", { count: "exact", head: true }).eq("actor", a.actor).is("revoked_at", null);
    if (ce) throw ce;
    if ((count ?? 0) >= MAX_ACTIVE_KEYS) return json({ error: `وصلت للحد الأقصى (${MAX_ACTIVE_KEYS} أجهزة) — ألغِ جهازًا قديمًا أولًا` }, 409);
    const raw = crypto.getRandomValues(new Uint8Array(32));
    const key = Array.from(raw).map((b) => b.toString(16).padStart(2, "0")).join("");
    const { data, error } = await supabase.from("device_api_keys")
      .insert({ label, actor: a.actor, key_hash: await sha256Hex(key) }).select("id").single();
    if (error) throw error;
    return json({ ok: true, id: data.id, key });   // المفتاح يظهر هذه المرة فقط
  }

  if (body.action === "revoke-key") {
    const id = String(body.id ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: "bad_id" }, 400);
    let q = supabase.from("device_api_keys").update({ revoked_at: new Date().toISOString() })
      .eq("id", id).is("revoked_at", null);
    if (a.kind !== "admin") q = q.eq("actor", a.actor);
    const { data, error } = await q.select("id");
    if (error) throw error;
    if (!data?.length) return json({ error: "not_found" }, 404);
    return json({ ok: true });
  }
  return json({ error: "unknown_action" }, 400);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  let body: any;
  try { body = await req.json(); } catch { return json({ error: "invalid JSON body" }, 400); }

  if (typeof body?.action === "string") {
    try { return await handleKeyAction(body); }
    catch (e) { return json({ error: String((e as any)?.message || e) }, 500); }
  }

  const asText = body?.format === "text";
  const key = typeof body?.key === "string" ? body.key.trim() : "";
  if (key.length < 32 || key.length > 128) return asText ? text("", 401) : json({ error: "invalid_key" }, 401);

  const digits = normDigits(String(body?.phone ?? ""));
  if (digits.length < 9) return asText ? text("") : json({ ok: true, found: false, message: "" }); // رقم مخفي/قصير: لا شيء

  try {
    const { data, error } = await supabase.rpc("caller_lookup", {
      p_key_hash: await sha256Hex(key), p_last9: digits.slice(-9),
    });
    if (error) throw error;
    if (data?.error === "invalid_key") return asText ? text("", 401) : json({ error: "invalid_key" }, 401);
    if (data?.error === "rate_limited") return asText ? text("", 429) : json({ error: "rate_limited" }, 429);
    if (data?.error) return asText ? text("") : json({ ok: true, found: false, message: "" });

    const message = data.found ? buildMessage(data.matches) : "";
    return asText ? text(message) : json({ ok: true, found: !!data.found, matches: data.matches, message });
  } catch (e) {
    return asText ? text("", 500) : json({ error: String((e as any)?.message || e) }, 500);
  }
});
