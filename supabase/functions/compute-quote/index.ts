// HoloulEnergy KSA — compute-quote Edge Function
//
// This function is the ONLY place the pricing engine, cost basis and margins
// live. The browser never receives DEFAULT_DB, never sees costBasis/profit,
// and never verifies the admin password itself — all of that happens here,
// server-side, using the service_role key (which is never exposed to users).
//
// Deploy with:  supabase functions deploy compute-quote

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

async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, "0")).join("");
}

function b64urlFromBytes(bytes: Uint8Array): string {
  let bin = "";
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function b64urlToString(s: string): string {
  s = s.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  return atob(s);
}
async function hmacSign(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data));
  return b64urlFromBytes(new Uint8Array(sig));
}
function sessionSecret(): string {
  const s = Deno.env.get("SESSION_SECRET");
  if (!s) throw new Error("SESSION_SECRET is not configured — set it with `supabase secrets set SESSION_SECRET=...`");
  return s;
}
async function issueToken(sub: string, ver: number, ttlSeconds: number): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payloadB64 = b64urlFromBytes(new TextEncoder().encode(JSON.stringify({ sub, ver, exp })));
  const sig = await hmacSign(sessionSecret(), payloadB64);
  return `${payloadB64}.${sig}`;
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

function pickLadder(ladder: number[], value: number) {
  for (const v of ladder) if (value <= v) return v;
  return ladder[ladder.length - 1];
}
function getInverterBrands(D: any) {
  if (Array.isArray(D.inverterBrands) && D.inverterBrands.length) return D.inverterBrands;
  return [{ brand: "VEICHI", tiers: D.inverters || [] }];
}
function pickCombiner(minInputs: number, boxes: number[][], headroom: number, minSpare: number) {
  const need = Math.max(Math.ceil(minInputs * headroom), minInputs + (minSpare || 0));
  for (const row of boxes) if (need <= row[0]) return row;
  return boxes[boxes.length - 1];
}

// أقصى عدد ألواح بالتوالي في السلسلة = min(الحد الكهربائي، panel.maxPanelsPerString لو مسجّل ورقم موجب).
function panelMaxPerString(panel: any, electricalMax: number): number {
  const cap = Math.floor(Number(panel && panel.maxPanelsPerString));
  return cap > 0 ? Math.min(electricalMax, cap) : electricalMax;
}

// minMarginPct: أقل ربح (كنسبة من سعر البيع قبل الضريبة) لازم يفضل بعد الخصم الخاص.
// العروض المحفوظة قبل القاعدة دي بيتعاد حسابها بـ 0 (حد التكلفة القديم) عشان أسعارها ما تتغيّرش.
const MIN_MARGIN_PCT = 2;
function computeQuote(D: any, inp: any, minMarginPct: number = MIN_MARGIN_PCT) {
  const panel = inp.panel, hp = inp.hp;

  // الحد الأقصى لعدد الألواح في السلسلة: الأصغر بين الحد الكهربائي (جهد السلسلة ÷ Vimp) والحد الفعلي
  // المسجّل للوح (panel.maxPanelsPerString — مثلًا قيد الشاسيه الحديد في الموقع). الحقل اختياري وقابل للتعديل من لوحة التحكم.
  const panelsPerString = panelMaxPerString(panel, Math.floor(D.maxStringVoltage / panel.vimp)) - (inp.panelsPerStringAdjust ?? D.panelsPerStringAdjust);
  const arrays = Math.round(hp * 1000 * D.hpCapacityRatio / (panelsPerString * panel.power)) - (inp.stringsAdjust ?? D.stringsAdjust);
  const totalPanels = panelsPerString * arrays;
  const calcKW = panel.power * totalPanels / 1000;
  const efficiencyRatio = calcKW / hp;

  const Iimp = arrays * panel.iimp;
  const Vimp = panelsPerString * panel.vimp;
  const Voc = panelsPerString * panel.voc;
  const Isc = arrays * panel.isc;
  const IscCalc = Isc * 1.25;
  const expectedVAC = Vimp * 0.88 / Math.SQRT2;

  const invMargin = Number(inp.inverterPowerIncrease ?? D.inverterPowerIncrease) || 0;
  const inverterCalcKW = Math.ceil(hp * 0.8) + invMargin;
  // اختيار الانفرتر تلقائيًا: أول موديل يكفي قدرة الموتور، وبعدها لو قدرة الألواح أكبر من أقصى قدرة ألواح
  // يتحملها الانفرتر ننتقل لأول موديل أكبر يتحملها (الموديلات بدون سعر مسجل بتتجاهل).
  // الهامش بالسالب = تصغير يدوي مقصود: ما نرجّعش الانفرتر لأكبر تلقائيًا (كان بيلغي التصغير)، ويظهر تحذير
  // inverterOversizeWarning لو قدرة الألواح فوق الحد الأقصى للانفرتر الأصغر. الهامش صفر/موجب: السلوك زي ما هو.
  const motorPick = pickPumpInverter(D, inverterCalcKW);
  // inverterAutoUpsize === false: المندوب رفض تكبير الانفرتر من رسالة التأكيد — نفضل على انفرتر قدرة الموتور ويظهر التحذير.
  const pumpPick = invMargin < 0 || inp.inverterAutoUpsize === false ? motorPick : pickPumpInverter(D, inverterCalcKW, calcKW);
  const inverterAutoUpsizedFromKW: number | null = pumpPick.idx > motorPick.idx ? motorPick.picked.kw : null;
  const inv = pumpPick.picked;
  const invKW = inv.kw;
  const invPricing = resolveCatalogPricing(D, inv.category, inv.brand, inv.listPrice, 0);
  const invCost = invPricing.costBasis, invList = invPricing.sell;

  const invMaxSolarKw: number | null = inv.maxSolarKw;
  let inverterOversizeWarning: { message: string; recommendedInvKW: number | null } | null = null;
  if (invMaxSolarKw != null && calcKW > invMaxSolarKw) {
    const nextRow = pumpPick.rows.slice(pumpPick.idx + 1).find((r: any) => r.maxSolarKw == null || calcKW <= r.maxSolarKw);
    const recommendedInvKW = nextRow ? nextRow.kw : null;
    inverterOversizeWarning = {
      recommendedInvKW,
      message: recommendedInvKW
        ? `⚠️ قدرة الألواح المُدخلة (${calcKW.toFixed(1)} كيلوواط) تتجاوز الحد الأقصى الذي يتحمله انفرتر ${invKW} كيلوواط (${invMaxSolarKw} كيلوواط كحد أقصى) — يلزم رفع قدرة الانفرتر إلى ${recommendedInvKW} كيلوواط على الأقل.`
        : `⚠️ قدرة الألواح المُدخلة (${calcKW.toFixed(1)} كيلوواط) تتجاوز الحد الأقصى الذي يتحمله انفرتر ${invKW} كيلوواط (${invMaxSolarKw} كيلوواط كحد أقصى) — لا يوجد طراز أعلى متاح حاليًا في قائمة الانفرتر، راجع الإعداد يدويًا.`,
    };
  }

  const reactorModel = pickLadder(D.reactorLadder, Iimp);
  // Reactor/cables/MC4 now price the same way panels/inverters/batteries
  // already do: resolveCatalogPricing(category, brand, listPrice) reads the
  // catalog reference price + whatever supplierDiscountPct/sellDiscountPct
  // is registered for that (category, brand) in الخصومات. reactorMarkupPct
  // stays only as the fallback markup if no discount row is registered yet.
  const reactorRow = findExactCatalogRow(D, "الريأكتور", `VEICHI Reactor ${reactorModel}A`);
  const reactorPricing = resolveCatalogPricing(D, reactorRow.category, reactorRow.brand, reactorRow.listPrice, D.reactorMarkupPct || 0);
  const reactorPrice = reactorRow.listPrice;
  const cbSize = pickLadder(D.cbLadder, IscCalc);
  const combiner = inp.combinerOverride || pickCombiner(arrays, D.combinerBoxes, D.combinerHeadroom, D.combinerMinSpareStrings);

  const panelPr = panelPricing(D, panel);
  const panelCost = panelPr.costPerWatt * calcKW * 1000;
  const panelSell = panelPr.sellPerWatt * calcKW * 1000;
  const steelPanelCost = D.steelPanelPerHP * hp;
  const combinerCost = combiner[1];

  const cableRaw = calcKW >= 100 ? D.cableHighMultiplier * arrays : D.cableLowMultiplier * arrays;
  let cablesLen: number;
  if (hp >= 5 && hp <= 30) {
    const rawWhole = Math.round(cableRaw);
    cablesLen = (rawWhole % 2 === 0) ? rawWhole : (rawWhole > 0 ? rawWhole + 1 : rawWhole - 1);
  } else {
    const roundedHundreds = Math.round(cableRaw / 100) * 100;
    const hundredsUnit = roundedHundreds / 100;
    const evenUnit = (hundredsUnit % 2 === 0) ? hundredsUnit : (hundredsUnit > 0 ? hundredsUnit + 1 : hundredsUnit - 1);
    cablesLen = evenUnit * 100;
  }
  const cableRow = findExactCatalogRow(D, "الكابلات والوصلات", "كابل");
  const cablePricing = resolveCatalogPricing(D, cableRow.category, cableRow.brand, cableRow.listPrice, ((D.cableMarkup || 1) - 1) * 100);
  const cablesCost = cablesLen * cablePricing.costBasis;
  const cablesSell = cablesLen * cablePricing.sell;

  const mc4Row = findExactCatalogRow(D, "الكابلات والوصلات", "VEICHI MC4 Single");
  const mc4Pricing = resolveCatalogPricing(D, mc4Row.category, mc4Row.brand, mc4Row.listPrice, 50);
  const mc4Cost = arrays * mc4Pricing.costBasis;
  const mc4Sell = arrays * mc4Pricing.sell;
  const structurePrice = inp.structureType === "ROTATIONAL" ? D.structurePriceRotational : D.structurePriceFixed;
  const structureCost = arrays * structurePrice;
  const concreteQty = Math.round(arrays * 8 / 3.5);
  const concreteCost = concreteQty * D.concretePerUnit;
  const earthQty = Math.round(calcKW / 40);
  const earthCost = earthQty * D.earthingPerUnit;
  const reactorCost = reactorPricing.costBasis;
  const reactorSell = reactorPricing.sell;
  const flexQty = Math.round(cablesLen / 40);
  const flexCost = flexQty * D.flexTubePerUnit;
  const mechInstallQty = totalPanels;
  const mechInstallCost = mechInstallQty * D.mechInstallPerPanel;
  const elecInstallQty = totalPanels;
  const elecInstallCost = elecInstallQty * D.elecInstallPerPanel;
  const transportQty = Math.ceil(calcKW / 20);
  const transportCost = Math.max(transportQty * D.transportPerTrip, D.transportMinimum);

  const t = inp.toggles;
  const items: any[] = [];
  const push = (key: string, label: string, on: boolean, sell: number, costBasis: number, meta: any = {}) =>
    items.push({
      key, label, on, sell: on ? sell : 0, costBasis,
      type: meta.type || "-", qty: on ? (meta.qty || "-") : "لا يوجد", warranty: on ? (meta.warranty || "-") : "لا يوجد",
    });

  push("panel", "ألواح الطاقة الشمسية", t.panel, panelSell, panelCost, {
    type: `${panel.brand} ${panel.power}W أو ما يعادلها`, qty: `#${totalPanels}#`,
    warranty: "12 سنة ضد عيوب الصناعة / 30 سنة ضد التناقص الإنتاجي عن %80",
  });
  push("inverter", "الانفرتر", t.inverter, invList, invCost, {
    type: `${inv.brand} أو ما يعادلها ${invKW} KW`, qty: "#1#", warranty: resolveWarrantyText(inv.category, inv.brand, inv.model, "سنة واحدة"),
  });
  push("ip65", "لوحة الحماية IP65", t.ip65, steelPanelCost * 1.25, steelPanelCost, {
    type: `خاصة بانفرتر ${invKW} KW`, qty: "#1#", warranty: "سنة واحدة",
  });
  push("combiner", `VEICHI Combiner box ${String(combiner[0]).padStart(3, "0")}`, t.combiner, combinerCost * 1.3, combinerCost, {
    type: "-", qty: "#1#", warranty: "سنة واحدة",
  });
  push("cables", "الكابلات - DC", t.cables, cablesSell, cablesCost, {
    type: "VEICHI / LEADER / SUNTREE 6mm", qty: `${cablesLen} متر (تقريبي — يُحدد نهائيًا عند التوريد)`, warranty: "سنة واحدة",
  });
  push("mc4", "وصلات MC4", t.mc4, mc4Sell, mc4Cost, {
    type: "Suntree / VEICHI / LEADER", qty: `#${arrays}#`, warranty: "---",
  });
  push("structure", "الشاسيه/الحوامل (" + (inp.structureType === "ROTATIONAL" ? "متحرك" : "ثابت") + ")", t.structure, structureCost * 1.1, structureCost, {
    type: "HDG مجلفن مستورد", qty: `#${arrays}#`, warranty: "عشر سنوات",
  });
  push("concrete", "الخرسانة", t.concrete, concreteCost * 1.1, concreteCost, {
    type: "مصبوبة في الموقع", qty: "مطابق للمخطط", warranty: "---",
  });
  push("earth", "التأريض (بئر أرضي)", t.earth, earthCost, earthCost, {
    type: "-", qty: `#${earthQty}#`, warranty: "سنة واحدة",
  });
  push("reactor", "الريأكتور", t.reactor, reactorSell, reactorCost, {
    type: `${reactorModel}A`, qty: "#1#", warranty: "سنة واحدة",
  });
  push("install_mech", "الأعمال الميدانية وتثبيت الألواح", t.civilworks, mechInstallCost, mechInstallCost, {
    type: "-", qty: `#${mechInstallQty}#`, warranty: "عام واحد فقط من تاريخ التشغيل",
  });
  push("install_elec", "التركيبات والتوصيلات الكهربائية", t.elecworks, elecInstallCost, elecInstallCost, {
    type: "-", qty: `#${elecInstallQty}#`, warranty: "عام واحد فقط من تاريخ التشغيل",
  });
  push("transport", "النقل", t.supply, transportCost, transportCost, {
    type: "-", qty: `#${transportQty}#`, warranty: "---",
  });

  const factor = inp.discountFactor;
  let sellTotal = 0, discountTotal = 0;
  for (const it of items) {
    if (!it.on) { it.discount = 0; it.net = 0; continue; }
    const margin = it.sell - it.costBasis;
    const discount = it.key === "panel" ? 0 : margin * factor;
    it.discount = discount;
    it.net = it.sell - discount;
    sellTotal += it.sell;
    discountTotal += discount;
  }
  discountTotal = Math.round(discountTotal / 10) * 10;
  // حد أدنى صلب: السعر بعد كل الخصومات (قبل الضريبة) لا يقل عن التكلفة الفعلية للبنود المفعّلة — مهما كان المدخل.
  const floorCost = items.reduce((s: number, it: any) => (it.on ? s + it.costBasis : s), 0);
  discountTotal = Math.min(discountTotal, Math.max(0, sellTotal - floorCost));
  const netAfterDiscount = sellTotal - discountTotal;
  const maxManual = Math.max(0, Math.floor((netAfterDiscount - floorCost / (1 - minMarginPct / 100)) * 100) / 100);
  // الخصم الخاص: نسبة من السعر بعد خصم الفئة (specialDiscountPct) أو مبلغ صريح (specialDiscountAmt)
  const pct = Number(inp.specialDiscountPct) || 0;
  // totalDiscountPct / totalDiscountAmt = إجمالي الخصم المطلوب (خصم الفئة + الخاص): النسبة من السعر قبل أي خصم.
  // الخصم الخاص = الإجمالي − خصم الفئة (سالب لو الإجمالي أقل من خصم الفئة). لو مش مبعوتين يشتغل الأسلوب القديم.
  const num = (x: any) => (x == null || x === "" || !isFinite(Number(x)) ? null : Number(x));
  const totPct = num(inp.totalDiscountPct), totAmt = num(inp.totalDiscountAmt);
  const total = totPct != null ? Math.round(sellTotal * totPct) / 100 : totAmt;
  const requestedManual = total != null ? Math.round((total - discountTotal) * 100) / 100
    : pct > 0 ? Math.round(netAfterDiscount * pct) / 100 : (inp.specialDiscountAmt || 0);
  const manualDiscountAmt = Math.min(maxManual, requestedManual);   // الرقم السالب (زيادة سعر) بيعدّي زي ما هو
  const manualDiscountCapped = requestedManual > maxManual + 0.005;
  const netAfterManual = netAfterDiscount - manualDiscountAmt;
  const vat = netAfterManual * D.vat;
  const finalTotal = netAfterManual + vat;

  const rawItemBasis: Record<string, { sell: number; costBasis: number }> = {
    panel: { sell: panelSell, costBasis: panelCost },
    inverter: { sell: invList, costBasis: invCost },
    ip65: { sell: steelPanelCost * 1.25, costBasis: steelPanelCost },
    combiner: { sell: combinerCost * 1.3, costBasis: combinerCost },
    cables: { sell: cablesSell, costBasis: cablesCost },
    mc4: { sell: mc4Sell, costBasis: mc4Cost },
    structure: { sell: structureCost * 1.1, costBasis: structureCost },
    concrete: { sell: concreteCost * 1.1, costBasis: concreteCost },
    earth: { sell: earthCost, costBasis: earthCost },
    reactor: { sell: reactorSell, costBasis: reactorCost },
    install_mech: { sell: mechInstallCost, costBasis: mechInstallCost },
    install_elec: { sell: elecInstallCost, costBasis: elecInstallCost },
    transport: { sell: transportCost, costBasis: transportCost },
  };
  function variantTotal(includeKeys: string[]): number {
    let sT = 0, dT = 0;
    for (const key of includeKeys) {
      const basis = rawItemBasis[key];
      if (!basis) continue;
      const margin = basis.sell - basis.costBasis;
      dT += key === "panel" ? 0 : margin * factor;
      sT += basis.sell;
    }
    dT = Math.round(dT / 10) * 10;
    const net = sT - dT;
    return Math.round(net + net * D.vat);
  }
  const supplyOnlyTotal = variantTotal(["panel", "inverter", "combiner", "mc4", "cables"]);
  const supplyPlusInstallTotal = variantTotal([
    "panel", "inverter", "ip65", "combiner", "cables", "mc4",
    "structure", "concrete", "install_mech", "install_elec", "transport",
  ]);

  return {
    panelsPerString, arrays, totalPanels, calcKW, efficiencyRatio,
    Iimp, Vimp, Voc, Isc, IscCalc, expectedVAC,
    invBrandName: inv.brand,
    inverterCalcKW, invKW, invMaxSolarKw: invMaxSolarKw ?? null, inverterOversizeWarning, inverterAutoUpsizedFromKW,
    reactorModel, reactorPrice, cbSize, combiner,
    items, sellTotal, discountTotal, netAfterDiscount, manualDiscountAmt, manualDiscountCapped,
    netAfterManual, vat, finalTotal, sarPerKW: finalTotal / calcKW,
    supplyOnlyTotal, supplyPlusInstallTotal,
  };
}

