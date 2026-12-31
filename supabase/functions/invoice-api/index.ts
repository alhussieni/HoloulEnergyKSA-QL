// HoloulEnergy — invoice-api Edge Function
//
// Issues and manages the e-invoices (ZATCA Phase-1: QR code, credit notes,
// sequential numbering). Lives next to `crm-api` and verifies the SAME signed
// session tokens issued by `compute-quote`. Kept as its own function so the
// invoice rules can change without touching the live CRM function.
// Actions handled here: crm-create-pos-invoice, crm-list-pos-invoices,
// crm-create-credit-note, crm-delete-trial-invoice, crm-einvoice-go-live,
// seller-info, company-public (no auth), admin-get-company-profile,
// admin-save-company-profile, admin-upload-logo, crm-invoices-report (v11: period report for VAT returns, admin only).
// (crm-approve-pos-invoice stays in crm-api — approval only flips approval flags.)
//
// v14: calculator lines for panels / inverter / combiner box are linked to real
// catalog product codes (type "product"), so warranty certificates can be issued
// from the invoice. The inverter serial number comes in body.calcSerials.inverter.
//
// v13: the calculator never saved the brand in the quote, so the brand/model is
// now looked up from the pricing engine at invoice time (see fetchEngineSpecs).
//
// v12: invoice lines built from a calculator quote now carry the brand/model
// (the quote item's `type`, e.g. "Jinko 645W") for panels, inverters and
// batteries — previously only the generic label ("ألواح الطاقة الشمسية") was
// printed. The "أو ما يعادلها" (or equivalent) wording is stripped because an
// invoice documents what was actually supplied.
//
// NUMBERING (v5): invoice numbers look like HEWDS-INV-202609-0001 and credit
// notes HEWDS-CN-202609-0001 (monthly sequence, Asia/Riyadh). Alongside the
// number every document gets a global, never-resetting ICV (invoice counter
// value, Phase-2 ready) and a UUID. Number + ICV + INSERT happen atomically
// inside the Postgres function issue_document(), so a failed insert can never
// leave a gap in either sequence. (v10: the "HEWDS" prefix now comes from
// company_profile.invoice_prefix.)
//
// SUPPLY DATE (v6): the issue date/time (issued_at, also in the QR) is always
// the real moment of issuing and can never be back-dated. The actual sale /
// delivery date is stored separately as supply_date (defaults to the issue
// day, may be earlier, never later) — warranty starts from it.
//
// QUOTE TOTAL (v7): an invoice built from a saved calculator quote must land
// on EXACTLY the total the customer was quoted. If the line items are HIGHER
// than the quote, the gap is shown as a document discount. If LOWER, the line
// prices are scaled up proportionally so the invoice total still equals the
// quoted total.
//
// FROZEN ITEMS (v8): compute-quote now stores the priced line items inside the
// quote snapshot (snapshot.frozenItems) at the moment the quote is saved, so
// later catalog price changes no longer affect the invoice. Quotes saved before
// that have no frozenItems and fall back to re-running the engine (v7 logic).
//
// COMPANY PROFILE — SINGLE SOURCE OF TRUTH (v10, white-label): the seller's
// name, VAT number, CR numbers, national address, contacts, logo and invoice
// prefix live in the `company_profile` table (one row per deployment) and are
// edited by the admin from the control panel. The QR, the invoices, and
// crm.html / the calculator all read them from here. Every invoice stores a
// `seller_snapshot` at issue time so later profile changes never alter an
// already-issued invoice. DEFAULT_SELLER below is only a fallback if the table
// is empty/unreachable.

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
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data));
  return b64urlFromBytes(new Uint8Array(sig));
}
function sessionSecret(): string {
  const s = Deno.env.get("SESSION_SECRET");
  if (!s) throw new Error("SESSION_SECRET is not configured for this project");
  return s;
}
async function readToken(token: string | undefined): Promise<{ sub: string; ver: number; exp: number } | null> {
  if (!token || token.split(".").length !== 2) return null;
  const [payloadB64, sig] = token.split(".");
  const expected = await hmacSign(sessionSecret(), payloadB64);
  if (expected !== sig) return null;
  try {
    const payload = JSON.parse(b64urlToString(payloadB64));
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch { return null; }
}

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
);

async function checkAdminToken(token: string | undefined): Promise<boolean> {
  const payload = await readToken(token);
  if (!payload || payload.sub !== "admin") return false;
  const { data, error } = await supabase.from("admin_secret").select("session_version").eq("id", 1).single();
  if (error || !data) return false;
  return payload.ver === data.session_version;
}

async function checkRepToken(token: string | undefined): Promise<{ username: string; displayName: string } | null> {
  const payload = await readToken(token);
  if (!payload || !payload.sub.startsWith("rep:")) return null;
  const username = payload.sub.slice(4);
  const { data, error } = await supabase.from("reps")
    .select("username, display_name, active, session_version").eq("username", username).single();
  if (error || !data || !data.active) return null;
  if (payload.ver !== data.session_version) return null;
  return { username: data.username, displayName: data.display_name };
}

async function authenticate(body: any): Promise<{ isAdmin: boolean; rep: { username: string; displayName: string } | null } | null> {
  if (body.adminToken) {
    const ok = await checkAdminToken(body.adminToken);
    if (ok) return { isAdmin: true, rep: null };
  }
  if (body.token) {
    const rep = await checkRepToken(body.token);
    if (rep) return { isAdmin: false, rep };
  }
  return null;
}

// Normalizes any phone number the reps/CRM might type into the single
// canonical Saudi local-dialing format used everywhere in this app:
// a leading "0" followed by the 9-digit subscriber number (e.g.
// "0561274344"). Accepts input with or without a "+966"/"966"/"00966"
// country-code prefix, with or without the leading 0, with spaces,
// dashes, etc. — all collapse to the same key so the SAME customer is
// always matched/deduped regardless of how the number was typed.
// IMPORTANT: this must stay byte-for-byte in sync with the phoneKey()
// in compute-quote/index.ts — both functions write into the shared
// `customers`/`quotes` tables and MUST normalize identically, or the
// same customer ends up as two different rows.
function phoneKey(raw: string) {
  let digits = (raw || "").replace(/\D/g, "");
  if (digits.startsWith("00966")) digits = digits.slice(5);
  else if (digits.startsWith("966") && digits.length > 9) digits = digits.slice(3);
  if (digits.length === 9) digits = "0" + digits;
  return digits;
}

async function logAudit(
  auth: { isAdmin: boolean; rep: { username: string; displayName: string } | null },
  actionType: string, entityType: string, entityId: number | null, entityLabel: string | null,
  oldValue: unknown, newValue: unknown,
) {
  try {
    await supabase.from("audit_log").insert({
      actor: auth.isAdmin ? "admin" : (auth.rep ? auth.rep.username : "unknown"),
      actor_role: auth.isAdmin ? "admin" : "rep",
      action_type: actionType, entity_type: entityType, entity_id: entityId, entity_label: entityLabel,
      old_value: oldValue ?? null, new_value: newValue ?? null,
    });
  } catch { /* never break the primary action over a logging failure */ }
}