function publicView(q: any) {
  return {
    ...q,
    items: q.items.map((it: any) => {
      const { costBasis, discount, net, ...rest } = it;
      return rest;
    }),
  };
}

function adminView(q: any) {
  const onItems = q.items.filter((it: any) => it.on);
  const totalCost = onItems.reduce((s: number, it: any) => s + it.costBasis, 0);
  const profit = q.netAfterManual - totalCost;
  const profitPct = q.netAfterManual ? (profit / q.netAfterManual) * 100 : 0;
  return { ...q, totalCost, profit, profitPct };
}


/* ===== التكاليف والهامش الفعلي لكل عرض (للأدمن فقط) =====
   بنحفظ نسخة "وقت العرض" في جدول quote_financials (RLS مقفول، مفيش وصول غير من الـ Edge Function)،
   وبنعيد حساب نفس العرض بأسعار وتكاليف اليوم علشان الأدمن يقارن ويقرر يكمل ولا يعيد التسعير. */
function financialsFromQuote(kind: string, q: any) {
  const a = adminView(q);
  const items = q.items.filter((it: any) => it.on).map((it: any) => {
    const net = it.net != null ? it.net : it.sell;
    return { key: it.key, label: it.label, qty: it.qty, costBasis: it.costBasis, sell: it.sell, discount: it.discount || 0, net, margin: net - it.costBasis };
  });
  return {
    kind, capturedAt: new Date().toISOString(), items,
    totalCost: a.totalCost, sellTotal: q.sellTotal, discountTotal: q.discountTotal, manualDiscountAmt: q.manualDiscountAmt,
    netAfterManual: q.netAfterManual, vat: q.vat, finalTotal: q.finalTotal, profit: a.profit, profitPct: a.profitPct,
  };
}
function cartFinancials(D: any, snap: any) {
  const items: any[] = [];
  let totalCost = 0, itemsSell = 0, unknownCost = 0;
  for (const it of (snap.items || [])) {
    const qty = Number(it.qty) || 0;
    const cat = (D.productCatalog || []).find((c: any) => c.category === it.category);
    let idx = -1;
    if (cat) idx = (cat.rows || []).findIndex((r: any) => r[0] === it.name);
    // سعر الكتالوج الحالي بعد البرومو (نفس منطق get-product-catalog) وتكلفته من خصم المورد
    let curPrice: number | null = null, unitCost: number | null = null;
    if (cat && idx >= 0) {
      const r = cat.rows[idx];
      const brand = rowBrand(cat, idx);
      let list = parseFloat(r[r.length - 2]);
      const d = findDiscount(D, cat.category, brand);
      if (isFinite(list)) {
        if (d && d.promoActive && d.promoDiscountPct) list = list * (1 - (Number(d.promoDiscountPct) || 0) / 100);
        curPrice = list;
        unitCost = resolveCatalogPricing(D, cat.category, brand, parseFloat(r[r.length - 2]), 0).costBasis;
      }
    }
    const sell = (Number(it.price) || 0) * qty;
    itemsSell += sell;
    const cost = unitCost != null ? unitCost * qty : null;
    if (cost != null) totalCost += cost; else unknownCost++;
    items.push({ key: "p:" + it.name, label: it.name, qty, unitSell: Number(it.price) || 0, curUnitSell: curPrice, costBasis: cost, sell, net: sell, margin: cost != null ? sell - cost : null });
  }
  const extras = (snap.extras || []).reduce((a: number, l: any) => a + (Number(l.amount) || 0), 0);
  return {
    kind: "product-cart", capturedAt: new Date().toISOString(), items,
    totalCost, sellTotal: itemsSell, extrasTotal: extras, discountTotal: 0, manualDiscountAmt: Number(snap.specialDiscountAmt) || 0,
    netAfterManual: Number(snap.subtotal) || 0, vat: Number(snap.vat) || 0, finalTotal: Number(snap.total) || 0,
    profit: itemsSell - totalCost, profitPct: itemsSell ? ((itemsSell - totalCost) / itemsSell) * 100 : 0,
    unknownCostItems: unknownCost,
    note: "هامش البنود محسوب على أصناف السلة فقط؛ التركيب والنقل (الإضافات) غير مُدرجة في التكلفة.",
  };
}
// ===== Product-cart guard (server-side price + cost-floor enforcement) =====
// The browser used to be the only place that checked cart unit prices and the
// special discount. These helpers re-derive the sell price (catalog price after
// the active promo — exactly what get-product-catalog serves) and the cost
// (supplier discount, incl. the per-product override) for every cart line.
function cartRound2(n: number): number { return Math.round(n * 100) / 100; }
function cartCatalogLine(D: any, it: any): { sell: number; cost: number } | null {
  const cat = (D.productCatalog || []).find((c: any) => c.category === it.category);
  const idx = cat ? (cat.rows || []).findIndex((r: any) => r[0] === it.name) : -1;
  if (!cat || idx < 0) return null;
  const r = cat.rows[idx];
  const list = parseFloat(r[r.length - 2]);
  if (!isFinite(list)) return null;
  const brand = rowBrand(cat, idx);
  const d = findDiscount(D, cat.category, brand);
  const promoOn = !!(d && d.promoActive && d.promoDiscountPct);
  const sell = promoOn ? cartRound2(list * (1 - (Number(d.promoDiscountPct) || 0) / 100)) : list;
  const cost = resolveCatalogPricing(D, cat.category, brand, list, 0).costBasis;
  return { sell, cost };
}
// Max discount that keeps the net price at or above the cost of the items.
// Installation / transport extras have no cost model yet, so they are treated
// as zero-margin (the discount can never eat into them).
function cartLimits(D: any, items: any[]) {
  let itemsSell = 0, itemsCost = 0;
  const changed: any[] = [];
  const uncatalogued: string[] = [];
  for (const it of (Array.isArray(items) ? items : [])) {
    const qty = Math.max(1, Math.round(Number(it && it.qty) || 1));
    const line = it ? cartCatalogLine(D, it) : null;
    const clientPrice = Number(String((it && it.price) == null ? "" : it.price).replace(/,/g, ""));
    if (!line) {
      // Item not in the catalog (custom line / renamed product): its price can't be
      // verified and its cost is unknown, so it is counted at zero margin
      // (cost = price). A discount can therefore never eat into it.
      const amt = Math.max(0, isFinite(clientPrice) ? clientPrice : 0) * qty;
      itemsSell += amt;
      itemsCost += amt;
      uncatalogued.push(String(it && it.name));
      continue;
    }
    if (!isFinite(clientPrice) || Math.abs(clientPrice - line.sell) > 0.011) {
      changed.push({ name: it.name, clientPrice: isFinite(clientPrice) ? clientPrice : null, serverPrice: line.sell });
    }
    itemsSell += line.sell * qty;
    itemsCost += line.cost * qty;
  }
  const maxDiscount = Math.max(0, Math.floor((itemsSell - itemsCost) * 100) / 100);
  return { itemsSell: cartRound2(itemsSell), itemsCost: cartRound2(itemsCost), maxDiscount, changed, uncatalogued };
}
function guardCartSnapshot(D: any, snap: any, discountAuthorized: boolean): any {
  if (!Array.isArray(snap.items) || !snap.items.length) return { code: "empty-cart", error: "السلة فاضية." };
  const lim: any = cartLimits(D, snap.items);
  if (lim.changed.length) {
    return { code: "prices-changed", error: "أسعار بعض الأصناف اتغيّرت — حدّث الصفحة وراجع العرض قبل الحفظ.", changed: lim.changed };
  }
  const adj = Number(String(snap.specialDiscountAmt == null ? 0 : snap.specialDiscountAmt).replace(/,/g, "")) || 0;
  if (adj !== 0 && !discountAuthorized) {
    return { code: "discount-locked", error: "الخصم/الزيادة محتاجين فك القفل بكلمة سر الأدمن." };
  }
  if (adj > lim.maxDiscount + 0.011) {
    return { code: "discount-below-cost", error: `الخصم أكبر من الحد المسموح (${lim.maxDiscount} ر.س) — السعر ما ينفعش ينزل تحت التكلفة.`, maxDiscount: lim.maxDiscount };
  }
  return { ok: true, ...lim };
}

function computeFinancialsFromSnapshot(D: any, snap: any): any | null {
  if (!snap) return null;
  try {
    if (snap.type === "product-cart") return cartFinancials(D, snap);
    if (snap.type === "offgrid" || snap.type === "ongrid") {
      if (!snap.engineInput) return null;
      const inp = resolveOffgridOngridInput(D, snap.engineInput);
      return financialsFromQuote(snap.type, snap.type === "offgrid" ? computeOffgridQuote(D, inp) : computeOngridQuote(D, inp));
    }
    if (snap.hp != null && snap.panelIdx != null) {
      const inp = resolveInput(D, { ...snap, discountTierIdx: snap.discountOverrideIdx ?? undefined });
      return financialsFromQuote("pump", computeQuote(D, inp, Number(snap.minMarginPct) || 0));
    }
  } catch (_e) { /* fail-open */ }
  return null;
}

function resolveInput(D: any, rawInput: any) {
  const panel = D.panels[rawInput.panelIdx];
  if (!panel) throw new Error("invalid panelIdx");
  const tierIdx = (rawInput.discountTierIdx ?? D.defaultDiscountIdx ?? 1);
  const tier = D.discountTiers[tierIdx] || D.discountTiers[D.defaultDiscountIdx ?? 1];
  return { ...rawInput, panel, discountFactor: tier.factor };
}


// ── warranty resolution (product override > brand rule > hardcoded fallback) ──
let __WARR: { rules: any[]; products: any[] } = { rules: [], products: [] };
async function loadWarrantyCtx(sb: any) {
  try {
    const [r, p] = await Promise.all([
      sb.from("warranty_rules").select("catalog_category,brand,warranty_years"),
      sb.from("products").select("catalog_category,brand,name_ar,warranty_years").not("warranty_years", "is", null),
    ]);
    __WARR = { rules: r?.data || [], products: p?.data || [] };
  } catch (_e) { __WARR = { rules: [], products: [] }; }
}
function warrantyYearsText(n: number): string {
  if (n === 0) return "لا يوجد ضمان";
  if (n === 1) return "سنة واحدة";
  if (n === 2) return "سنتان";
  if (Number.isInteger(n) && n >= 3 && n <= 10) return n + " سنوات";
  return n + " سنة";
}
function resolveWarrantyText(category: string, brand: string, model: string, fallback: string): string {
  const norm = (s: any) => String(s == null ? "" : s).trim().toLowerCase();
  const toYears = (v: any) => (v == null || v === "" || !isFinite(Number(v)) || Number(v) < 0) ? null : Number(v);
  const prod = __WARR.products.find((x: any) => norm(x.name_ar) === norm(model) && norm(x.catalog_category) === norm(category));
  let y = prod ? toYears(prod.warranty_years) : null;
  if (y == null) {
    const rule = __WARR.rules.find((x: any) => norm(x.catalog_category) === norm(category) && norm(x.brand) === norm(brand));
    y = rule ? toYears(rule.warranty_years) : null;
  }
  return y == null ? fallback : warrantyYearsText(y);
}

function findCatalogCategory(D: any, nameIncludes: string) {
  const cat = (D.productCatalog || []).find((c: any) => (c.category || "").includes(nameIncludes));
  if (!cat) throw new Error(`productCatalog category "${nameIncludes}" not found`);
  return cat;
}

function rowBrand(cat: any, rowIdx: number): string {
  const detail = cat.productDetails && cat.productDetails[String(rowIdx)];
  return (detail && detail.brand) || "";
}
// شعار الماركة من سجل الماركات (D.brands = [{name, logo}]) — المطابقة بدون حساسية لحالة الأحرف (JA = Ja).
// يُرجَع للواجهة العامة فقط الاسم/الشعار، لا شيء داخلي.
function brandLogoFor(D: any, brand: string): string {
  const k = String(brand == null ? "" : brand).trim().toLowerCase();
  if (!k) return "";
  const b = (Array.isArray(D.brands) ? D.brands : [])
    .find((x: any) => x && String(x.name == null ? "" : x.name).trim().toLowerCase() === k);
  return (b && b.logo) || "";
}
function findDiscount(D: any, category: string, brand: string) {
  return (Array.isArray(D.discounts) ? D.discounts : [])
    .find((d: any) => d.category === category && d.brand === brand) || null;
}
function resolveCatalogPricing(
  D: any, category: string, brand: string, listPrice: number, fallbackMarkupPct: number,
): { costBasis: number; sell: number } {
  const d = findDiscount(D, category, brand);
  if (d) {
    const supplierPct = Number(d.supplierDiscountPct) || 0;
    const sellPct = Number(d.sellDiscountPct) || 0;
    return {
      costBasis: listPrice * (1 - supplierPct / 100),
      sell: listPrice * (1 - sellPct / 100),
    };
  }
  return {
    costBasis: listPrice,
    sell: listPrice * (1 + (fallbackMarkupPct || 0) / 100),
  };
}
function panelPricing(D: any, panel: any): { costPerWatt: number; sellPerWatt: number } {
  const d = findDiscount(D, "الألواح الشمسية", panel.brand);
  if (d) {
    const supplierPct = Number(d.supplierDiscountPct) || 0;
    const sellPct = Number(d.sellDiscountPct) || 0;
    return {
      costPerWatt: panel.priceW * (1 - supplierPct / 100),
      sellPerWatt: panel.priceW * (1 - sellPct / 100),
    };
  }
  return {
    costPerWatt: panel.priceW,
    sellPerWatt: panel.priceW + (D.panelMarginPerWatt || 0),
  };
}

function parseKwFromModel(model: string): number {
  const m = String(model).match(/([\d.]+)\s*KW/i);
  return m ? parseFloat(m[1]) : 0;
}
function getInverterCatalogRows(D: any) {
  const cat = findCatalogCategory(D, "انفرتر");
  const priceIdx = cat.columns.length - 2;
  return cat.rows
    .map((r: any, idx: number) => ({
      model: r[0], kw: parseKwFromModel(r[0]), listPrice: parseFloat(r[priceIdx]),
      category: cat.category, brand: rowBrand(cat, idx),
    }))
    .filter((r: any) => r.kw > 0 && !/^VLT|^VHT|Rack/i.test(r.model))
    .sort((a: any, b: any) => a.kw - b.kw);
}
function getInverterModelOptions(D: any) {
  return getInverterCatalogRows(D).map((r: any) => ({
    model: r.model, kw: r.kw, voltageClasses: getInverterVoltageClasses(D, r.model),
  }));
}
function getPumpInverterCatalogRows(D: any) {
  const cat = findCatalogCategory(D, "انفرتر مضخات");
  const priceIdx = cat.columns.length - 2;
  return cat.rows
    .map((r: any, idx: number) => {
      const detail = cat.productDetails && cat.productDetails[String(idx)];
      const maxSolarKw = detail && detail.maxSolarKw != null && detail.maxSolarKw !== "" ? Number(detail.maxSolarKw) : null;
      return {
        model: r[0], kw: parseKwFromModel(r[0]), listPrice: parseFloat(r[priceIdx]),
        category: cat.category, brand: rowBrand(cat, idx), maxSolarKw,
      };
    })
    .filter((r: any) => r.kw > 0 && isFinite(r.listPrice))
    .sort((a: any, b: any) => a.kw - b.kw);
}
function pickPumpInverter(D: any, kwNeeded: number, solarKw?: number) {
  const rows = getPumpInverterCatalogRows(D);
  if (!rows.length) throw new Error('لا يوجد أي موديل انفرتر مضخات بسعر مسجل داخل كتالوج "انفرتر مضخات VEICHI"');
  let idx = rows.findIndex((r: any) => r.kw >= kwNeeded);
  if (idx === -1) idx = rows.length - 1;
  // لو اتمرّرت قدرة الألواح: نرفع الاختيار لأول انفرتر يتحمل قدرة الألواح دي (لو مفيش، يفضل آخر موديل ويظهر التحذير)
  if (solarKw != null) {
    while (idx < rows.length - 1 && rows[idx].maxSolarKw != null && solarKw > rows[idx].maxSolarKw) idx++;
  }
  return { picked: rows[idx], idx, rows };
}
function pickCatalogInverter(D: any, kwNeeded: number) {
  const rows = getInverterCatalogRows(D);
  if (!rows.length) throw new Error('لا يوجد أي موديل انفرتر هجين بقدرة (KW) واضحة في اسم الموديل داخل كتالوج "شواحن/انفرترات هجين MPPT"');
  return rows.find((r: any) => r.kw >= kwNeeded) || rows[rows.length - 1];
}
function pickCatalogInverterMulti(D: any, kwNeeded: number, requestedModel?: string) {
  const rows = getInverterCatalogRows(D);
  if (!rows.length) throw new Error('لا يوجد أي موديل انفرتر هجين بقدرة (KW) واضحة في اسم الموديل داخل كتالوج "شواحن/انفرترات هجين MPPT"');
  let unit: any;
  if (requestedModel) {
    unit = rows.find((r: any) => r.model === requestedModel);
    if (!unit) throw new Error(`الموديل "${requestedModel}" غير موجود داخل كتالوج الانفرتر`);
  } else {
    unit = rows.find((r: any) => r.kw >= kwNeeded) || rows[rows.length - 1];
  }
  const count = Math.max(1, Math.ceil(kwNeeded / unit.kw));
  return { ...unit, count, totalKw: unit.kw * count };
}
function getInverterVoltageClasses(D: any, model: string): (12 | 24 | 48)[] {
  const cat = findCatalogCategory(D, "انفرتر");
  const idx = cat.rows.findIndex((r: any) => r[0] === model);
  const detail = idx >= 0 ? (cat.productDetails && cat.productDetails[String(idx)]) : null;
  const specText: string = (detail && detail.specs && (detail.specs["جهد البطارية الاسمي"] || detail.specs["الجهد الاسمي"])) || "";
  const fromSpec = Array.from(new Set(
    (specText.match(/\d+(\.\d+)?/g) || []).map(Number).filter((n) => n === 12 || n === 24 || n === 48)
  )) as (12 | 24 | 48)[];
  if (fromSpec.length) return fromSpec;
  const fromName = String(model).match(/\b(12|24|48)V\b/i);
  if (fromName) return [Number(fromName[1]) as 12 | 24 | 48];
  return [48];
}
function parseConservativeCurrentA(specText: string): number | null {
  const nums = (specText.match(/\d+(\.\d+)?/g) || []).map(Number);
  if (!nums.length) return null;
  return Math.min(...nums);
}
function getInverterMaxChargeCurrentA(D: any, model: string): number | null {
  const cat = findCatalogCategory(D, "انفرتر");
  const idx = cat.rows.findIndex((r: any) => r[0] === model);
  const detail = idx >= 0 ? (cat.productDetails && cat.productDetails[String(idx)]) : null;
  const specText: string = (detail && detail.specs && (detail.specs["أقصى تيار شحن AC"] || detail.specs["أقصى تيار شحن"])) || "";
  return parseConservativeCurrentA(specText);
}
function parsePowerKw(specText: string): number | null {
  const kwMatch = specText.match(/([\d.]+)\s*(كيلوواط|kw)/i);
  if (kwMatch) return parseFloat(kwMatch[1]);
  const wMatch = specText.match(/([\d.]+)\s*w\b/i);
  if (wMatch) return parseFloat(wMatch[1]) / 1000;
  return null;
}
function getInverterMaxPvKw(D: any, model: string): number | null {
  const cat = findCatalogCategory(D, "انفرتر");
  const idx = cat.rows.findIndex((r: any) => r[0] === model);
  const detail = idx >= 0 ? (cat.productDetails && cat.productDetails[String(idx)]) : null;
  const specText: string = (detail && detail.specs && (detail.specs["أقصى قدرة ألواح مسموحة"] || detail.specs["أقصى قدرة ألواح موصى بها"])) || "";
  return parsePowerKw(specText);
}
function parseVoltageRange(specText: string): { min: number; max: number } | null {
  const m = String(specText).match(/([\d.]+)\s*[–\-~]\s*([\d.]+)\s*V/i);
  if (!m) return null;
  const min = parseFloat(m[1]), max = parseFloat(m[2]);
  if (!isFinite(min) || !isFinite(max) || max <= min) return null;
  return { min, max };
}
function getInverterMpptRange(D: any, model: string): { min: number; max: number } | null {
  const cat = findCatalogCategory(D, "انفرتر");
  const idx = cat.rows.findIndex((r: any) => r[0] === model);
  const detail = idx >= 0 ? (cat.productDetails && cat.productDetails[String(idx)]) : null;
  const specText: string = (detail && detail.specs && (detail.specs["مدى جهد MPPT"] || detail.specs["مدى جهد التشغيل"])) || "";
  return parseVoltageRange(specText);
}
// Designs the panel-string wiring (panels in series per string × strings in
// parallel) so the string's operating voltage (panelsPerString × Vimp) sits
// inside the inverter's MPPT window, and its open-circuit voltage
// (panelsPerString × Voc) never exceeds the MPPT window's upper bound.
// minPanelsTotal is the array size already sized for daily energy needs —
// this only decides how those panels are wired, rounding the count UP to a
// whole number of same-size strings (never down, to avoid under-sizing).
function pickPanelStringConfig(panel: any, mppt: { min: number; max: number } | null, minPanelsTotal: number) {
  if (!mppt) {
    return {
      panelsPerString: 1, arrays: minPanelsTotal,
      stringVimp: panel.vimp, stringVoc: panel.voc, mpptMin: null, mpptMax: null,
      warning: `⚠️ لا توجد بيانات "مدى جهد MPPT" لهذا الموديل داخل الكتالوج — لم يتم التحقق من توافق فولت سلسلة الألواح تلقائيًا، يرجى مراجعة توصيل الألواح يدويًا قبل التنفيذ.`,
    };
  }
  const maxPerStringByVoc = Math.max(1, panelMaxPerString(panel, Math.floor(mppt.max / panel.voc)));
  const minPerStringByVimp = Math.max(1, Math.ceil(mppt.min / panel.vimp));
  let panelsPerString: number, warning: string | null = null;
  if (minPerStringByVimp > maxPerStringByVoc) {
    panelsPerString = maxPerStringByVoc;
    warning = `⚠️ لا يوجد عدد ألواح بالتوالي يحقق فولت تشغيل داخل نطاق MPPT (${mppt.min}–${mppt.max}V) لهذا الانفرتر مع لوح ${panel.brand} ${panel.power}W في نفس الوقت — تم استخدام ${panelsPerString} لوح بالتوالي كحد أقصى آمن (Voc)، لكن فولت التشغيل الفعلي (Vimp) قد يقل عن أدنى حد للـ MPPT، يلزم مراجعة يدوية أو تغيير موديل الانفرتر/اللوح.`;
  } else {
    panelsPerString = maxPerStringByVoc;
  }
  const arrays = Math.max(1, Math.ceil(minPanelsTotal / panelsPerString));
  return {
    panelsPerString, arrays,
    stringVimp: panelsPerString * panel.vimp, stringVoc: panelsPerString * panel.voc,
    mpptMin: mppt.min, mpptMax: mppt.max, warning,
  };
}
const INDUCTIVE_APPLIANCE_HINTS = ["تكييف", "مكيف", "ثلاجة", "فريزر", "مضخة", "موتور", "كمبريسور", "غسالة", "مروحة", "دينامو", "كمبروسر"];
function isLikelyInductiveAppliance(name: string): boolean {
  const n = String(name || "");
  return INDUCTIVE_APPLIANCE_HINTS.some((h) => n.includes(h));
}
function applianceSurgeMultiplier(a: any, og: any): number {
  if (a.surgeMultiplier != null && +a.surgeMultiplier > 0) return +a.surgeMultiplier;
  if (a.loadType === "resistive") return 1;
  if (a.loadType === "inductive") return og.inductiveSurgeMultiplier || 3;
  return isLikelyInductiveAppliance(a.name) ? (og.inductiveSurgeMultiplier || 3) : 1;
}