// ---------------------------------------------------------------------
// ZATCA QR payload (Base64-encoded TLV) — Phase-1 fields, per the
// "Guide to Developed FATOORA Compliant QR Code":
//   tag 1 = seller name        tag 2 = VAT registration number
//   tag 3 = timestamp (ISO 8601, e.g. 2022-04-25T15:30:00Z — NO milliseconds)
//   tag 4 = invoice total incl. VAT     tag 5 = VAT total
// Each field = 1 byte tag + 1 byte length (of the UTF-8 bytes) + UTF-8 value,
// concatenated with no separators, then Base64 of the whole byte array.
// NOTE: this does NOT do Phase-2 (Integration) — no UBL XML, no cryptographic
// stamp, no CSID onboarding, no clearance/reporting to Fatoora, and QR tags
// 6-9 are not produced. That needs a separate ZATCA integration.
// ---------------------------------------------------------------------
// The seller name must equal the name registered with ZATCA (it is printed on
// the invoice AND encoded in QR tag 1).

// Fallback only — the real values come from the company_profile table.
const DEFAULT_SELLER = {
  name: "مؤسسة حلول الطاقة المتجددة والمقاولات",
  shortName: "حلول الطاقة المتجددة والمقاولات",
  nameEn: "HoloulEnergy",
  phone: "966561274344+",
  whatsapp: "966561274344",
  email: "",
  website: "",
  logoUrl: "",
  vatNumber: "311386341200003",
  crNumber: "7037810988",
  commercialReg: "1010970687",
  nationalAddress: "RDMC8001",
  address: { buildingNo: "8001", street: "أحمد الكازروني", district: "حي المهدية", city: "الرياض", postalCode: "13752", additionalNo: "2343", country: "المملكة العربية السعودية" },
  invoicePrefix: "HEWDS",
};

function profileToSeller(p: any) {
  return {
    name: p.name_ar || DEFAULT_SELLER.name,
    shortName: p.short_name_ar || p.name_ar || DEFAULT_SELLER.shortName,
    nameEn: p.name_en || "",
    phone: p.phone || "",
    whatsapp: p.whatsapp || "",
    email: p.email || "",
    website: p.website || "",
    logoUrl: p.logo_url || "",
    vatNumber: p.vat_number || "",
    crNumber: p.cr_number || "",
    commercialReg: p.commercial_reg || "",
    nationalAddress: p.national_address_code || "",
    address: (p.address && typeof p.address === "object") ? p.address : {},
    invoicePrefix: p.invoice_prefix || "HEWDS",
  };
}

async function loadSeller(): Promise<any> {
  try {
    const { data, error } = await supabase.from("company_profile").select("*").eq("id", 1).maybeSingle();
    if (error || !data) return DEFAULT_SELLER;
    return profileToSeller(data);
  } catch { return DEFAULT_SELLER; }
}

// What anyone (even a not-logged-in customer using the calculator) may see —
// all of it already appears on every printed quote/invoice.
function publicSeller(s: any) {
  const { invoicePrefix: _ip, ...rest } = s;
  return rest;
}

function tlvField(tag: number, value: string): Uint8Array {
  const valueBytes = new TextEncoder().encode(value);
  if (valueBytes.length > 255) throw new Error(`QR field ${tag} too long (${valueBytes.length} bytes, max 255)`);
  const out = new Uint8Array(2 + valueBytes.length);
  out[0] = tag;
  out[1] = valueBytes.length;
  out.set(valueBytes, 2);
  return out;
}
// ISO-8601 UTC with seconds precision and a trailing Z (no milliseconds).
function qrTimestamp(d: Date): string {
  return d.toISOString().replace(/\.\d{3}Z$/, "Z");
}
function buildZatcaQrBase64(sellerName: string, vatNumber: string, timestampIso: string, total: number, vatAmount: number): string {
  const fields = [
    tlvField(1, sellerName),
    tlvField(2, vatNumber),
    tlvField(3, timestampIso),
    tlvField(4, total.toFixed(2)),
    tlvField(5, vatAmount.toFixed(2)),
  ];
  const totalLen = fields.reduce((s, f) => s + f.length, 0);
  const out = new Uint8Array(totalLen);
  let offset = 0;
  for (const f of fields) { out.set(f, offset); offset += f.length; }
  let bin = "";
  out.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin);
}

// Money maths shared by invoices and credit notes. VAT is computed PER LINE
// (rounded to 2 dp) and summed, and a document-level discount reduces the VAT
// by the VAT on that discount — so the printed table always foots exactly.
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
function computeTotals(lineNets: number[], discountTotal: number, vatPercent: number) {
  const rate = vatPercent / 100;
  const gross = round2(lineNets.reduce((s, n) => s + n, 0));
  const subtotal = round2(gross - discountTotal);
  const vatAmount = round2(lineNets.reduce((s, n) => s + round2(n * rate), 0) - round2(discountTotal * rate));
  const total = round2(subtotal + vatAmount);
  return { gross, subtotal, vatAmount, total };
}

// Unit price for a line whose NET total is known. Keeps 2 dp when qty * price
// rounds back exactly; otherwise 6 dp so the line total never drifts.
function unitPriceFromLine(lineNet: number, qty: number): number {
  if (qty <= 1) return lineNet;
  const p2 = round2(lineNet / qty);
  if (round2(p2 * qty) === lineNet) return p2;
  return Math.round((lineNet / qty) * 1e6) / 1e6;
}

// Calculator line keys whose brand/model is printed on the invoice. Cables are
// left out on purpose: the calculator lists several alternative brands for them
// ("VEICHI / LEADER / SUNTREE"), which would be ambiguous on a tax invoice.
const BRAND_LINE_KEYS = new Set(["panel", "inverter", "battery"]);

// Turns the calculator's `type` text (e.g. "Jinko 645W أو ما يعادلها",
// "VEICHI أو ما يعادلها 20 KW") into a plain spec for the invoice: drops the
// "or equivalent" wording and ignores empty placeholders like "-".
function cleanSpec(raw: unknown): string {
  const s = String(raw ?? "")
    .replace(/\s*أو\s+ما\s+يعادل(?:ها|ه|ة)\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!s || s === "-" || s === "---") return "";
  return s;
}