function standardBatteryVoltage(actualVoltage: number): 12 | 24 | 48 {
  if (actualVoltage < 18) return 12;
  if (actualVoltage < 36) return 24;
  return 48;
}
function getBatteryVoltageOptions(D: any): number[] {
  const cat = findCatalogCategory(D, "بطاريات ليثيوم");
  const stdVoltages = Array.from(new Set(
    cat.rows.map((r: any) => parseFloat(r[2])).filter((v: number) => v > 0).map(standardBatteryVoltage)
  )) as number[];
  return stdVoltages.sort((a, b) => a - b);
}
function getAllBatteryRows(D: any) {
  const cat = findCatalogCategory(D, "بطاريات ليثيوم");
  const allRows = cat.rows
    .map((r: any, idx: number) => ({
      model: r[0],
      voltage: Math.round(parseFloat(r[2]) * 10) / 10,
      current: parseFloat(r[1]),
      listPrice: parseFloat(r[3]),
      brand: rowBrand(cat, idx),
    }))
    .filter((r: any) => r.voltage > 0)
    .map((r: any) => ({ ...r, stdVoltage: standardBatteryVoltage(r.voltage), kwh: (r.current * r.voltage) / 1000 }));
  return { cat, allRows };
}
function getBatteryModelOptions(D: any) {
  const { allRows } = getAllBatteryRows(D);
  return allRows
    .map((r: any) => ({
      model: r.model, brand: r.brand, voltage: r.voltage, stdVoltage: r.stdVoltage,
      ah: r.current, kwh: Math.round(r.kwh * 100) / 100,
    }))
    .sort((a: any, b: any) => a.stdVoltage - b.stdVoltage || a.brand.localeCompare(b.brand) || a.ah - b.ah);
}
function pickCatalogBattery(D: any, nameplateKwhNeeded: number, requestedStandardVoltage?: number, requestedModel?: string, requestedBrand?: string, batteryMarkupPct?: number) {
  const { cat, allRows } = getAllBatteryRows(D);
  if (!allRows.length) throw new Error('لا يوجد أي موديل بطارية داخل كتالوج "بطاريات ليثيوم"');

  let unit: any;
  let parallelCount: number;
  if (requestedModel) {
    unit = allRows.find((r: any) => r.model === requestedModel);
    if (!unit) throw new Error(`الموديل "${requestedModel}" غير موجود داخل "بطاريات ليثيوم"`);
    parallelCount = Math.max(1, Math.ceil(nameplateKwhNeeded / unit.kwh));
  } else {
    const targetStdVoltage = requestedStandardVoltage && [12, 24, 48].includes(+requestedStandardVoltage)
      ? +requestedStandardVoltage
      : Math.max(...allRows.map((r: any) => r.stdVoltage));
    let candidates = allRows.filter((r: any) => r.stdVoltage === targetStdVoltage);
    if (!candidates.length) throw new Error(`لا يوجد أي موديل بطارية بفولت ${targetStdVoltage}V (استاندارد) داخل الكتالوج`);
    if (requestedBrand) {
      const brandCandidates = candidates.filter((r: any) => r.brand === requestedBrand);
      if (!brandCandidates.length) throw new Error(`لا يوجد أي موديل بطارية بماركة "${requestedBrand}" وفولت ${targetStdVoltage}V (استاندارد) داخل الكتالوج`);
      candidates = brandCandidates;
    }
    let best: { unit: any; count: number; totalSell: number } | null = null;
    for (const cand of candidates) {
      const count = Math.max(1, Math.ceil(nameplateKwhNeeded / cand.kwh));
      const pricing = resolveCatalogPricing(D, cat.category, cand.brand, cand.listPrice, batteryMarkupPct || 0);
      const totalSell = pricing.sell * count;
      if (!best || totalSell < best.totalSell - 1e-6 || (Math.abs(totalSell - best.totalSell) < 1e-6 && count < best.count)) {
        best = { unit: cand, count, totalSell };
      }
    }
    unit = best!.unit;
    parallelCount = best!.count;
  }

  return {
    unit, count: parallelCount, totalKwh: unit.kwh * parallelCount,
    seriesCount: 1, parallelCount, packVoltage: unit.voltage, busVoltage: unit.voltage, category: cat.category,
  };
}

// Manual quantity override for a BOM line (off-grid quote). Returns the
// calculated quantity unless the rep typed a valid positive number.
function applyQtyOverride(auto: number, override: any): number {
  const n = Number(override);
  if (override === null || override === undefined || override === "" || !isFinite(n) || n <= 0) return auto;
  return Math.min(500, Math.round(n));
}

function buildGenericItems(pushImpl: any, opts: {
  panel: any; totalPanels: number; calcKW: number; panelCostPerWatt: number; panelSellPerWatt: number;
  inverterLabel: string; inverterType: string; inverterCostBasis: number; inverterSell: number; inverterCount?: number;
  structureCost: number; structureSell: number; structureQty?: number;
  cablingCost: number; cablingSell: number;
  installCost: number; installSell: number;
  battery?: { unit: any; count: number; totalKwh: number; costBasis: number; sell: number; seriesCount?: number; parallelCount?: number; packVoltage?: number };
}) {
  const panelCost = opts.panelCostPerWatt * opts.calcKW * 1000;
  const panelSell = opts.panelSellPerWatt * opts.calcKW * 1000;
  pushImpl("panel", "ألواح الطاقة الشمسية", panelSell, panelCost, {
    type: `${opts.panel.brand} ${opts.panel.power}W أو ما يعادلها`, qty: `#${opts.totalPanels}#`,
    warranty: "12 سنة ضد عيوب الصناعة / 30 سنة ضد التناقص الإنتاجي عن %80",
  });
  const invCount = opts.inverterCount || 1;
  pushImpl("inverter", opts.inverterLabel, opts.inverterSell * invCount, opts.inverterCostBasis * invCount, {
    type: opts.inverterType, qty: `#${invCount}#`, warranty: "سنة واحدة",
  });
  if (opts.battery) {
    const sell = opts.battery.sell;
    const costBasis = opts.battery.costBasis;
    const wiring = (opts.battery.seriesCount || 1) > 1
      ? ` (${opts.battery.seriesCount} توالي × ${opts.battery.parallelCount} توازي = ${(opts.battery.packVoltage||0).toFixed(0)}V)`
      : ((opts.battery.parallelCount||1) > 1 ? ` (${opts.battery.parallelCount} توازي)` : '');
    pushImpl("battery", "بنك البطاريات (ليثيوم)", sell, costBasis, {
      type: `${opts.battery.unit.model} أو ما يعادلها${wiring}`, qty: `#${opts.battery.count}#`, warranty: "5 سنوات",
    });
  }
  pushImpl("structure", "الشاسيه/الحوامل", opts.structureSell, opts.structureCost, {
    type: "-", qty: `#${opts.structureQty ?? opts.totalPanels}#`, warranty: "عشر سنوات",
  });
  pushImpl("cabling", "الكابلات ولوحة الحماية", opts.cablingSell, opts.cablingCost, {
    type: "-", qty: "#1#", warranty: "سنة واحدة",
  });
  pushImpl("install", "التركيب والتشغيل", opts.installSell, opts.installCost, {
    type: "-", qty: "-", warranty: "عام واحد فقط من تاريخ التشغيل",
  });
}

function finalizeQuote(items: any[], discountFactor: number, D: any, manualDiscountAmt: number) {
  let sellTotal = 0, discountTotal = 0;
  for (const it of items) {
    if (!it.on) { it.discount = 0; it.net = 0; continue; }
    const margin = it.sell - it.costBasis;
    const discount = it.key === "panel" ? 0 : margin * discountFactor;
    it.discount = discount;
    it.net = it.sell - discount;
    sellTotal += it.sell;
    discountTotal += discount;
  }
  discountTotal = Math.round(discountTotal / 10) * 10;
  // حد أدنى صلب: السعر بعد كل الخصومات (قبل الضريبة) لا يقل عن التكلفة الفعلية للبنود المفعّلة.
  const floorCost = items.reduce((s: number, it: any) => (it.on ? s + it.costBasis : s), 0);
  discountTotal = Math.min(discountTotal, Math.max(0, sellTotal - floorCost));
  const netAfterDiscount = sellTotal - discountTotal;
  const maxManual = Math.max(0, Math.floor((netAfterDiscount - floorCost) * 100) / 100);
  const requestedManual = manualDiscountAmt || 0;
  const manualDiscount = Math.min(maxManual, requestedManual);
  const manualDiscountCapped = requestedManual > maxManual + 0.005;
  const netAfterManual = netAfterDiscount - manualDiscount;
  const vat = netAfterManual * D.vat;
  const finalTotal = netAfterManual + vat;
  return { sellTotal, discountTotal, netAfterDiscount, manualDiscountAmt: manualDiscount, manualDiscountCapped, netAfterManual, vat, finalTotal };
}