// Turns a calculator line into a REAL invoice line (quantity + unit price).
// compute-quote returns each item's quantity as a display string such as
// "#34#" (panels), "#1#", or free text like "90 متر (تقريبي — ...)" /
// "مطابق للمخطط" / "-". Only the "#n#" form is a countable quantity; free
// text stays as a single line with the text appended to the name (as before).
// `sell` is the line's TOTAL, so unitPrice = sell / qty. When that does not
// divide to 2 decimals, the unit price keeps 6 decimals so qty * unitPrice
// still rounds back to exactly `sell` — the invoice total never drifts.
// v12: `spec` (brand/model) is appended to the name when provided.
function calcLineToInvoiceLine(label: string, rawQty: unknown, sellTotal: number, spec = ""): { name: string; qty: number; unitPrice: number } {
  const sell = round2(Number(sellTotal) || 0);
  const txt = String(rawQty ?? "").trim();
  const m = txt.match(/^#\s*(\d+)\s*#$/);
  const qty = m ? Math.max(1, parseInt(m[1], 10)) : 1;
  const suffix = m || !txt || txt === "-" ? "" : ` (${txt})`;
  const specPart = spec ? ` — ${spec}` : "";
  return { name: `${label}${specPart}${suffix}`, qty, unitPrice: unitPriceFromLine(sell, qty) };
}

// Builds the invoice line for one calculator item (frozen or recomputed).
function calcItemToInvoiceLine(it: any) {
  const spec = BRAND_LINE_KEYS.has(String(it.key || "")) ? cleanSpec(it.type) : "";
  const line = calcLineToInvoiceLine(String(it.label || "بند"), it.qty, Number(it.sell), spec);
  return { ...line, key: String(it.key || ""), spec, label: String(it.label || "") } as {
    name: string; qty: number; unitPrice: number; key: string; spec: string; label: string;
  };
}

// v14: map a calculator line to a REAL catalog product code, so the DB trigger
// invoices_enrich_warranty_items can attach warranty_class / years to it and the
// warranty certificate can be issued from the invoice. Returns null when the
// line has no safe catalog match (it then stays a plain descriptive line).
//   panel     "Aiko 660W"            -> PANEL-Aiko-660W
//   inverter  "VEICHI 18.5 KW"       -> VEICHI Pump Inverter 18.5KW
//   combiner  "VEICHI Combiner box 004" -> VEICHI Combiner BOX 04
function catalogCodeFor(line: { key: string; spec: string; label: string }, codeSet: Set<string>): string | null {
  let code: string | null = null;
  if (line.key === "panel") {
    const m = line.spec.match(/^(.+?)\s+(\d+)\s*W\b/i);
    if (m) code = `PANEL-${m[1].trim()}-${m[2]}W`;
  } else if (line.key === "inverter") {
    const m = line.spec.match(/^VEICHI\b.*?([\d.]+)\s*KW/i);
    if (m) code = `VEICHI Pump Inverter ${m[1]}KW`;
  } else {
    const m = line.label.match(/^VEICHI\s+Combiner\s*box\s*0*(\d+)$/i);
    if (m) code = `VEICHI Combiner BOX ${m[1].padStart(2, "0")}`;
  }
  return code && codeSet.has(code) ? code : null;
}

// v13: the calculator only freezes label/sell/qty per line (no brand), so the
// brand/model is looked up from the pricing engine (public quote action) using
// the quote's own saved inputs. ONLY the `key` and `type` text are used from the
// result — prices always come from the frozen quote, so totals never change.
async function fetchEngineSpecs(snap: any): Promise<Map<string, { key: string; type: string }>> {
  const map = new Map<string, { key: string; type: string }>();
  try {
    const res = await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/compute-quote`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}` },
      body: JSON.stringify({ action: "quote", input: { ...snap, discountTierIdx: snap?.discountOverrideIdx ?? undefined } }),
    });
    const rd = await res.json();
    for (const it of (rd?.quote?.items || [])) {
      if (it && it.on && it.label) map.set(String(it.label), { key: String(it.key || ""), type: String(it.type || "") });
    }
  } catch { /* brand is optional — never block issuing an invoice over it */ }
  return map;
}
function withSpec(it: any, specs: Map<string, { key: string; type: string }>) {
  const e = specs.get(String(it.label));
  return calcItemToInvoiceLine({ ...it, key: it.key ?? e?.key, type: it.type ?? e?.type });
}

// ---------------------------------------------------------------------
// Product catalog + ready-made packages, sourced from pricing_config.
// pricing_config also holds the full pricing ENGINE (margins, markups,
// formulas) which must never reach the client — these two helpers pick
// out only the customer-facing name/code/price fields.
// ---------------------------------------------------------------------
function flattenProductCatalog(raw: any): Array<{ code: string; name: string; category: string; unitPrice: number; unitPriceVat: number }> {
  const out: Array<{ code: string; name: string; category: string; unitPrice: number; unitPriceVat: number }> = [];
  if (!Array.isArray(raw)) return out;
  for (const block of raw) {
    const category = block?.category || "";
    const rows: any[] = Array.isArray(block?.rows) ? block.rows : [];
    for (const row of rows) {
      if (!Array.isArray(row) || row.length < 2) continue;
      const code = String(row[0] ?? "").trim();
      if (!code) continue;
      // Convention across every category block: the last two columns are
      // ["السعر", "السعر شامل الضريبة"] (price excl. VAT, price incl. VAT).
      const priceExcl = parseFloat(String(row[row.length - 2] ?? "").replace(/,/g, ""));
      const priceIncl = parseFloat(String(row[row.length - 1] ?? "").replace(/,/g, ""));
      if (!isFinite(priceExcl) || priceExcl <= 0) continue; // skip rows with no price yet (not orderable)
      out.push({ code, name: code, category, unitPrice: priceExcl, unitPriceVat: isFinite(priceIncl) ? priceIncl : priceExcl * 1.15 });
    }
  }
  return out;
}

function flattenReadyPackages(raw: any): Array<{ id: string; name: string; price: number; components: string[] }> {
  const out: Array<{ id: string; name: string; price: number; components: string[] }> = [];
  if (!Array.isArray(raw)) return out;
  for (const p of raw) {
    if (!p || p.status === "غير متوفر") continue;
    const components: string[] = [];
    if (p.panelCount) components.push(`${p.panelCount}× لوح شمسي ${p.panelBrand || ""} ${p.panelPowerW ? p.panelPowerW + " وات" : ""}`.trim());
    if (p.inverterModel) components.push(`انفرتر ${p.inverterBrand || ""} ${p.inverterModel}${p.inverterPowerW ? " — قدرة " + p.inverterPowerW + " وات" : ""}`.trim());
    if (p.batteryModel) components.push(`${p.batteryCount || 1}× بطارية ${p.batteryType || ""} ${p.batteryModel}${p.batteryUnitCapacity ? " (" + p.batteryUnitCapacity + " " + (p.batteryCapacityUnit || "kWh") + ")" : ""}`.trim());
    if (p.acType && p.acType !== "لا يوجد") components.push(`تكييف: ${p.acType}${p.acCountDay ? " — " + p.acCountDay + " وحدة نهارًا" : ""}`);
    if (p.fridgeCount) components.push(`${p.fridgeCount}× ثلاجة (${p.fridgeHours || 24} ساعة تشغيل)`);
    if (p.lampCount) components.push(`${p.lampCount}× لمبة إضاءة ${p.lampPowerW ? p.lampPowerW + " وات" : ""}`.trim());
    if (p.otherDevices) components.push(p.otherDevices);
    if (p.cables) components.push(`الكابلات: ${p.cables}`);
    out.push({ id: String(p.id), name: p.name || `باكدج ${p.id}`, price: Number(p.priceSar) || 0, components });
  }
  return out;
}

// Solar panels live in their own list (pricing_config.panels — brand/power/
// priceW, shaped for the quote-calculator engine), completely separate from
// productCatalog. Without this, panels would never show up as an addable
// invoice product even though they're the core product this company sells.
// Only visible, priced panels are exposed, one catalog row per panel model,
// using the SAME per-watt margin the public quote calculator uses
// (pricing_config.panelMarginPerWatt) so the invoice price matches what a
// customer would be quoted for that same panel elsewhere in the app.
function flattenPanelsAsProducts(panels: any, marginPerWatt: number): Array<{ code: string; name: string; category: string; unitPrice: number; unitPriceVat: number }> {
  const out: Array<{ code: string; name: string; category: string; unitPrice: number; unitPriceVat: number }> = [];
  if (!Array.isArray(panels)) return out;
  for (const p of panels) {
    if (!p || p.visible === false || !p.priceW) continue;
    const code = `PANEL-${p.brand}-${p.power}W`;
    const unitPrice = Math.round((Number(p.priceW) + (Number(marginPerWatt) || 0)) * Number(p.power) * 100) / 100;
    if (!isFinite(unitPrice) || unitPrice <= 0) continue;
    out.push({
      code, name: `لوح شمسي ${p.brand} ${p.power}W`, category: "ألواح الطاقة الشمسية",
      unitPrice, unitPriceVat: Math.round(unitPrice * 1.15 * 100) / 100,
    });
  }
  return out;
}