function computeOffgridQuote(D: any, inp: any) {
  const og = D.offgrid;
  const panel = inp.panel;
  const ov = inp.qtyOverrides || {};

  // Load profile = DAY energy (consumed while the panels are producing, fed
  // straight from the array) + NIGHT energy (served from the battery, which
  // the array must also recharge). dailyKwh is always day + night (24h total).
  //  - appliances mode: split from each appliance's dayHours / nightHours.
  //  - consumption mode with inp.dayKwh / inp.nightKwh: used as typed.
  //  - consumption mode with only inp.dailyKwh (legacy / saved quotes): the
  //    total is split using og.nightLoadRatioFallback (default 50/50).
  const apps: any[] = inp.appliances || [];
  let dayKwh: number, nightKwh: number;
  if (inp.method === "appliances") {
    dayKwh = apps.reduce((s: number, a: any) => s + ((+a.watts || 0) * (+a.dayHours || 0) * (+a.qty || 1)) / 1000, 0);
    nightKwh = apps.reduce((s: number, a: any) => s + ((+a.watts || 0) * (+a.nightHours || 0) * (+a.qty || 1)) / 1000, 0);
  } else {
    const hasSplit = [inp.dayKwh, inp.nightKwh].some((v: any) => v !== undefined && v !== null && v !== "");
    if (hasSplit) {
      dayKwh = Math.max(0, +inp.dayKwh || 0);
      nightKwh = Math.max(0, +inp.nightKwh || 0);
    } else {
      const total = Math.max(0, +inp.dailyKwh || 0);
      nightKwh = total * (og.nightLoadRatioFallback ?? 0.5);
      dayKwh = total - nightKwh;
    }
  }
  const dailyKwh = dayKwh + nightKwh;
  if (dailyKwh <= 0) throw new Error("الاستهلاك اليومي يجب أن يكون أكبر من صفر");

  const peakKw = inp.method === "appliances"
    ? apps.reduce((s: number, a: any) => s + ((+a.watts || 0) * (+a.qty || 1)) / 1000, 0)
    : dailyKwh / (og.peakLoadDivisor || 6);

  const autonomyDaysRaw = inp.autonomyDays;
  const autonomyDays = Math.max(
    0,
    (autonomyDaysRaw === undefined || autonomyDaysRaw === null || autonomyDaysRaw === "")
      ? (og.defaultAutonomyDays ?? 0)
      : (+autonomyDaysRaw || 0)
  );
  const nameplateBatteryKwh = (nightKwh + dailyKwh * autonomyDays) / og.batteryDoD;

  const inv = pickCatalogInverterMulti(D, peakKw, inp.inverterModel);
  const invPricing = resolveCatalogPricing(D, inv.category, inv.brand, inv.listPrice, og.inverterMarkupPct);
  const invVoltageClasses = getInverterVoltageClasses(D, inv.model);

  let surgeInfo: { totalRunningKw: number; largestSurgeApplianceName: string | null; largestSurgeExtraKw: number; requiredSurgeKw: number } | null = null;
  let requiredSurgeKw = peakKw;
  if (inp.method === "appliances" && apps.length) {
    const surgeApps = apps.map((a: any) => {
      const runningKw = ((+a.watts || 0) * (+a.qty || 1)) / 1000;
      const mult = applianceSurgeMultiplier(a, og);
      return { name: a.name || null, runningKw, extraSurgeKw: runningKw * Math.max(0, mult - 1) };
    });
    const totalRunningKw = surgeApps.reduce((s: number, a: any) => s + a.runningKw, 0);
    const largest = surgeApps.reduce((max: any, a: any) => (a.extraSurgeKw > max.extraSurgeKw ? a : max), { extraSurgeKw: 0, name: null });
    requiredSurgeKw = totalRunningKw + largest.extraSurgeKw;
    surgeInfo = { totalRunningKw, largestSurgeApplianceName: largest.name, largestSurgeExtraKw: largest.extraSurgeKw, requiredSurgeKw };
  }
  const inverterSurgeRatio = og.inverterSurgeRatio || 2;
  let inverterSurgeWarning: string | null = null;
  if (requiredSurgeKw > inv.kw * inverterSurgeRatio * inv.count) {
    const neededCount = Math.max(inv.count, Math.ceil(requiredSurgeKw / (inv.kw * inverterSurgeRatio)));
    const oldCount = inv.count;
    inv.count = neededCount;
    inv.totalKw = inv.kw * inv.count;
    inverterSurgeWarning = `⚠️ تيار البدء المطلوب (يعادل تقريبًا ${requiredSurgeKw.toFixed(2)} كيلوواط ذروة${surgeInfo?.largestSurgeApplianceName ? `، أكبره من "${surgeInfo.largestSurgeApplianceName}"` : ""}) يتجاوز قدرة الذروة لانفرتر ${inv.model} الواحد (${(inv.kw * inverterSurgeRatio).toFixed(2)} كيلوواط تقريبًا) — تم رفع عدد الوحدات من ${oldCount} إلى ${inv.count} لضمان تشغيل الحمل عند بدء التشغيل.`;
  }
  // Manual inverter-count override (applied AFTER the automatic surge sizing,
  // so the rep's number is what actually gets priced and drawn).
  const autoInverterCount = inv.count;
  inv.count = applyQtyOverride(inv.count, ov.inverter);
  inv.totalKw = inv.kw * inv.count;
  if (inv.count !== autoInverterCount && requiredSurgeKw > inv.kw * inverterSurgeRatio * inv.count) {
    inverterSurgeWarning = `⚠️ عدد الانفرترات المُعدَّل يدويًا (${inv.count}) أقل من المطلوب لتحمّل تيار البدء (~${requiredSurgeKw.toFixed(2)} كيلوواط ذروة) — الحد الأدنى الموصى به ${autoInverterCount} وحدة.`;
  }

  const requestedBatteryVoltage = [12, 24, 48].includes(+inp.batteryVoltage) ? (+inp.batteryVoltage as 12 | 24 | 48) : null;
  let standardVoltage: 12 | 24 | 48;
  let batteryVoltageWarning: string | null = null;
  if (requestedBatteryVoltage && invVoltageClasses.includes(requestedBatteryVoltage)) {
    standardVoltage = requestedBatteryVoltage;
  } else {
    standardVoltage = invVoltageClasses.includes(48) ? 48 : invVoltageClasses[invVoltageClasses.length - 1];
    if (requestedBatteryVoltage) {
      batteryVoltageWarning = `⚠️ فولت البطارية المُختار (${requestedBatteryVoltage}V) غير متوافق مع انفرتر ${inv.model} (يدعم فقط ${invVoltageClasses.join('/')}V) — تم تصحيحه تلقائيًا إلى ${standardVoltage}V لضمان توافق الأسلاك.`;
    }
  }

  const battery = pickCatalogBattery(D, nameplateBatteryKwh, standardVoltage, inp.batteryModel || undefined, inp.batteryBrand || undefined, og.batteryMarkupPct);
  if (inp.batteryModel && !invVoltageClasses.includes(battery.unit.stdVoltage)) {
    throw new Error(`موديل البطارية "${inp.batteryModel}" فولته ${battery.unit.stdVoltage}V، وانفرتر ${inv.model} يدعم فقط ${invVoltageClasses.join('/')}V — اختر موديل بطارية بفولت متوافق، أو غيّر موديل الانفرتر.`);
  }
  const batteryPricing = resolveCatalogPricing(D, battery.category, battery.unit.brand, battery.unit.listPrice, og.batteryMarkupPct);
  // Manual battery-count override: pricing, capacity and the day-chart all
  // derive from battery.count / battery.totalKwh below.
  const autoBatteryCount = battery.count;
  battery.count = applyQtyOverride(battery.count, ov.battery);
  battery.parallelCount = battery.count;
  battery.totalKwh = battery.unit.kwh * battery.count;

  const chargeLossFactor = og.chargeLossFactor || 1.04;
  const recoveryDays = og.recoveryDays || 3;
  const batteryBufferKwh = Math.max(0, battery.totalKwh * og.batteryDoD - nightKwh);
  // Array energy = DAY load (served directly) + NIGHT load (stored, with charge
  // losses) + extra battery capacity recovered over recoveryDays. The night
  // load is counted ONCE (previously the 24h total + night was used, which
  // counted the night load twice and oversized the array).
  const requiredArrayKw = (dayKwh + nightKwh * chargeLossFactor + batteryBufferKwh / recoveryDays) / (og.sunHours * og.systemEfficiency);
  const minTotalPanels = Math.max(1, Math.ceil((requiredArrayKw * 1000) / panel.power));

  const mpptRange = getInverterMpptRange(D, inv.model);
  const stringConfig = pickPanelStringConfig(panel, mpptRange, minTotalPanels);
  const autoTotalPanels = stringConfig.panelsPerString * stringConfig.arrays; // rounded up to whole strings
  // Manual panel-count override. The exact number the rep typed is what gets
  // priced and drawn; strings are rounded up to cover it, and a note is added
  // if it doesn't divide evenly into full strings.
  const totalPanels = applyQtyOverride(autoTotalPanels, ov.panel);
  const arrays = totalPanels === autoTotalPanels
    ? stringConfig.arrays
    : Math.max(1, Math.ceil(totalPanels / stringConfig.panelsPerString));
  let stringConfigWarning: string | null = stringConfig.warning;
  if (totalPanels !== autoTotalPanels && totalPanels % stringConfig.panelsPerString !== 0) {
    stringConfigWarning = (stringConfigWarning ? stringConfigWarning + " " : "") +
      `⚠️ عدد الألواح المُعدَّل (${totalPanels}) لا يقبل القسمة على ${stringConfig.panelsPerString} لوح/سلسلة — السلسلة الأخيرة ناقصة، يلزم مراجعة توزيع السلاسل يدويًا.`;
  }
  const calcKW = (totalPanels * panel.power) / 1000;
  const structureQty = applyQtyOverride(totalPanels, ov.structure);

  const invMaxPvKw = getInverterMaxPvKw(D, inv.model);
  const PV_OVERSIZE_TOLERANCE = 1.30;
  let pvArrayOversizeWarning: string | null = null;
  if (invMaxPvKw) {
    const toleratedPvKw = invMaxPvKw * PV_OVERSIZE_TOLERANCE * inv.count;
    if (calcKW > toleratedPvKw) {
      const biggerModel = getInverterCatalogRows(D)
        .filter((r: any) => r.kw > inv.kw)
        .find((r: any) => {
          const rMaxPv = getInverterMaxPvKw(D, r.model);
          return rMaxPv == null || calcKW <= rMaxPv * PV_OVERSIZE_TOLERANCE;
        });
      const maxPanelWatts = Math.floor(invMaxPvKw * PV_OVERSIZE_TOLERANCE * inv.count * 1000);
      pvArrayOversizeWarning = `⚠️ حجم الألواح المحسوب (${calcKW.toFixed(2)} كيلوواط) يتجاوز أقصى قدرة ألواح مسموح توصيلها على انفرتر ${inv.model} حتى مع هامش تجاوز معتاد (${invMaxPvKw} كيلوواط × ${inv.count} وحدة × ${PV_OVERSIZE_TOLERANCE} = ${toleratedPvKw.toFixed(2)} كيلوواط كحد أقصى) — لا يمكن حل ذلك بإضافة انفرتر ثانٍ لنفس الألواح (توصيل غير سليم كهربائيًا)، فالمطلوب إما استخدام لوح بقدرة ${maxPanelWatts} وات أو أقل، أو رفع قدرة الانفرتر إلى ${biggerModel ? `${biggerModel.kw} كيلوواط (${biggerModel.model})` : "موديل أعلى غير متوفر حاليًا في الكتالوج"}.`;
    }
  }

  const invMaxChargeA = getInverterMaxChargeCurrentA(D, inv.model);
  let batteryChargingWarning: string | null = null;
  let suggestedExtraCharger: { model: string; maxChargeA: number; count: number } | null = null;
  if (invMaxChargeA && battery.unit.current > 0) {
    const totalChargeA = invMaxChargeA * inv.count;
    const maxPacksPerCharger = Math.max(1, Math.floor(totalChargeA / battery.unit.current));
    if (battery.parallelCount > maxPacksPerCharger) {
      const extraPacks = battery.parallelCount - maxPacksPerCharger;
      const neededExtraChargeA = extraPacks * battery.unit.current;
      const candidateRows = getInverterCatalogRows(D).filter((r: any) => getInverterVoltageClasses(D, r.model).includes(standardVoltage));
      let bestExtra: any = null;
      for (const r of candidateRows) {
        const ca = getInverterMaxChargeCurrentA(D, r.model);
        if (ca && ca >= neededExtraChargeA && (!bestExtra || r.kw < bestExtra.kw)) bestExtra = { ...r, maxChargeA: ca };
      }
      suggestedExtraCharger = bestExtra ? { model: bestExtra.model, maxChargeA: bestExtra.maxChargeA, count: 1 } : null;
      batteryChargingWarning = `⚠️ انفرتر ${inv.model} (أقصى تيار شحن ${invMaxChargeA}A للوحدة${inv.count > 1 ? `، × ${inv.count} وحدة = ${totalChargeA}A إجمالي` : ""}) يقدر يشحن بمعدل كامل ${maxPacksPerCharger} بطارية بس من موديل ${battery.unit.model} (${battery.unit.current}A لكل بطارية)، وانت محتاج ${battery.parallelCount} على التوازي — الشحن هيبقى أبطأ من المعدل الكامل للبطاريات الزيادة.` +
        (suggestedExtraCharger ? ` يُنصح بإضافة شاحن/انفرتر ${suggestedExtraCharger.model} (أقصى تيار شحن ${suggestedExtraCharger.maxChargeA}A) لشحن الـ ${extraPacks} بطارية الإضافية بمعدل كامل.` : ` لا يوجد حاليًا موديل انفرتر مناسب في الكتالوج لشحن الفائض — يرجى المراجعة اليدوية.`);
    }
  }

  const ogToggles = inp.toggles || {};
  const ogOn = (key: string) => ogToggles[key] !== false; // default true unless explicitly false
  const items: any[] = [];
  const push = (key: string, label: string, sell: number, costBasis: number, meta: any = {}) => {
    const isOn = ogOn(key);
    items.push({
      key, label, on: isOn, sell: isOn ? sell : 0, costBasis,
      type: meta.type || "-", qty: isOn ? (meta.qty || "-") : "لا يوجد", warranty: isOn ? (meta.warranty || "-") : "لا يوجد",
    });
  };

  const panelPr = panelPricing(D, panel);
  buildGenericItems(push, {
    panel, totalPanels, calcKW, panelCostPerWatt: panelPr.costPerWatt, panelSellPerWatt: panelPr.sellPerWatt,
    inverterLabel: "شاحن/انفرتر هجين MPPT", inverterType: `${inv.model} أو ما يعادله`,
    inverterCostBasis: invPricing.costBasis, inverterSell: invPricing.sell, inverterCount: inv.count,
    structureCost: structureQty * og.structurePerPanelCost, structureSell: structureQty * og.structurePerPanelSell, structureQty,
    cablingCost: og.cablingFixedCost, cablingSell: og.cablingFixedSell,
    installCost: calcKW * og.installPerKwCost, installSell: calcKW * og.installPerKwSell,
    battery: { ...battery, costBasis: batteryPricing.costBasis * battery.count, sell: batteryPricing.sell * battery.count },
  });

  const totals = finalizeQuote(items, inp.discountFactor, D, inp.specialDiscountAmt);
  const invSurgeKw = inv.kw * inverterSurgeRatio * inv.count;
  const qtyOverridden =
    totalPanels !== autoTotalPanels || inv.count !== autoInverterCount ||
    battery.count !== autoBatteryCount || structureQty !== totalPanels;
  return {
    dailyKwh, dayKwh, nightKwh, peakKw, actualKw: calcKW, totalPanels,
    invKw: inv.kw, invModel: inv.model, invCount: inv.count, invTotalKw: inv.totalKw, invSurgeKw,
    invVoltageClasses, batteryVoltageWarning,
    requiredSurgeKw, surgeInfo, inverterSurgeWarning,
    invMaxPvKw, pvArrayOversizeWarning,
    invMaxChargeA, batteryChargingWarning, suggestedExtraCharger,
    panelsPerString: stringConfig.panelsPerString, arrays,
    stringVimp: stringConfig.stringVimp, stringVoc: stringConfig.stringVoc,
    mpptMin: stringConfig.mpptMin, mpptMax: stringConfig.mpptMax, stringConfigWarning,
    nameplateBatteryKwh: battery.totalKwh, autonomyDays,
    batterySeriesCount: battery.seriesCount, batteryParallelCount: battery.parallelCount,
    batteryUnitVoltage: battery.unit.voltage, batteryPackVoltage: battery.packVoltage,
    batteryUnitKwh: battery.unit.kwh, batteryCount: battery.count, batteryStandardVoltage: standardVoltage,
    batteryModel: battery.unit.model, batteryBrand: battery.unit.brand, batteryAh: battery.unit.current,
    chargeLossFactor, recoveryDays, batteryBufferKwh,
    sunHours: og.sunHours, systemEfficiency: og.systemEfficiency,
    autoQty: { panel: autoTotalPanels, inverter: autoInverterCount, battery: autoBatteryCount, structure: totalPanels },
    qtyOverrideNotice: qtyOverridden
      ? "تم تعديل كمية بند واحد أو أكثر يدويًا عن الكمية المحسوبة تلقائيًا — الأسعار والتحذيرات الفنية أعلاه محسوبة على أساس الكميات المعدَّلة، فيرجى التأكد من أنها تغطي احتياج الموقع فعليًا بناءً على تقييمك الفني."
      : null,
    items, ...totals, sarPerKW: totals.finalTotal / calcKW,
  };
}

function computeOngridQuote(D: any, inp: any) {
  const ng = D.ongrid;
  const panel = inp.panel;

  let systemKw: number;
  if (inp.method === "kw") {
    systemKw = +inp.systemKw || 0;
  } else {
    const monthlyKwh = inp.method === "bill" ? (+inp.billSar || 0) / ng.tariffRate : (+inp.monthlyKwh || 0);
    const annualKwh = monthlyKwh * 12;
    systemKw = annualKwh / (ng.sunHours * 365 * ng.performanceRatio);
  }
  if (systemKw <= 0) throw new Error("قدرة المنظومة المحسوبة يجب أن تكون أكبر من صفر — راجع المدخلات");

  const totalPanels = Math.max(1, Math.ceil((systemKw * 1000) / panel.power));
  const calcKW = (totalPanels * panel.power) / 1000;

  const inv = pickCatalogInverter(D, calcKW);
  const invPricing = resolveCatalogPricing(D, inv.category, inv.brand, inv.listPrice, ng.inverterMarkupPct);

  const items: any[] = [];
  const push = (key: string, label: string, sell: number, costBasis: number, meta: any = {}) =>
    items.push({ key, label, on: true, sell, costBasis, type: meta.type || "-", qty: meta.qty || "-", warranty: meta.warranty || "-" });

  const panelPr = panelPricing(D, panel);
  buildGenericItems(push, {
    panel, totalPanels, calcKW, panelCostPerWatt: panelPr.costPerWatt, panelSellPerWatt: panelPr.sellPerWatt,
    inverterLabel: "الانفرتر", inverterType: `${inv.model} أو ما يعادله`,
    inverterCostBasis: invPricing.costBasis, inverterSell: invPricing.sell,
    structureCost: totalPanels * ng.structurePerPanelCost, structureSell: totalPanels * ng.structurePerPanelSell,
    cablingCost: ng.cablingFixedCost, cablingSell: ng.cablingFixedSell,
    installCost: calcKW * ng.installPerKwCost, installSell: calcKW * ng.installPerKwSell,
  });
  if (ng.netMeteringFeeCost || ng.netMeteringFeeSell) {
    push("netmetering", "رسوم صافي القياس", ng.netMeteringFeeSell, ng.netMeteringFeeCost, { type: "-", qty: "#1#", warranty: "-" });
  }

  const totals = finalizeQuote(items, inp.discountFactor, D, inp.specialDiscountAmt);
  return {
    actualKw: calcKW, totalPanels, invKw: inv.kw,
    items, ...totals, sarPerKW: totals.finalTotal / calcKW,
  };
}

function resolveOffgridOngridInput(D: any, rawInput: any) {
  const panel = D.panels[rawInput.panelIdx];
  if (!panel) throw new Error("invalid panelIdx");
  const tierIdx = (rawInput.discountTierIdx ?? D.defaultDiscountIdx ?? 1);
  const tier = D.discountTiers[tierIdx] || D.discountTiers[D.defaultDiscountIdx ?? 1];
  return { ...rawInput, panel, discountFactor: tier.factor };
}

function findExactCatalogRow(D: any, categoryNameIncludes: string, model: string) {
  const cat = findCatalogCategory(D, categoryNameIncludes);
  const idx = cat.rows.findIndex((r: any) => r[0] === model);
  if (idx === -1) throw new Error(`الموديل "${model}" غير موجود`);
  const row = cat.rows[idx];
  const priceIdx = categoryNameIncludes === "بطاريات ليثيوم" ? 3 : cat.columns.length - 2;
  return { model: row[0], listPrice: parseFloat(row[priceIdx]), category: cat.category, brand: rowBrand(cat, idx) };
}