// ---------------------------------------------------------------------
// Issuing: the document number (<PREFIX>-INV-YYYYMM-NNNN / <PREFIX>-CN-YYYYMM-NNNN),
// the global ICV and the INSERT all run inside ONE Postgres transaction
// (function issue_document). If anything fails, both counters roll back —
// no gaps. The caller passes the row WITHOUT invoice_number / icv.
// ---------------------------------------------------------------------
async function issueDocument(row: Record<string, unknown>, docType: "invoice" | "credit_note"): Promise<any> {
  const { data, error } = await supabase.rpc("issue_document", { p_row: row, p_doc_type: docType });
  if (error) throw error;
  if (!data) throw new Error("issue_document returned no row");
  return data;
}

// Today's calendar date in Saudi time as YYYY-MM-DD.
function riyadhIsoDate(d: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(d);
}

// Trial mode: while true, test invoices can be deleted and printouts carry a
// "TEST" watermark. `crm-einvoice-go-live` wipes the test data, resets the
// numbering (and ICV) and switches it off for good.
async function isTrialMode(): Promise<boolean> {
  const { data } = await supabase.from("einvoice_config").select("trial_mode").eq("id", 1).maybeSingle();
  return data ? !!data.trial_mode : false;
}

// ---- company profile validation (admin save) ----
const clip = (v: unknown, n: number) => String(v ?? "").trim().slice(0, n);
function cleanProfile(body: any, current: any, trial: boolean): { row?: Record<string, unknown>; error?: string } {
  const name_ar = clip(body.name, 120);
  if (!name_ar) return { error: "اسم المؤسسة مطلوب" };
  // QR tag 1 is capped at 255 UTF-8 bytes
  if (new TextEncoder().encode(name_ar).length > 255) return { error: "اسم المؤسسة طويل جدًا" };
  const vat = clip(body.vatNumber, 20).replace(/\s/g, "");
  if (vat && !/^3\d{13}3$/.test(vat)) return { error: "الرقم الضريبي لازم يكون 15 رقم يبدأ وينتهي بـ 3" };
  const cr = clip(body.crNumber, 20).replace(/\s/g, "");
  if (cr && !/^\d{6,15}$/.test(cr)) return { error: "الرقم الوطني الموحد لازم يكون أرقام فقط" };
  const reg = clip(body.commercialReg, 20).replace(/\s/g, "");
  if (reg && !/^\d{6,15}$/.test(reg)) return { error: "رقم السجل التجاري لازم يكون أرقام فقط" };
  const email = clip(body.email, 120);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: "البريد الإلكتروني غير صحيح" };
  const website = clip(body.website, 200);
  if (website && !/^https?:\/\/[^\s]+$/i.test(website)) return { error: "رابط الموقع لازم يبدأ بـ http:// أو https://" };
  const whatsapp = clip(body.whatsapp, 20).replace(/\D/g, "");
  const phone = clip(body.phone, 40);
  let prefix = clip(body.invoicePrefix, 10).toUpperCase();
  if (!prefix) prefix = current?.invoice_prefix || "HEWDS";
  if (!/^[A-Z0-9]{2,10}$/.test(prefix)) return { error: "بادئة ترقيم الفواتير: حروف إنجليزية وأرقام فقط (من 2 إلى 10)" };
  if (!trial && current && prefix !== current.invoice_prefix) {
    return { error: "بادئة الترقيم لا تتغير بعد التشغيل الفعلي (GO LIVE) علشان تسلسل الفواتير يفضل سليم" };
  }
  const a = (body.address && typeof body.address === "object") ? body.address : {};
  const address = {
    buildingNo: clip(a.buildingNo, 10), street: clip(a.street, 120), district: clip(a.district, 80),
    city: clip(a.city, 80), postalCode: clip(a.postalCode, 10), additionalNo: clip(a.additionalNo, 10),
    country: clip(a.country, 80),
  };
  return {
    row: {
      id: 1, name_ar, short_name_ar: clip(body.shortName, 120) || null, name_en: clip(body.nameEn, 120) || null,
      vat_number: vat || null, cr_number: cr || null, commercial_reg: reg || null,
      national_address_code: clip(body.nationalAddress, 20) || null, address,
      phone: phone || null, whatsapp: whatsapp || null, email: email || null, website: website || null,
      invoice_prefix: prefix, updated_at: new Date().toISOString(),
    },
  };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS_HEADERS });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  let body: any;
  try { body = await req.json(); } catch { return json({ error: "invalid JSON body" }, 400); }

  const action = body.action;

  // Public: company identity for the customer-facing calculator (no login needed).
  if (action === "company-public") {
    return json({ ok: true, company: publicSeller(await loadSeller()) });
  }

  const auth = await authenticate(body);
  if (!auth) return json({ error: "الجلسة منتهية، الرجاء تسجيل الدخول مجددًا" }, 401);

  try {
    // Current seller details (company profile) — read fresh on every request.
    const SELLER_INFO = await loadSeller();

    // Seller details for crm.html (invoice print, warranty certificates, quote print).
    if (action === "seller-info") {
      return json({ ok: true, seller: SELLER_INFO });
    }

    // ---- Admin: company profile (white-label settings) ----
    if (action === "admin-get-company-profile") {
      if (!auth.isAdmin) return json({ error: "متاح للأدمن بس" }, 403);
      const { data } = await supabase.from("company_profile").select("*").eq("id", 1).maybeSingle();
      return json({ ok: true, company: SELLER_INFO, updatedAt: data?.updated_at || null, trialMode: await isTrialMode() });
    }
    if (action === "admin-save-company-profile") {
      if (!auth.isAdmin) return json({ error: "متاح للأدمن بس" }, 403);
      const { data: current } = await supabase.from("company_profile").select("*").eq("id", 1).maybeSingle();
      const trial = await isTrialMode();
      const cleaned = cleanProfile(body, current, trial);
      if (cleaned.error) return json({ error: cleaned.error }, 400);
      const row = { ...cleaned.row, updated_by: "admin", logo_url: current?.logo_url || null } as Record<string, unknown>;
      if (body.logoUrl === "") row.logo_url = null; // admin asked to go back to the default logo
      const { error } = await supabase.from("company_profile").upsert(row, { onConflict: "id" });
      if (error) throw error;
      await logAudit(auth, "update", "company_profile", 1, String(row.name_ar), current ? profileToSeller(current) : null, { name: row.name_ar, vat: row.vat_number, prefix: row.invoice_prefix });
      return json({ ok: true, company: await loadSeller(), trialMode: trial });
    }
    if (action === "admin-upload-logo") {
      if (!auth.isAdmin) return json({ error: "متاح للأدمن بس" }, 403);
      const m = String(body.imageBase64 || "").match(/^data:(image\/(png|jpeg|webp));base64,([A-Za-z0-9+\/=]+)$/);
      if (!m) return json({ error: "الصورة لازم تكون PNG أو JPG أو WEBP" }, 400);
      const bin = atob(m[3]);
      if (bin.length > 2 * 1024 * 1024) return json({ error: "حجم اللوجو أكبر من 2 ميجا" }, 400);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const ext = m[2] === "jpeg" ? "jpg" : m[2];
      const path = `logo-${Date.now()}.${ext}`;
      const up = await supabase.storage.from("company-assets").upload(path, bytes, { contentType: m[1], upsert: false });
      if (up.error) throw up.error;
      const url = supabase.storage.from("company-assets").getPublicUrl(path).data.publicUrl;
      const { error } = await supabase.from("company_profile").update({ logo_url: url, updated_at: new Date().toISOString(), updated_by: "admin" }).eq("id", 1);
      if (error) throw error;
      await logAudit(auth, "update", "company_profile", 1, "logo", null, { logo: url });
      return json({ ok: true, url });
    }

    if (action === "crm-create-pos-invoice") {
      const rawItems = Array.isArray(body.items) ? body.items : [];

      // --- Supply date (actual sale / delivery date). Empty = the issue day.
      // Can be in the past, never in the future. The ISSUE date stays real. ---
      const issueDay = riyadhIsoDate(new Date());
      let supplyDate = issueDay;
      if (body.supplyDate) {
        const sd = String(body.supplyDate).trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(sd) || isNaN(Date.parse(sd + "T00:00:00Z"))) {
          return json({ error: "تاريخ التوريد غير صحيح" }, 400);
        }
        if (sd > issueDay) return json({ error: "تاريخ التوريد لا يمكن أن يكون في المستقبل" }, 400);
        if (sd < "2018-01-01") return json({ error: "تاريخ التوريد غير صحيح" }, 400);
        supplyDate = sd;
      }

      // --- Customer must already be registered — no create-on-the-fly. ---
      let customer: any = null;
      if (body.customerId) {
        const { data, error: findErr } = await supabase.from("customers")
          .select("id, name, phone, city, vat_number, commercial_registration").eq("id", body.customerId).maybeSingle();
        if (findErr) throw findErr;
        customer = data;
      } else {
        const phone = phoneKey(body.customerPhone || "");
        if (!phone) return json({ error: "اختر عميل مسجّل مسبقًا لإصدار الفاتورة" }, 400);
        const { data, error: findErr } = await supabase.from("customers")
          .select("id, name, phone, city, vat_number, commercial_registration").eq("phone", phone).maybeSingle();
        if (findErr) throw findErr;
        customer = data;
      }
      if (!customer) {
        return json({ error: "العميل غير مسجّل في النظام — سجّله أولًا من شاشة العملاء قبل إصدار فاتورة له" }, 400);
      }
      const customerId: number = customer.id;
      {
        const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
        if (body.customerCity && !customer.city) patch.city = body.customerCity;
        if (body.customerVatNumber && !customer.vat_number) patch.vat_number = body.customerVatNumber;
        if (body.customerCrNumber && !customer.commercial_registration) patch.commercial_registration = body.customerCrNumber;
        if (Object.keys(patch).length > 1) await supabase.from("customers").update(patch).eq("id", customerId);
      }

      // --- Optional: pull items straight from one of the customer's own
      // quotations, fetched fresh from the DB (never trust client-sent
      // copies of these items). ---
      let quotationItems: any[] = [];
      let sourceQuotationId: number | null = null;
      if (body.quotationId) {
        const { data: quo, error: quoErr } = await supabase.from("quotations")
          .select("id, customer_id, quotation_number, items").eq("id", body.quotationId).maybeSingle();
        if (quoErr) throw quoErr;
        if (!quo || Number(quo.customer_id) !== Number(customerId)) {
          return json({ error: "عرض السعر المحدد غير مرتبط بهذا العميل" }, 400);
        }
        sourceQuotationId = quo.id;
        quotationItems = (Array.isArray(quo.items) ? quo.items : []).map((it: any) => {
          const qty = Number(it.quantity) || 0;
          const unitPrice = Number(it.unitPrice) || 0;
          const discount = Number(it.discount) || 0;
          return {
            type: "quotation", code: null,
            name: String(it.description || `بند من عرض السعر ${quo.quotation_number}`).slice(0, 300),
            qty, unitPrice, discount, lineTotal: qty * unitPrice - discount,
          };
        });
      }

      // --- Optional: link to one of the customer's raw CALCULATOR estimates
      // (the public solar-calculator's quick "how much would this cost"
      // runs — `quotes`, a different table/feature from the formal
      // `quotations` above). Only the inputs (hp, panel/toggles) and the
      // final total were ever saved for these, never an itemized breakdown,
      // so — unlike a formal quotation — this can't be exploded into real
      // line items. Instead it becomes ONE summary line at EXACTLY the
      // total the customer was already quoted (never recomputed: catalog
      // prices may have moved since, and the point is to honor what they
      // were told, not silently reprice it).
      let sourceCalcQuoteId: number | null = null;
      let calcQuoteDiscount = 0; // added into discountTotal below, so the invoice lands on EXACTLY what the customer was already quoted
      if (body.calcQuoteId) {
        const { data: cq, error: cqErr } = await supabase.from("quotes")
          .select("id, customer_id, hp, final_total, snapshot, created_at").eq("id", body.calcQuoteId).maybeSingle();
        if (cqErr) throw cqErr;
        if (!cq || Number(cq.customer_id) !== Number(customerId)) {
          return json({ error: "عرض سعر الحاسبة المحدد غير مرتبط بهذا العميل" }, 400);
        }
        const total = Number(cq.final_total) || 0;
        if (total <= 0) return json({ error: "عرض سعر الحاسبة ده مفيهوش سعر إجمالي محفوظ" }, 400);
        sourceCalcQuoteId = cq.id;
        const CALC_QUOTE_VAT_RATE = 0.15; // matches the rate this whole system prices at
        const storedPreVat = round2(total / (1 + CALC_QUOTE_VAT_RATE));
        const dateLabel = new Date(cq.created_at).toLocaleDateString("ar-SA", { day: "2-digit", month: "2-digit", year: "numeric" });
        const snap: any = cq.snapshot || {};

        let itemized: Array<{ name: string; qty: number; unitPrice: number; key?: string; spec?: string; label?: string }> | null = null;
        if (snap.type === "product-cart" && Array.isArray(snap.items)) {
          // Manually built in the admin product-cart screen — already itemized, nothing to recompute.
          // Keeps the real quantity + unit price (qty is no longer folded into one lump-sum line).
          itemized = snap.items
            .map((it: any) => {
              const q = Math.max(1, Number(it.qty) || 1);
              return { name: String(it.name || "بند"), qty: q, unitPrice: round2(Number(it.price) || 0) };
            })
            .filter((it) => it.unitPrice > 0);
        } else if (snap.hp != null && snap.panelIdx != null) {
          if (Array.isArray(snap.frozenItems) && snap.frozenItems.length) {
            // Line items frozen by compute-quote when the quote was SAVED — immune
            // to any catalog price change since then.
            const specs = snap.frozenItems.some((it: any) => !it.type) ? await fetchEngineSpecs(snap) : new Map();
            itemized = snap.frozenItems
              .filter((it: any) => Number(it.sell) > 0)
              .map((it: any) => withSpec(it, specs));
          } else {
            // Older quote (saved before items were frozen): rebuild by re-running
            // the SAME pricing engine on the saved inputs (hp/panel/toggles).
            try {
              const res = await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/compute-quote`, {
                method: "POST",
                headers: { "Content-Type": "application/json", "Authorization": `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}` },
                body: JSON.stringify({ action: "internal-recompute-quote-items", internalSecret: sessionSecret(), snapshot: snap }),
              });
              const rd = await res.json();
              if (rd.error) throw new Error(rd.error);
              const specs = await fetchEngineSpecs(snap);
              itemized = (rd.items || [])
                .filter((it: any) => Number(it.sell) > 0)
                .map((it: any) => withSpec(it, specs));
            } catch {
              itemized = null; // pricing engine couldn't reproduce this quote (e.g. a discontinued panel/catalog change) — fall back below
            }
          }
        }

        if (itemized && itemized.length) {
          // Net of each line as derived from the items above.
          let lineNets: number[] = itemized.map((it) => round2(it.qty * it.unitPrice));
          const itemsPreVatSum = round2(lineNets.reduce((s, n) => s + n, 0));

          if (itemsPreVatSum < storedPreVat - 0.004) {
            // The derived items total LESS than the quote (catalog prices dropped,
            // or a manual markup was added on top). The customer was promised the
            // quoted total, so scale every line up proportionally until the
            // invoice lands on EXACTLY that total.
            const factor = storedPreVat / itemsPreVatSum;
            lineNets = lineNets.map((n) => round2(n * factor));
            const maxIdx = lineNets.indexOf(Math.max(...lineNets));
            const remainder = round2(storedPreVat - lineNets.reduce((s, n) => s + n, 0));
            lineNets[maxIdx] = round2(lineNets[maxIdx] + remainder);
            // Per-line VAT rounding can leave the grand total a cent off the
            // quoted figure — nudge the largest line by a few cents to hit it.
            const targetTotal = round2(total);
            for (const k of [0, 1, -1, 2, -2, 3, -3]) {
              const trial = lineNets.slice();
              trial[maxIdx] = round2(trial[maxIdx] + k / 100);
              if (computeTotals(trial, 0, 15).total === targetTotal) { lineNets = trial; break; }
            }
            calcQuoteDiscount = 0;
          } else {
            // Items are equal/higher (or a tier discount applied): show the gap
            // as a document discount, exactly as before.
            calcQuoteDiscount = Math.max(0, round2(itemsPreVatSum - storedPreVat));
          }

          // v14: link lines to real catalog products (so warranty certificates can be
          // issued). The inverter needs its serial number up-front — the DB trigger
          // enforces that for every serial-tracked catalog product.
          const { data: pcx } = await supabase.from("pricing_config").select("data").limit(1).maybeSingle();
          const codeSet = new Set<string>([
            ...flattenPanelsAsProducts(pcx?.data?.panels, pcx?.data?.panelMarginPerWatt).map((p) => p.code),
            ...flattenProductCatalog(pcx?.data?.productCatalog).map((p) => p.code),
          ]);
          const invSerial = clip(body.calcSerials?.inverter, 100);
          const linked = itemized.map((it) => {
            const code = it.key !== undefined ? catalogCodeFor({ key: it.key || "", spec: it.spec || "", label: it.label || "" }, codeSet) : null;
            const needsSerial = !!code && code.startsWith("VEICHI Pump Inverter") && it.qty === 1;
            return { it, code: needsSerial || (code && !code.startsWith("VEICHI Pump Inverter")) ? code : null, needsSerial };
          });
          if (linked.some((l) => l.needsSerial) && !invSerial) {
            return json({ error: "اكتب الرقم التسلسلي للانفرتر (مطلوب لإصدار شهادة الضمان) في خانة \"الرقم التسلسلي للانفرتر\"" }, 400);
          }
          linked.forEach((l, i) => {
            const lineNet = lineNets[i];
            const unitPrice = unitPriceFromLine(lineNet, l.it.qty);
            const row: Record<string, unknown> = {
              type: l.code ? "product" : "quotation", code: l.code, name: l.it.name.slice(0, 300),
              qty: l.it.qty, unitPrice, discount: 0, lineTotal: lineNet,
            };
            if (l.needsSerial) row.serial = invSerial;
            quotationItems.push(row);
          });
        } else {
          // Couldn't reconstruct real line items — safe fallback: one summary
          // line at exactly the quoted total, same as before.
          quotationItems.push({
            type: "quotation", code: null,
            name: `نظام طاقة شمسية (${cq.hp || "-"} حصان) — حسب عرض سعر الحاسبة بتاريخ ${dateLabel}`.slice(0, 300),
            qty: 1, unitPrice: storedPreVat, discount: 0, lineTotal: storedPreVat,
          });
        }
      }

      if (!rawItems.length && !quotationItems.length) {
        return json({ error: "لازم صنف واحد على الأقل — من المنتجات/الباكدجات، أو من عرض سعر للعميل" }, 400);
      }

      // --- Any manually-added items (not sourced from a quotation) must
      // reference a real, currently-available catalog product code or
      // ready-made package id — this is enforced here, not just in the UI. ---
      const { data: pc } = await supabase.from("pricing_config").select("data").limit(1).maybeSingle();
      const catalogProducts = [
        ...flattenPanelsAsProducts(pc?.data?.panels, pc?.data?.panelMarginPerWatt),
        ...flattenProductCatalog(pc?.data?.productCatalog),
      ];
      const catalogPackages = flattenReadyPackages(pc?.data?.readyOffgridSystems);
      const productCodeSet = new Set(catalogProducts.map((p) => p.code));
      const packageIdSet = new Set(catalogPackages.map((p) => String(p.id)));

      // Lines of the customer's saved quote that have no catalog product (installation, transport,
      // protection panel…). Code "QSRV:<quoteId>"; label and quantity are checked against the quote.
      const quoteLines = new Map<string, { qty: number }>();
      const qlId = Number(body.quoteLinesQuoteId) || 0;
      if (qlId) {
        const { data: ql, error: qlErr } = await supabase.from("quotes").select("customer_id, snapshot").eq("id", qlId).maybeSingle();
        if (qlErr) throw qlErr;
        if (!ql || Number(ql.customer_id) !== Number(customerId)) return json({ error: "عرض السعر لا يخص هذا العميل" }, 400);
        for (const q of (Array.isArray(ql.snapshot?.frozenItems) ? ql.snapshot.frozenItems : [])) {
          const raw = String(q?.qty ?? "");
          const m = raw.match(/#\s*(\d+(?:\.\d+)?)\s*#/) || raw.match(/^\s*(\d+(?:\.\d+)?)/);
          const n = m ? Number(m[1]) : 1;
          quoteLines.set(String(q?.label || "").trim(), { qty: n });
        }
      }

      const cleanItems = rawItems.map((it: any) => {
        const type = it.type === "package" ? "package" : "product";
        const code = String(it.code || "").slice(0, 100);
        if (type === "package") {
          if (it.custom) {
            // Customer-specific one-off bundle: not in the shared packages
            // catalog, but every line inside it must still be a real,
            // currently-available catalog product — re-validated here.
            const comps = Array.isArray(it.components) ? it.components : [];
            if (!comps.length) throw new Error(`الباكدج "${it.name || "مخصص"}" لازم يحتوي على صنف واحد على الأقل من الكتالوج`);
            for (const c of comps) {
              const ccode = String(c?.code || "").trim();
              if (!ccode || !productCodeSet.has(ccode)) {
                throw new Error(`الصنف "${c?.name || ccode || "بدون كود"}" داخل باكدج "${it.name || "مخصص"}" غير موجود في كتالوج المنتجات`);
              }
            }
          } else {
            const pkgId = code.replace(/^PKG-/, "");
            if (!packageIdSet.has(pkgId)) throw new Error(`الباكدج "${it.name || code}" غير متاح حاليًا في كتالوج الباكدجات`);
          }
        } else {
          if (code === `QSRV:${qlId}` && qlId) {
            const q = quoteLines.get(String(it.name || "").trim());
            if (!q || !((Number(it.qty) || 0) <= q.qty)) {
              throw new Error(`البند "${it.name}" لا يطابق عرض السعر المعتمد`);
            }
          } else if (!productCodeSet.has(code)) throw new Error(`الصنف "${code || it.name}" غير موجود في كتالوج المنتجات — اختاره من القائمة`);
        }
        const qty = Number(it.qty ?? it.quantity) || 0;
        const unitPrice = Number(it.unitPrice) || 0;
        const discount = Number(it.discount) || 0;
        const lineTotal = qty * unitPrice - discount;
        const cleanItem: Record<string, unknown> = {
          type, code,
          name: String(it.name || "").slice(0, 300),
          qty, unitPrice, discount, lineTotal,
        };
        if (type === "package" && it.custom) {
          cleanItem.custom = true;
          cleanItem.components = (Array.isArray(it.components) ? it.components : []).slice(0, 30).map((c: any) => ({
            code: String(c?.code || "").slice(0, 100),
            name: String(c?.name || "").slice(0, 300),
            qty: Number(c?.qty) || 0,
            unitPrice: Number(c?.unitPrice) || 0,
          }));
        } else if (type === "package" && Array.isArray(it.components)) {
          cleanItem.components = it.components.slice(0, 30).map((c: any) => ({
            name: String(c?.name || "").slice(0, 300),
            serial: String(c?.serial || "").slice(0, 100),
          }));
        }
        return cleanItem;
      });
      const items = [...quotationItems, ...cleanItems];
      // Project invoice: its approved quote is the cost source for the database's below-cost guard
      // (without it any discount is refused). Set by supply-api; no lines are added from it.
      if (!sourceCalcQuoteId && !sourceQuotationId && body.costQuoteId) {
        const { data: ct, error: ctErr } = await supabase.from("quotes").select("id, customer_id").eq("id", body.costQuoteId).maybeSingle();
        if (ctErr) throw ctErr;
        if (!ct || Number(ct.customer_id) !== Number(customerId)) return json({ error: "عرض السعر المعتمد لا يخص هذا العميل" }, 400);
        sourceCalcQuoteId = ct.id;
      }

      const discountTotal = round2((Number(body.discountTotal) || 0) + calcQuoteDiscount);
      const vatPercent = body.vatPercent != null ? Number(body.vatPercent) : 15;
      const lineNets = items.map((it: any) => round2(Number(it.qty) * Number(it.unitPrice) - (Number(it.discount) || 0)));
      if (lineNets.some((n) => !isFinite(n) || n < 0)) return json({ error: "قيمة أحد البنود غير صحيحة" }, 400);
      if (discountTotal < 0 || discountTotal > lineNets.reduce((s, n) => s + n, 0)) {
        return json({ error: "قيمة الخصم على الفاتورة غير صحيحة" }, 400);
      }
      const { subtotal, vatAmount, total } = computeTotals(lineNets, discountTotal, vatPercent);
      if (total <= 0) return json({ error: "إجمالي الفاتورة لازم يكون أكبر من صفر" }, 400);

      // Standard (B2B) tax invoice = buyer has a VAT / CR number. It then MUST
      // carry the buyer's name, address and tax identity.
      const buyerVat = String(body.customerVatNumber || customer.vat_number || "").trim();
      const buyerCr = String(body.customerCrNumber || customer.commercial_registration || "").trim();
      const buyerName = String(body.customerName || customer.name || "").trim();
      const buyerAddress = String(body.customerAddress || "").trim();
      const isStandard = !!(body.customerVatNumber || body.customerCrNumber);
      if (isStandard) {
        if (!buyerName) return json({ error: "الفاتورة الضريبية (لمنشأة) تحتاج اسم العميل" }, 400);
        if (!buyerAddress) return json({ error: "الفاتورة الضريبية (لمنشأة) تحتاج عنوان العميل" }, 400);
        if (!buyerVat && !buyerCr) return json({ error: "الفاتورة الضريبية (لمنشأة) تحتاج رقم ضريبي أو سجل تجاري للعميل" }, 400);
        if (buyerVat && !/^3\d{13}3$/.test(buyerVat)) return json({ error: "الرقم الضريبي للعميل لازم يكون 15 رقم يبدأ وينتهي بـ 3" }, 400);
      }
      const invoiceType = isStandard ? "standard" : "simplified";

      // The seller must have a valid VAT number on file before any invoice is issued.
      if (!/^3\d{13}3$/.test(String(SELLER_INFO.vatNumber || ""))) {
        return json({ error: "الرقم الضريبي للمؤسسة غير مسجّل أو غير صحيح — أكمله من لوحة التحكم (بيانات الشركة) قبل إصدار فاتورة" }, 400);
      }

      const issuedAt = new Date();
      const nowIso = issuedAt.toISOString();
      const qrBase64 = buildZatcaQrBase64(SELLER_INFO.name, SELLER_INFO.vatNumber, qrTimestamp(issuedAt), total, vatAmount);

      const row = {
        project_id: null, customer_id: customerId, milestone_id: null,
        source_quotation_id: sourceQuotationId,
        source_calc_quote_id: sourceCalcQuoteId,
        invoice_type: invoiceType, document_type: "invoice",
        issued_at: nowIso,
        supply_date: supplyDate,
        due_date: null,
        customer_name: body.customerName || customer.name || null, customer_phone: customer.phone,
        customer_address: buyerAddress || null,
        customer_vat_number: buyerVat || null,
        customer_cr_number: buyerCr || null,
        items, discount_total: discountTotal, vat_percent: vatPercent,
        subtotal, vat_amount: vatAmount, total,
        status: "paid", payment_method: body.paymentMethod || "cash", paid_at: nowIso,
        rep_username: auth.rep ? auth.rep.username : "admin",
        qr_base64: qrBase64,
        notes: body.notes || null,
        created_by: auth.rep ? auth.rep.username : "admin",
        approval_status: auth.isAdmin ? "approved" : "pending",
        approved_by: auth.isAdmin ? "admin" : null,
        approved_at: auth.isAdmin ? nowIso : null,
        seller_snapshot: SELLER_INFO,
      };
      const data = await issueDocument(row, "invoice");
      await logAudit(auth, "create", "invoice", data.id, data.invoice_number, null, { total: data.total, status: data.status, type: invoiceType, approval: row.approval_status, icv: data.icv, supply_date: data.supply_date });
      return json({ ok: true, invoice: data, seller: SELLER_INFO, trialMode: await isTrialMode() });
    }

    // Lists a customer's price quotes for the "🔗 اختار عرض سعر" picker in
    // the invoice form — both formal CRM quotations (quotations table) and
    // raw calculator estimates (quotes table; see the calcQuoteId note
    // above crm-create-pos-invoice for why those become a single line).
    if (action === "crm-list-customer-quotations") {
      if (!body.customerId) return json({ error: "customerId required" }, 400);
      const { data, error } = await supabase.from("quotations")
        .select("id, quotation_number, version, scope_type, status, items, subtotal, vat_amount, total, created_at")
        .eq("customer_id", body.customerId).order("created_at", { ascending: false });
      if (error) throw error;
      const { data: calcData, error: calcErr } = await supabase.from("quotes")
        .select("id, hp, final_total, created_at")
        .eq("customer_id", body.customerId).order("created_at", { ascending: false });
      if (calcErr) throw calcErr;
      return json({ ok: true, quotations: data || [], calcQuotes: calcData || [] });
    }

    if (action === "crm-list-pos-invoices") {
      let q = supabase.from("invoices").select("*").is("project_id", null)
        .order("created_at", { ascending: false }).limit(500);
      if (!auth.isAdmin && auth.rep) q = q.eq("rep_username", auth.rep.username);
      if (body.search) {
        const term = String(body.search).replace(/[,()%]/g, " ");
        q = q.or(`invoice_number.ilike.%${term}%,customer_phone.ilike.%${term}%,customer_name.ilike.%${term}%`);
      }
      const { data, error } = await q;
      if (error) throw error;
      return json({ ok: true, invoices: data || [], seller: SELLER_INFO, trialMode: await isTrialMode() });
    }

    // تقرير حصر الفواتير لفترة (الإقرار الضريبي / المراجعة) — أدمن فقط.
    // بيرجّع كل المستندات الصادرة (فواتير + إشعارات دائنة) بغض النظر عن نوعها (مشروع أو بيع مباشر)،
    // وعدّاد منفصل للفواتير اللي لسه بانتظار الاعتماد (مش داخلة في الأرقام).
    if (action === "crm-invoices-report") {
      if (!auth.isAdmin) return json({ error: "تقرير الفواتير متاح للأدمن بس" }, 403);
      const re = /^\d{4}-\d{2}-\d{2}$/;
      const from = String(body.from || ""), to = String(body.to || "");
      if (!re.test(from) || !re.test(to) || from > to) return json({ error: "الفترة غير صحيحة (from/to بصيغة YYYY-MM-DD)" }, 400);
      // تاريخ الفاتورة (invoice_date) هو الأساس، ولو فاضي نستخدم وقت الإصدار بتوقيت السعودية
      const fromTs = new Date(`${from}T00:00:00+03:00`).toISOString(), toTs = new Date(`${to}T23:59:59.999+03:00`).toISOString();
      const inRange = `and(invoice_date.gte.${from},invoice_date.lte.${to}),and(invoice_date.is.null,issued_at.gte.${fromTs},issued_at.lte.${toTs})`;
      const rows: any[] = [];
      for (let off = 0; off < 20000; off += 1000) {
        const { data, error } = await supabase.from("invoices").select("*")
          .or(inRange).in("document_type", ["invoice", "credit_note"])
          .order("invoice_date", { ascending: true, nullsFirst: false }).order("id", { ascending: true })
          .range(off, off + 999);
        if (error) throw error;
        rows.push(...(data || []));
        if (!data || data.length < 1000) break;
      }
      const issued = rows.filter((r) => r.approval_status === "approved");
      const pending = rows.filter((r) => r.approval_status !== "approved" && r.document_type === "invoice");
      return json({ ok: true, from, to, invoices: issued, pendingCount: pending.length, seller: SELLER_INFO, trialMode: await isTrialMode() });
    }

    // Credit note (إشعار دائن): the only legal way to cancel / reverse an issued
    // invoice. v1 = full reversal, admin only, mandatory reason. It gets its own
    // sequential number and its own QR (same 5 TLV fields, new timestamp).
    if (action === "crm-create-credit-note") {
      if (!auth.isAdmin) return json({ error: "إصدار الإشعارات الدائنة متاح للأدمن بس" }, 403);
      const reason = String(body.reason || "").trim();
      if (!body.invoiceId) return json({ error: "invoiceId required" }, 400);
      if (reason.length < 3) return json({ error: "سبب الإشعار الدائن مطلوب" }, 400);
      const { data: orig, error: origErr } = await supabase.from("invoices").select("*").eq("id", body.invoiceId).maybeSingle();
      if (origErr) throw origErr;
      if (!orig) return json({ error: "الفاتورة غير موجودة" }, 404);
      if (orig.document_type !== "invoice") return json({ error: "الإشعار الدائن يصدر على فاتورة فقط" }, 400);
      if (orig.approval_status !== "approved") return json({ error: "الفاتورة لسه غير معتمدة — مفيش داعي لإشعار دائن" }, 400);
      const { data: existing } = await supabase.from("invoices").select("id").eq("related_invoice_id", orig.id).eq("document_type", "credit_note").maybeSingle();
      if (existing) return json({ error: "تم إصدار إشعار دائن لهذه الفاتورة من قبل" }, 409);

      // A credit note reverses the ORIGINAL invoice, so it carries the seller identity
      // that invoice was issued under (even if the company profile changed since).
      const snap = (orig.seller_snapshot && orig.seller_snapshot.name && orig.seller_snapshot.vatNumber) ? orig.seller_snapshot : SELLER_INFO;
      const issuedAt = new Date();
      const nowIso = issuedAt.toISOString();
      const qr = buildZatcaQrBase64(snap.name, snap.vatNumber, qrTimestamp(issuedAt), Number(orig.total), Number(orig.vat_amount));
      const row = {
        project_id: null, customer_id: orig.customer_id, milestone_id: null, source_quotation_id: null,
        invoice_type: orig.invoice_type, document_type: "credit_note",
        related_invoice_id: orig.id, reason, issued_at: nowIso, supply_date: orig.supply_date || null, due_date: null,
        customer_name: orig.customer_name, customer_phone: orig.customer_phone, customer_address: orig.customer_address,
        customer_vat_number: orig.customer_vat_number, customer_cr_number: orig.customer_cr_number,
        items: orig.items, discount_total: orig.discount_total, vat_percent: orig.vat_percent,
        subtotal: orig.subtotal, vat_amount: orig.vat_amount, total: orig.total,
        status: "issued", payment_method: orig.payment_method, paid_at: null,
        rep_username: "admin", qr_base64: qr, notes: null, created_by: "admin",
        approval_status: "approved", approved_by: "admin", approved_at: nowIso,
        seller_snapshot: snap,
      };
      const data = await issueDocument(row, "credit_note");
      await supabase.from("invoices").update({ status: "cancelled", updated_at: nowIso }).eq("id", orig.id);
      await logAudit(auth, "credit_note", "invoice", data.id, data.invoice_number, { invoice: orig.invoice_number }, { total: data.total, reason, icv: data.icv });
      return json({ ok: true, invoice: data, original: orig.invoice_number, seller: SELLER_INFO, trialMode: await isTrialMode() });
    }

    // Trial only: delete ONE test invoice (its credit note, if any, goes with it).
    if (action === "crm-delete-trial-invoice") {
      if (!auth.isAdmin) return json({ error: "حذف فواتير التجربة متاح للأدمن بس" }, 403);
      if (!(await isTrialMode())) return json({ error: "الفترة التجريبية انتهت — الحذف غير مسموح. أصدر إشعار دائن." }, 403);
      if (!body.invoiceId) return json({ error: "invoiceId required" }, 400);
      const { data: current } = await supabase.from("invoices").select("invoice_number, document_type, related_invoice_id").eq("id", body.invoiceId).maybeSingle();
      if (!current) return json({ error: "الفاتورة غير موجودة" }, 404);
      // deleting a credit note alone would leave its invoice marked cancelled — reopen it
      if (current.document_type === "credit_note" && current.related_invoice_id) {
        await supabase.from("invoices").update({ status: "paid", updated_at: new Date().toISOString() }).eq("id", current.related_invoice_id);
      }
      await supabase.from("invoices").delete().eq("related_invoice_id", body.invoiceId).eq("document_type", "credit_note");
      const { error } = await supabase.from("invoices").delete().eq("id", body.invoiceId);
      if (error) throw error;
      await logAudit(auth, "delete_trial", "invoice", Number(body.invoiceId), current.invoice_number, null, null);
      return json({ ok: true });
    }

    // One-way switch: wipe ALL test invoices, restart numbering at 0001 and ICV at 1, leave trial mode.
    if (action === "crm-einvoice-go-live") {
      if (!auth.isAdmin) return json({ error: "متاح للأدمن بس" }, 403);
      if (body.confirm !== "GO-LIVE") return json({ error: "التأكيد مطلوب" }, 400);
      if (!(await isTrialMode())) return json({ error: "النظام بالفعل في وضع التشغيل الفعلي" }, 409);
      const { data, error } = await supabase.rpc("einvoice_go_live");
      if (error) throw error;
      await logAudit(auth, "go_live", "einvoice", null, "trial ended", null, { deleted: data });
      return json({ ok: true, deleted: data });
    }

    return json({ error: "unknown_action" }, 400);
  } catch (err) {
    return json({ error: String((err as any)?.message || err) }, 500);
  }
});