function computeReadySystemPrice(D: any, inp: {
  panelCount: number; panelIdx?: number;
  inverterModel: string | null; batteryModel: string; batteryCount: number;
}) {
  const og = D.offgrid;
  const panel = D.panels[inp.panelIdx ?? og.panelIdx ?? 0];
  if (!panel) throw new Error("invalid panelIdx");
  const panelPr = panelPricing(D, panel);
  const panelCost = inp.panelCount * panel.power * panelPr.costPerWatt;
  const panelSell = inp.panelCount * panel.power * panelPr.sellPerWatt;

  let inverterCostBasis = 0, inverterSell = 0;
  if (inp.inverterModel) {
    const inv = findExactCatalogRow(D, "انفرتر", inp.inverterModel);
    const invPricing = resolveCatalogPricing(D, inv.category, inv.brand, inv.listPrice, og.inverterMarkupPct);
    inverterCostBasis = invPricing.costBasis;
    inverterSell = invPricing.sell;
  }

  const bat = findExactCatalogRow(D, "بطاريات ليثيوم", inp.batteryModel);
  const batPricing = resolveCatalogPricing(D, bat.category, bat.brand, bat.listPrice, og.batteryMarkupPct);
  const batteryCostBasis = batPricing.costBasis * inp.batteryCount;
  const batterySell = batPricing.sell * inp.batteryCount;

  const cablingSell = og.cablingFixedSell;
  const sellTotal = panelSell + inverterSell + batterySell + cablingSell;
  const priceSar = Math.round(sellTotal * (1 + D.vat));

  return {
    priceSar,
    breakdown: {
      panelCost: Math.round(panelCost),
      inverterCostBasis, inverterSell: Math.round(inverterSell),
      batteryCostBasis, batterySell: Math.round(batterySell),
      cablingSell, sellTotal: Math.round(sellTotal), vat: D.vat,
    },
  };
}


Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS_HEADERS });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  let body: any;
  try { body = await req.json(); } catch { return json({ error: "invalid JSON body" }, 400); }

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  if (body.action === "hash-password") {
    if (!body.password) return json({ error: "password required" }, 400);
    return json({ hash: await sha256Hex(body.password) });
  }

  const { data: cfgRow, error: cfgErr } = await supabase
    .from("pricing_config").select("data").eq("id", 1).single();
  if (cfgErr || !cfgRow) return json({ error: "pricing config not found" }, 500);
  const D = cfgRow.data;
  await loadWarrantyCtx(supabase);

  // Internal, server-to-server ONLY (never reachable from a browser): lets
  // invoice-api turn a customer's raw calculator quote back into real,
  // priced line items for an invoice, by re-running the SAME pricing
  // engine on the exact inputs (hp/panel/toggles) that were saved with it
  // — the quotes table never stored an itemized breakdown, only the total.
  // Guarded by SESSION_SECRET (a server-only env var, never sent to any
  // client) instead of an admin/rep token, since there is no logged-in
  // person on this side of the call.
  if (body.action === "internal-recompute-quote-items") {
    if (body.internalSecret !== Deno.env.get("SESSION_SECRET")) return json({ error: "forbidden" }, 403);
    let inp: any;
    const snapshotForCompute = { ...body.snapshot, discountTierIdx: body.snapshot?.discountOverrideIdx ?? undefined };
    try { inp = resolveInput(D, snapshotForCompute); } catch (e) { return json({ error: (e as Error).message }, 400); }
    try {
      const q = computeQuote(D, inp, Number(body.snapshot?.minMarginPct) || 0);
      return json({
        ok: true,
        finalTotal: q.finalTotal,
        items: q.items.filter((it: any) => it.on).map((it: any) => ({ label: it.label, sell: it.sell, qty: it.qty })),
      });
    } catch (e) { return json({ error: (e as Error).message }, 400); }
  }

  async function getAdminSecretRow(): Promise<{ password_hash: string; session_version: number } | null> {
    const { data, error } = await supabase.from("admin_secret").select("password_hash, session_version").eq("id", 1).single();
    if (error || !data || !data.password_hash) return null;
    return data;
  }

  async function checkAdminPassword(pw: string | undefined): Promise<boolean> {
    if (!pw) return false;
    const row = await getAdminSecretRow();
    if (!row) return false;
    return (await sha256Hex(pw)) === row.password_hash;
  }

  async function checkAdminToken(token: string | undefined): Promise<boolean> {
    const payload = await readToken(token);
    if (!payload || payload.sub !== "admin") return false;
    const row = await getAdminSecretRow();
    if (!row) return false;
    return payload.ver === row.session_version;
  }

  if (body.action === "admin-login") {
    if (!(await checkAdminPassword(body.adminPassword))) return json({ error: "wrong admin password" }, 401);
    const row = await getAdminSecretRow();
    const ttl = body.rememberMe ? 14 * 24 * 3600 : 4 * 3600;
    const token = await issueToken("admin", row!.session_version, ttl);
    return json({ ok: true, token });
  }

  if (body.action === "admin-config") {
    if (!(await checkAdminToken(body.adminToken))) return json({ error: "admin session expired" }, 401);
    return json({ config: D });
  }

  const SECTION_CONFIG_KEYS: Record<string, string[]> = {
    pricing: ["cableHighMultiplier", "cableLowMultiplier", "cableMarkup", "cablePerMeter", "combinerHeadroom",
      "combinerMinSpareStrings", "concretePerUnit", "defaultDiscountIdx", "defaultPanelKey",
      "discountTiers", "earthingPerUnit",
      "elecInstallPerPanel", "flexTubePerUnit", "hpCapacityRatio", "mc4PerUnit",
      "mechInstallPerPanel", "panelMarginPerWatt", "panels", "reactorMarkupPct", "steelPanelPerHP", "structurePriceFixed", "structurePriceRotational",
      "transportMinimum", "transportPerTrip", "vat"],
    calcs: ["offgrid", "ongrid", "feas"],
    products: ["bomItemImages", "productCatalog", "readyOffgridSystems", "readyOngridSystems"],
    portfolio: ["portfolio"],
  };

  if (body.action === "update-config") {
    if (await checkAdminToken(body.adminToken)) {
      if (Array.isArray(body.config?.discounts)) {
        for (const d of body.config.discounts) {
          const supplierPct = Number(d.supplierDiscountPct) || 0;
          const sellPct = Number(d.sellDiscountPct) || 0;
          if (sellPct > supplierPct) {
            return json({ error: `خصم البيع (${d.category || ""} / ${d.brand || ""}) لازم يكون أقل من أو يساوي خصم المورد` }, 400);
          }
        }
      }
      const { error } = await supabase.from("pricing_config")
        .update({ data: body.config, updated_at: new Date().toISOString() }).eq("id", 1);
      if (error) return json({ error: error.message }, 500);
      return json({ ok: true });
    }
    const rep = await checkRepToken(body.token);
    const section = body.section as string;
    const allowedKeys = SECTION_CONFIG_KEYS[section];
    if (!rep || !allowedKeys) return json({ error: "admin session expired" }, 401);
    if (!rep.permissions || !rep.permissions[section]) return json({ error: "ليس لديك صلاحية تعديل هذا القسم" }, 403);
    const merged: any = { ...D };
    for (const k of allowedKeys) {
      if (body.config && Object.prototype.hasOwnProperty.call(body.config, k)) merged[k] = body.config[k];
    }
    const { error } = await supabase.from("pricing_config")
      .update({ data: merged, updated_at: new Date().toISOString() }).eq("id", 1);
    if (error) return json({ error: error.message }, 500);
    return json({ ok: true });
  }

  if (body.action === "rep-config") {
    const rep = await checkRepToken(body.token);
    if (!rep) return json({ error: "الجلسة منتهية، الرجاء تسجيل الدخول مجددًا" }, 401);
    const out: any = {};
    for (const [section, keys] of Object.entries(SECTION_CONFIG_KEYS)) {
      if (!rep.permissions || !rep.permissions[section]) continue;
      for (const k of keys) out[k] = (D as any)[k];
    }
    return json({ config: out, permissions: rep.permissions || {} });
  }

  if (body.action === "change-admin-password") {
    if (!(await checkAdminToken(body.adminToken))) return json({ error: "admin session expired" }, 401);
    if (!body.newPassword || body.newPassword.length < 6) return json({ error: "new password too short" }, 400);
    const row = await getAdminSecretRow();
    const newVer = (row?.session_version || 1) + 1;
    const { error } = await supabase.from("admin_secret")
      .update({ password_hash: await sha256Hex(body.newPassword), session_version: newVer, updated_at: new Date().toISOString() })
      .eq("id", 1);
    if (error) return json({ error: error.message }, 500);
    const token = await issueToken("admin", newVer, 4 * 3600);
    return json({ ok: true, token });
  }

  if (body.action === "admin-view") {
    if (!(await checkAdminToken(body.adminToken))) return json({ error: "admin session expired" }, 401);
    let inp: any;
    try { inp = resolveInput(D, body.input); } catch (e) { return json({ error: (e as Error).message }, 400); }
    const q = computeQuote(D, inp);
    return json({ config: D, quote: adminView(q) });
  }

  // عدة عروض في طلب واحد (مقارنة الألواح): Supabase بيحدّ عدد النداءات بين الدوال، فبنحسبها كلها هنا بنفس المحرّك.
  // من غير adminToken بيرجع نفس عرض البيع العام (زي action "quote") من غير تكلفة.
  if (body.action === "quote-batch") {
    const admin = !!body.adminToken;
    if (admin && !(await checkAdminToken(body.adminToken))) return json({ error: "admin session expired" }, 401);
    const inputs = body.inputs;
    if (!Array.isArray(inputs) || inputs.length > 100) return json({ error: "inputs must be an array of up to 100" }, 400);
    return json({
      results: inputs.map((raw: any) => {
        try {
          const q = computeQuote(D, resolveInput(D, raw));
          return { quote: admin ? adminView(q) : publicView(q) };
        } catch (e) { return { error: (e as Error).message }; }
      }),
    });
  }

  if (body.action === "cart-admin-view") {
    if (!(await checkAdminToken(body.adminToken))) return json({ error: "admin session expired" }, 401);
    const items = Array.isArray(body.items) ? body.items : [];
    const limits: any = cartLimits(D, items);
    const fin = cartFinancials(D, {
      items, extras: Array.isArray(body.extras) ? body.extras : [],
      specialDiscountAmt: body.specialDiscountAmt, subtotal: body.subtotal, vat: body.vat, total: body.total,
    });
    return json({ fin, limits: { itemsSell: limits.itemsSell, itemsCost: limits.itemsCost, maxDiscount: limits.maxDiscount, uncatalogued: limits.uncatalogued } });
  }

  if (body.action === "offgrid-admin-view") {
    if (!(await checkAdminToken(body.adminToken))) return json({ error: "admin session expired" }, 401);
    let inp: any;
    try { inp = resolveOffgridOngridInput(D, body.input); } catch (e) { return json({ error: (e as Error).message }, 400); }
    let q: any;
    try { q = computeOffgridQuote(D, inp); } catch (e) { return json({ error: (e as Error).message }, 400); }
    return json({ config: D, quote: adminView(q) });
  }

  if (body.action === "ongrid-admin-view") {
    if (!(await checkAdminToken(body.adminToken))) return json({ error: "admin session expired" }, 401);
    let inp: any;
    try { inp = resolveOffgridOngridInput(D, body.input); } catch (e) { return json({ error: (e as Error).message }, 400); }
    let q: any;
    try { q = computeOngridQuote(D, inp); } catch (e) { return json({ error: (e as Error).message }, 400); }
    return json({ config: D, quote: adminView(q) });
  }

  async function checkRep(username: string | undefined, password: string | undefined) {
    if (!username || !password) return null;
    const { data, error } = await supabase.from("reps")
      .select("username, password_hash, display_name, active, session_version, permissions").eq("username", username).single();
    if (error || !data || !data.active) return null;
    if ((await sha256Hex(password)) !== data.password_hash) return null;
    return { username: data.username, displayName: data.display_name, sessionVersion: data.session_version, permissions: data.permissions || {} };
  }

  async function checkRepToken(token: string | undefined) {
    const payload = await readToken(token);
    if (!payload || !payload.sub.startsWith("rep:")) return null;
    const username = payload.sub.slice(4);
    const { data, error } = await supabase.from("reps")
      .select("username, display_name, active, session_version, permissions").eq("username", username).single();
    if (error || !data || !data.active) return null;
    if (payload.ver !== data.session_version) return null;
    return { username: data.username, displayName: data.display_name, permissions: data.permissions || {} };
  }

  // Normalizes any phone number the calculator/CRM might type into the SAME
  // canonical Saudi local-dialing format used everywhere in this app: a
  // leading "0" followed by the 9-digit subscriber number (e.g.
  // "0561274344"). Accepts input with or without a "+966"/"966"/"00966"
  // country-code prefix, with or without the leading 0, with spaces,
  // dashes, etc. — all collapse to the same key so the SAME customer is
  // always matched/deduped regardless of how the number was typed.
  //
  // IMPORTANT: this must stay byte-for-byte in sync with the phoneKey() in
  // crm-api/index.ts and invoice-api/index.ts — all three functions write
  // into the shared customers/quotes tables and MUST normalize identically,
  // or the same customer ends up as two different rows (this happened once
  // in production: this file used to just keep the last 9 digits, dropping
  // the leading 0, while the CRM kept it — same person, two customer rows).
  function phoneKey(raw: string) {
    let digits = (raw || "").replace(/\D/g, "");
    if (digits.startsWith("00966")) digits = digits.slice(5);
    else if (digits.startsWith("966") && digits.length > 9) digits = digits.slice(3);
    if (digits.length === 9) digits = "0" + digits;
    return digits;
  }

  async function upsertCustomer(name: string, phone: string, repUsername: string | null): Promise<number | null> {
    if (!phone) return null;
    const now = new Date().toISOString();
    const { data: existing } = await supabase.from("customers")
      .select("id, quotes_count").eq("phone", phone).maybeSingle();
    if (existing) {
      const upd: any = { quotes_count: (existing.quotes_count || 0) + 1, last_quote_at: now, updated_at: now };
      if (name) upd.name = name;
      if (repUsername) upd.rep_username = repUsername;
      await supabase.from("customers").update(upd).eq("id", existing.id);
      return existing.id;
    }
    const { data: inserted, error } = await supabase.from("customers")
      .insert({ name: name || "", phone, rep_username: repUsername, quotes_count: 1, first_quote_at: now, last_quote_at: now, updated_at: now })
      .select("id").single();
    if (error || !inserted) return null;
    return inserted.id;
  }

  if (body.action === "rep-login") {
    const rep = await checkRep(body.username, body.password);
    if (!rep) return json({ error: "بيانات الدخول غير صحيحة" }, 401);
    const ttl = body.rememberMe ? 14 * 24 * 3600 : 12 * 3600;
    const token = await issueToken(`rep:${rep.username}`, rep.sessionVersion, ttl);
    return json({ ok: true, displayName: rep.displayName, token, permissions: rep.permissions });
  }

  if (body.action === "find-client") {
    const rep = await checkRepToken(body.token);
    if (!rep) return json({ error: "الجلسة منتهية، الرجاء تسجيل الدخول مجددًا" }, 401);
    const phone = phoneKey(body.phone);
    if (phone.length < 5) return json({ matches: [] });

    const cols = "rep_display_name, client_name, client_phone, hp, final_total, snapshot, created_at";
    const rawDigits = (body.phone || "").replace(/\D/g, "");
    const { data, error } = await supabase.from("quotes").select(cols)
      .or(`client_phone.eq.${phone},client_phone.eq.${rawDigits}`)
      .order("created_at", { ascending: false }).limit(20);
    if (error) return json({ error: error.message }, 500);

    const invBrands = getInverterBrands(D);
    const matches = (data || []).map((m: any) => {
      const s = m.snapshot || {};
      const panel = D.panels[s.panelIdx];
      const invBrand = invBrands[s.inverterBrandIdx ?? 0];
      return {
        ...m,
        panelLabel: panel ? `${panel.brand} ${panel.power}W` : "-",
        invBrandLabel: invBrand ? invBrand.brand : "-",
        structureType: s.structureType === "ROTATIONAL" ? "متحرك" : "ثابت",
      };
    });
    return json({ matches });
  }

  if (body.action === "save-quote") {
    let repUsername: string | null = null, repDisplayName = "الحاسبة الآلية (تسعير مباشر من العميل)";
    if (!body.guest && body.adminToken) {
      // أدمن بيسجل عرض من الـ CRM (نافذة العرض الجديد)
      if (!(await checkAdminToken(body.adminToken))) return json({ error: "admin session expired" }, 401);
      repUsername = null; repDisplayName = "الأدمن"; // مفيش rep_username عشان ما نغيّرش مندوب العميل
    } else if (!body.guest) {
      const rep = await checkRepToken(body.token);
      if (!rep) return json({ error: "الجلسة منتهية، الرجاء تسجيل الدخول مجددًا" }, 401);
      repUsername = rep.username; repDisplayName = rep.displayName;
    }
    // Product-cart quotes: never trust the browser's unit prices or discount.
    // Rejects (409/403) instead of silently changing a price; the client shows
    // the message and keeps the quote unsaved.
    if (body.snapshot && body.snapshot.type === "product-cart") {
      const discountAuthorized = !body.guest && (!!body.adminToken || await checkAdminToken(body.discountAdminToken));
      const g = guardCartSnapshot(D, body.snapshot, discountAuthorized);
      if (g.error) {
        console.warn("cart guard rejected:", g.code);
        return json({ error: g.error, code: g.code, maxDiscount: g.maxDiscount, changed: g.changed }, g.code === "discount-locked" ? 403 : 409);
      }
    }

    const phone = phoneKey(body.clientPhone);
    const customerId = await upsertCustomer(body.clientName || "", phone, repUsername);

    // Freeze the priced quote AT SAVE TIME. The pump calculator only sends its
    // inputs (hp / panel / toggles) — if prices change later, re-running the
    // engine would give different numbers than the customer was quoted.
    //  - frozenItems : label / sell / qty per line (used by invoice-api)
    //  - frozenQuote : the full customer-facing view (type, qty, warranty per
    //    line + the totals) so the CRM can show the quote in detail and re-print
    //    it exactly as the customer received it.
    // Contains selling prices only — never cost / margin. Never blocks saving.
    // The reference code (QL-YYYYMM-NNNN) and the descriptive QL code are
    // stamped by the DB trigger quotes_stamp_codes on INSERT.
    let snapshotToSave: any = body.snapshot || null;
    try {
      const s0: any = body.snapshot;
      if (s0 && s0.hp != null && s0.panelIdx != null && s0.type !== "product-cart") {
        const inpF = resolveInput(D, { ...s0, discountTierIdx: s0.discountOverrideIdx ?? undefined });
        const qF = computeQuote(D, inpF);
        snapshotToSave = {
          ...s0,
          minMarginPct: MIN_MARGIN_PCT,
          frozenItems: qF.items.filter((it: any) => it.on).map((it: any) => ({ label: it.label, sell: it.sell, qty: it.qty })),
          frozenTotal: qF.finalTotal,
          frozenAt: new Date().toISOString(),
          frozenQuote: {
            items: qF.items.map((it: any) => ({ key: it.key, label: it.label, on: it.on, sell: it.sell, type: it.type, qty: it.qty, warranty: it.warranty })),
            sellTotal: qF.sellTotal, discountTotal: qF.discountTotal, manualDiscountAmt: qF.manualDiscountAmt,
            netAfterManual: qF.netAfterManual, vat: qF.vat, finalTotal: qF.finalTotal,
            panelLabel: `${inpF.panel.brand} ${inpF.panel.power}W`, invKW: qF.invKW, invBrandName: qF.invBrandName,
            totalPanels: qF.totalPanels, calcKW: qF.calcKW, hp: inpF.hp,
          },
        };
        // حماية: لو إجمالي المتصفح مختلف عن إعادة الحساب من الـ snapshot، نعلّم العرض (بدون ما نمنع الحفظ)
        const sent = Math.round(Number(body.finalTotal) || 0);
        if (sent && Math.abs(sent - Math.round(qF.finalTotal)) > 1) {
          snapshotToSave.priceMismatch = { browserTotal: sent, serverTotal: Math.round(qF.finalTotal) };
          console.warn("save-quote price mismatch", sent, Math.round(qF.finalTotal));
        }
      }
    } catch (_e) { /* keep the original snapshot */ }

    const { data: saved, error } = await supabase.from("quotes").insert({
      rep_username: repUsername,
      rep_display_name: repDisplayName,
      client_name: body.clientName || "",
      client_phone: phone,
      hp: body.hp || null,
      final_total: body.finalTotal || null,
      snapshot: snapshotToSave,
      customer_id: customerId,
    }).select("id, ref_code, ql_code").single();
    if (error) return json({ error: error.message }, 500);
    // نسخة التكاليف والهامش وقت العرض (للأدمن فقط) — ما بتعطّلش الحفظ لو فشلت
    try {
      const fin = computeFinancialsFromSnapshot(D, snapshotToSave);
      if (fin && saved?.id) {
        const { error: fe } = await supabase.from("quote_financials").insert({ quote_id: saved.id, financials: fin });
        if (fe) console.error("quote_financials insert:", fe.message);
      }
    } catch (e) { console.error("quote_financials:", (e as Error).message); }
    return json({ ok: true, refCode: saved?.ref_code || null, qlCode: saved?.ql_code || null });
  }

  if (body.action === "admin-quote-financials") {
    if (!(await checkAdminToken(body.adminToken))) return json({ error: "admin session expired" }, 401);
    if (!body.quoteId) return json({ error: "quoteId required" }, 400);
    const { data: qrow, error: qe } = await supabase.from("quotes")
      .select("id, ref_code, created_at, final_total, hp, snapshot, client_name, client_phone, rep_display_name")
      .eq("id", body.quoteId).single();
    if (qe || !qrow) return json({ error: "quote not found" }, 404);
    let frozen: any = null;
    try {
      const { data: fr } = await supabase.from("quote_financials").select("financials, captured_at").eq("quote_id", body.quoteId).maybeSingle();
      if (fr) frozen = fr.financials;
    } catch (_e) { /* الجدول لسه ما اتعملش */ }
    const current = computeFinancialsFromSnapshot(D, qrow.snapshot);
    return json({ quote: { id: qrow.id, ref: qrow.ref_code, createdAt: qrow.created_at, finalTotal: qrow.final_total, type: qrow.snapshot?.type || "pump" }, frozen, current });
  }

  if (body.action === "admin-list-customers") {
    if (!(await checkAdminToken(body.adminToken))) return json({ error: "admin session expired" }, 401);
    const { data, error } = await supabase.from("customers")
      .select("id, name, phone, rep_username, quotes_count, first_quote_at, last_quote_at")
      .order("last_quote_at", { ascending: false }).limit(500);
    if (error) return json({ error: error.message }, 500);
    return json({ customers: data || [] });
  }

  if (body.action === "admin-customer-detail") {
    if (!(await checkAdminToken(body.adminToken))) return json({ error: "admin session expired" }, 401);
    if (!body.customerId) return json({ error: "customerId required" }, 400);
    const { data: customer, error: cErr } = await supabase.from("customers")
      .select("*").eq("id", body.customerId).single();
    if (cErr || !customer) return json({ error: "customer not found" }, 404);
    const { data: quotesList, error: qErr } = await supabase.from("quotes")
      .select("id, rep_display_name, hp, final_total, created_at, snapshot")
      .eq("customer_id", body.customerId).order("created_at", { ascending: false });
    if (qErr) return json({ error: qErr.message }, 500);
    return json({ customer, quotes: quotesList || [] });
  }

  if (body.action === "admin-overview-stats") {
    if (!(await checkAdminToken(body.adminToken))) return json({ error: "admin session expired" }, 401);
    const monthStart = new Date(); monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0);
    const { count: totalCustomers } = await supabase.from("customers").select("*", { count: "exact", head: true });
    const { data: monthQuotes, error: mqErr } = await supabase.from("quotes")
      .select("final_total, rep_display_name").gte("created_at", monthStart.toISOString());
    if (mqErr) return json({ error: mqErr.message }, 500);
    const list = monthQuotes || [];
    const quotesThisMonth = list.length;
    const avgQuoteValue = quotesThisMonth
      ? Math.round(list.reduce((s: number, q: any) => s + (Number(q.final_total) || 0), 0) / quotesThisMonth)
      : 0;
    const repCounts: Record<string, number> = {};
    list.forEach((q: any) => { const r = q.rep_display_name || "غير محدد"; repCounts[r] = (repCounts[r] || 0) + 1; });
    let mostActiveRep = "-", mostActiveRepCount = 0;
    Object.entries(repCounts).forEach(([r, c]) => { if (c > mostActiveRepCount) { mostActiveRep = r; mostActiveRepCount = c; } });
    return json({ totalCustomers: totalCustomers || 0, quotesThisMonth, avgQuoteValue, mostActiveRep, mostActiveRepCount });
  }

  if (body.action === "admin-list-reps") {
    if (!(await checkAdminToken(body.adminToken))) return json({ error: "admin session expired" }, 401);
    const { data, error } = await supabase.from("reps").select("id, username, display_name, active, permissions").order("id");
    if (error) return json({ error: error.message }, 500);
    return json({ reps: data || [] });
  }

  if (body.action === "admin-save-rep") {
    if (!(await checkAdminToken(body.adminToken))) return json({ error: "admin session expired" }, 401);
    const row: any = { username: body.username, display_name: body.displayName, active: body.active !== false };
    if (body.permissions && typeof body.permissions === "object") {
      const perms: Record<string, boolean> = {};
      for (const k of ["pricing", "calcs", "products", "portfolio"]) perms[k] = !!body.permissions[k];
      row.permissions = perms;
    }
    if (body.password) {
      row.password_hash = await sha256Hex(body.password);
      if (body.id) {
        const { data: existing } = await supabase.from("reps").select("session_version").eq("id", body.id).single();
        row.session_version = (existing?.session_version || 1) + 1;
      }
    }
    if (body.id) {
      const { error } = await supabase.from("reps").update(row).eq("id", body.id);
      if (error) return json({ error: error.message }, 500);
    } else {
      if (!body.password) return json({ error: "password required for new rep" }, 400);
      const { error } = await supabase.from("reps").insert(row);
      if (error) return json({ error: error.message }, 500);
    }
    return json({ ok: true });
  }

  if (body.action === "admin-delete-rep") {
    if (!(await checkAdminToken(body.adminToken))) return json({ error: "admin session expired" }, 401);
    const { error } = await supabase.from("reps").delete().eq("id", body.id);
    if (error) return json({ error: error.message }, 500);
    return json({ ok: true });
  }

  if (body.action === "upload-product-image") {
    if (!(await checkAdminToken(body.adminToken))) return json({ error: "admin session expired" }, 401);
    if (!body.imageBase64 || !body.filename) return json({ error: "imageBase64 and filename required" }, 400);
    try {
      const base64 = String(body.imageBase64).split(",").pop()!;
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const ext = (body.filename.split(".").pop() || "jpg").toLowerCase();
      const safeName = `${crypto.randomUUID()}.${ext}`;
      const contentType = ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";
      const { error: upErr } = await supabase.storage.from("product-images").upload(safeName, bytes, { contentType, upsert: true });
      if (upErr) return json({ error: upErr.message }, 500);
      const { data: pub } = supabase.storage.from("product-images").getPublicUrl(safeName);
      return json({ url: pub.publicUrl });
    } catch (e) {
      return json({ error: (e as Error).message }, 500);
    }
  }

  if (body.action === "get-product-catalog") {
    const cats = (D.productCatalog || []).map((cat: any) => {
      const rows = (cat.rows || []).map((r: any, idx: number) => {
        const brand = rowBrand(cat, idx);
        const d = findDiscount(D, cat.category, brand);
        if (!d || !d.promoActive || !d.promoDiscountPct) return r;
        if (r.length < 2) return r;
        const priceIdx = r.length - 2, priceVatIdx = r.length - 1;
        const listPrice = parseFloat(r[priceIdx]);
        if (!isFinite(listPrice)) return r;
        const promoPrice = listPrice * (1 - (Number(d.promoDiscountPct) || 0) / 100);
        const newRow = [...r];
        newRow[priceIdx] = String(Math.round(promoPrice * 100) / 100);
        newRow[priceVatIdx] = String(Math.round(promoPrice * 1.15 * 100) / 100);
        return newRow;
      });
      const productDetails: Record<string, any> = {};
      for (const [k, d] of Object.entries(cat.productDetails || {})) {
        const dd: any = d || {};
        productDetails[k] = { ...dd, brandLogo: brandLogoFor(D, dd.brand) };
      }
      return { ...cat, rows, productDetails };
    });
    return json({ productCatalog: cats });
  }

  if (body.action === "get-panels-public") {
    const panels = (D.panels || [])
      .filter((p: any) => p.visible !== false && p.priceW)
      .map((p: any) => {
        const d = findDiscount(D, "الألواح الشمسية", p.brand);
        const promoPerWatt = (d && d.promoActive && d.promoDiscountPct)
          ? p.priceW * (1 - (Number(d.promoDiscountPct) || 0) / 100)
          : p.priceW;
        return {
          brand: p.brand,
          brandLogo: brandLogoFor(D, p.brand),
          power: p.power,
          priceExclVat: Math.round(promoPerWatt * p.power),
          image: p.image || "",
          description: p.description || "",
          specs: p.specs || {},
          datasheetUrl: p.datasheetUrl || "",
        };
      });
    return json({ panels });
  }

  if (body.action === "get-portfolio") {
    return json({ portfolio: D.portfolio || null });
  }

  if (body.action === "recompute-ready-system-price") {
    if (!(await checkAdminToken(body.adminToken))) return json({ error: "admin session expired" }, 401);
    try {
      const result = computeReadySystemPrice(D, body.input);
      return json(result);
    } catch (e) { return json({ error: (e as Error).message }, 400); }
  }

  if (body.action === "get-ready-offgrid-systems") {
    return json({ systems: D.readyOffgridSystems || [] });
  }

  if (body.action === "offgrid-quote") {
    let inp: any;
    try { inp = resolveOffgridOngridInput(D, body.input); } catch (e) { return json({ error: (e as Error).message }, 400); }
    let q: any;
    try { q = computeOffgridQuote(D, inp); } catch (e) { return json({ error: (e as Error).message }, 400); }
    return json({
      quote: publicView(q),
      panelOptions: D.panels
        .map((p: any, idx: number) => ({ idx, brand: p.brand, power: p.power, visible: p.visible !== false, hasPrice: !!p.priceW }))
        .filter((p: any) => p.visible && p.hasPrice)
        .map((p: any) => ({ idx: p.idx, brand: p.brand, power: p.power })),
      applianceDefaults: D.offgrid.applianceDefaults || [],
      appliancePresets: D.offgrid.appliancePresets || [],
      defaultPanelKey: D.defaultPanelKey || null,
      batteryVoltageOptions: getBatteryVoltageOptions(D),
      inverterModelOptions: getInverterModelOptions(D),
      batteryModelOptions: getBatteryModelOptions(D),
    });
  }

  if (body.action === "ongrid-quote") {
    let inp: any;
    try { inp = resolveOffgridOngridInput(D, body.input); } catch (e) { return json({ error: (e as Error).message }, 400); }
    let q: any;
    try { q = computeOngridQuote(D, inp); } catch (e) { return json({ error: (e as Error).message }, 400); }
    return json({
      quote: publicView(q),
      panelOptions: D.panels
        .map((p: any, idx: number) => ({ idx, brand: p.brand, power: p.power, visible: p.visible !== false, hasPrice: !!p.priceW }))
        .filter((p: any) => p.visible && p.hasPrice)
        .map((p: any) => ({ idx: p.idx, brand: p.brand, power: p.power })),
      defaultPanelKey: D.defaultPanelKey || null,
    });
  }

  if (body.action === "log-lead") {
    const url = D.leadsWebhookUrl;
    if (url) {
      try {
        await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "text/plain" },
          body: JSON.stringify(body.lead || {}),
        });
      } catch (_e) { }
    }
    return json({ ok: true });
  }

  let inp: any;
  try { inp = resolveInput(D, body.input); } catch (e) { return json({ error: (e as Error).message }, 400); }
  const q = computeQuote(D, inp);
  return json({
    quote: publicView(q),
    feas: D.feas,
    panelOptions: D.panels
      .map((p: any, idx: number) => ({ idx, brand: p.brand, power: p.power, visible: p.visible !== false, hasPrice: !!p.priceW }))
      .filter((p: any) => p.visible && p.hasPrice)
      .map((p: any) => ({ idx: p.idx, brand: p.brand, power: p.power })),
    defaultPanelKey: D.defaultPanelKey || null,
  });
});
