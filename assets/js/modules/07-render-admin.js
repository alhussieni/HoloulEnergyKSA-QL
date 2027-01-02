/* =======================================================================
   7) RENDER — ADMIN VIEW
   ======================================================================= */
/* ---- unified customers view — backed by the `customers` table in Supabase
   (any rep, any device, always current). Replaces the old localStorage-only
   leads cache as the primary source; the Google Sheet webhook below stays
   available purely as an optional external export. ---- */
let cachedCustomers = null, customersLoading = false, customersError = null;
let customerDetail = null, customerDetailLoading = false, customerSearchQuery = '';
let overviewStats = null, overviewStatsLoading = false, overviewStatsError = false;

/* =======================================================================
   لوحة التحكم ▸ المنتجات والكتالوج ▸ الألواح الشمسية
   فلاتر (الحالة / البراند / القدرة من–إلى) + عائلات (مجموعات) حسب البراند.
   - "متاح" = ظاهر للعميل + سعر أكبر من صفر (نفس شرط الظهور في الحاسبة وعروض الأسعار).
   - JA و Ja = نفس البراند (المقارنة بدون حساسية للحروف) — من غير تغيير أي داتا.
   - الفلترة بتتم على الـ DOM مباشرة (من غير render كامل) عشان ما يضيعش التركيز في خانات القدرة.
   ======================================================================= */
const PF_LS_KEY = 'holoul_panels_collapsed';
const pfUi = {
  status: 'all',                 // 'all' | 'avail' | 'unavail'
  brands: new Set(),             // مفاتيح البراند (lowercase) — فاضي = كل البراندات
  min: '', max: '',              // فلتر القدرة (W)
  collapsed: (()=>{ try{ return new Set(JSON.parse(localStorage.getItem(PF_LS_KEY)||'[]')); }catch(_){ return new Set(); } })()
};
const pfBrandKey = b => String(b==null?'':b).trim().toLowerCase();
const pfIsAvail  = p => p.visible!==false && Number(p.priceW)>0;
const pfSaveCollapsed = ()=>{ try{ localStorage.setItem(PF_LS_KEY, JSON.stringify([...pfUi.collapsed])); }catch(_){} };
const pfBadges = (vis, priced)=> (vis && priced)
  ? '<span class="tag good">متاح</span>'
  : (!vis ? '<span class="tag warn">مخفي</span> ' : '') + (!priced ? '<span class="tag warn">بدون سعر</span>' : '');

function brdStyleHtml(){ return `<style>
  .brd-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:12px;margin:12px 0}
  .brd-card{border:1px solid var(--line);border-radius:12px;padding:12px;display:flex;flex-direction:column;gap:8px;align-items:center;text-align:center;background:#fff}
  .brd-logo{width:100%;height:84px;display:flex;align-items:center;justify-content:center;background:var(--sand);border-radius:8px}
  .brd-logo img{max-width:90%;max-height:72px;object-fit:contain}
  .brd-logo .brd-ph{font-size:22px;font-weight:800;color:var(--muted)}
  .brd-ops{display:flex;flex-wrap:wrap;gap:6px;justify-content:center}
  .brd-view{display:inline-flex;border:1px solid var(--line);border-radius:10px;overflow:hidden;margin-top:8px}
  .brd-view button{border:0;background:transparent;padding:6px 14px;font:inherit;font-size:13px;cursor:pointer;color:var(--ink);border-inline-start:1px solid var(--line)}
  .brd-view button:first-child{border-inline-start:0}
  .brd-view button.on{background:var(--teal);color:#fff}
  .brd-list{width:100%;border-collapse:collapse;margin:12px 0}
  .brd-list td,.brd-list th{padding:8px 10px;border-bottom:1px solid var(--line);text-align:start;vertical-align:middle}
  .brd-list .brd-sm{width:56px;height:40px;display:flex;align-items:center;justify-content:center;background:var(--sand);border-radius:6px}
  .brd-list .brd-sm img{max-width:90%;max-height:34px;object-fit:contain}
  .brd-list .brd-sm span{font-weight:800;color:var(--muted);font-size:13px}
  .brd-add{display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end;border-top:1px solid var(--line);padding-top:12px;margin-top:6px}
</style>`; }

function brandsTabHtml(){
  const names = getAllBrandNames(adminConfig);
  const usage = {};
  const bump = (n,f)=>{ const k=brandKey(n); if(!k) return; (usage[k]=usage[k]||{p:0,c:0})[f]++; };
  (adminConfig.panels||[]).forEach(p=>bump(p.brand,'p'));
  (adminConfig.productCatalog||[]).forEach(cat=>(cat.rows||[]).forEach((r,i)=>bump(cat.productDetails&&cat.productDetails[String(i)]&&cat.productDetails[String(i)].brand,'c')));
  const info = n=>{
    const logo = getBrandLogo(adminConfig, n);
    const u = usage[brandKey(n)] || {p:0,c:0};
    const inReg = (adminConfig.brands||[]).some(b=>brandKey(b&&b.name)===brandKey(n));
    const ops = `<label class="btn ghost small" style="cursor:pointer">📷 ${logo?'تغيير الشعار':'رفع الشعار'}<input type="file" accept="image/*" data-brandlogo="${escAttr(n)}" style="display:none"></label>
        ${logo?`<button type="button" class="btn ghost small" data-brandlogoclear="${escAttr(n)}">إزالة الشعار</button>`:''}
        ${(inReg && !u.p && !u.c)?`<button type="button" class="btn danger small" data-branddel="${escAttr(n)}">🗑 حذف</button>`:''}`;
    return { logo, u, ops };
  };
  const cards = names.map(n=>{
    const { logo, u, ops } = info(n);
    return `<div class="brd-card">
      <div class="brd-logo">${logo?`<img src="${escAttr(logo)}" alt="${escAttr(n)}">`:`<span class="brd-ph">${esc(n.slice(0,2).toUpperCase())}</span>`}</div>
      <b>${esc(n)}</b>
      <div class="note" style="margin:0">${u.p} لوح · ${u.c} منتج في الكتالوج</div>
      <div class="brd-ops">${ops}</div>
    </div>`;
  }).join('') || '<div class="note">لا توجد ماركات بعد.</div>';
  const listRows = names.map(n=>{
    const { logo, u, ops } = info(n);
    return `<tr>
      <td style="width:70px"><div class="brd-sm">${logo?`<img src="${escAttr(logo)}" alt="${escAttr(n)}">`:`<span>${esc(n.slice(0,2).toUpperCase())}</span>`}</div></td>
      <td><b>${esc(n)}</b></td>
      <td>${u.p} لوح</td><td>${u.c} منتج</td>
      <td><div class="brd-ops" style="justify-content:flex-start">${ops}</div></td>
    </tr>`;
  }).join('');
  const body = !names.length ? '<div class="note">لا توجد ماركات بعد.</div>'
    : (brandsView==='list'
      ? `<div style="overflow-x:auto"><table class="brd-list"><thead><tr><th>الشعار</th><th>الماركة</th><th>الألواح</th><th>الكتالوج</th><th></th></tr></thead><tbody>${listRows}</tbody></table></div>`
      : `<div class="brd-grid">${cards}</div>`);
  return `<div class="card no-print">
    <h3>🏷️ الماركات وشعاراتها</h3>
    <div class="notice-row">${infoIcon(`سجّل شعار كل ماركة مرة واحدة هنا (JA / Aiko / Jinko / TW / VEICHI / SINOBOLY …) وهيتحفظ في الإعدادات ويتاح استخدامه في أي مكان مستقبلًا. الماركات اللي في الألواح والكتالوج بتظهر هنا تلقائيًا (JA وJa نفس الماركة). الشعار بيتحفظ فور رفعه.`)}</div>
    <div class="brd-view" role="group" aria-label="طريقة العرض"><button type="button" data-brandview="cards" class="${brandsView==='cards'?'on':''}">▦ كروت</button><button type="button" data-brandview="list" class="${brandsView==='list'?'on':''}">☰ قائمة</button></div>
    ${body}
    <div class="brd-add">
      <div style="flex:1;min-width:200px"><label>اسم ماركة جديدة</label><input type="text" id="brandNewName" placeholder="مثال: Huawei"></div>
      <div><label class="btn ghost small" style="cursor:pointer">📷 اختيار الشعار<input type="file" accept="image/*" id="brandNewLogo" style="display:none"></label> <span class="note" id="brandNewFile" style="margin:0"></span></div>
      <button type="button" class="btn small" id="brandAddBtn">+ إضافة الماركة</button>
    </div>
  </div>`;
}

function pfRenderPanels(){
  const panels = adminConfig.panels || [];
  const map = new Map();
  panels.forEach((p,i)=>{
    const k = pfBrandKey(p.brand);
    if(!map.has(k)) map.set(k, { key:k, rows:[], names:{} });
    const g = map.get(k), n = String(p.brand||'').trim();
    g.rows.push({ p, i }); g.names[n] = (g.names[n]||0) + 1;
  });
  const groups = [...map.values()].map(g=>{
    // اسم العرض للعائلة: الأكتر استخدامًا، ولو متساويين يبقى اللي فيه حروف كبيرة أكتر (JA)
    const upp = s => s.replace(/[^A-Z]/g,'').length;
    const names = Object.entries(g.names).sort((a,b)=> b[1]-a[1] || upp(b[0])-upp(a[0]));
    g.label = (names[0] && names[0][0]) || '—';
    g.rows.sort((a,b)=> (Number(a.p.power)||0)-(Number(b.p.power)||0) || a.i-b.i);
    return g;
  }).sort((a,b)=> a.label.localeCompare(b.label, 'en', {sensitivity:'base', numeric:true}));

  // نظّف أي براند محدد في الفلتر ما بقاش موجود (بعد حذف/تعديل)
  [...pfUi.brands].forEach(k=>{ if(!map.has(k)) pfUi.brands.delete(k); });

  const pw = panels.map(p=>Number(p.power)||0).filter(x=>x>0);
  const pwMin = pw.length ? Math.min(...pw) : '', pwMax = pw.length ? Math.max(...pw) : '';

  const chips = groups.map(g=>`<button type="button" class="pf-chip" data-pfbrand="${pnlEsc(g.key)}" aria-pressed="false">${pnlEsc(g.label)} <b>${g.rows.length}</b></button>`).join('');

  const groupsHtml = groups.map(g=>`
    <section class="pf-group" data-pfgroup="${pnlEsc(g.key)}">
      <button type="button" class="pf-ghead" data-pftoggle="${pnlEsc(g.key)}" aria-expanded="true">
        <span class="pf-chev" aria-hidden="true">▾</span>
        <b class="pf-gname">${pnlEsc(g.label)}</b>
        <span class="pf-gmeta" data-pfmeta></span>
      </button>
      <div class="pf-gbody">
        <table class="admtable pf-tbl">
          <colgroup><col style="width:5%"><col style="width:7%"><col style="width:10%"><col style="width:7%"><col style="width:5%"><col style="width:5%"><col style="width:5%"><col style="width:5%"><col style="width:8%"><col style="width:7%"><col style="width:13%"><col style="width:8%"><col style="width:15%"></colgroup>
          <thead><tr><th>افتراضي</th><th>البراند</th><th>الموديل</th><th>القدرة W</th><th>Vimp</th><th>Voc</th><th>Iimp</th><th>Isc</th><th>السعر $/W</th><th title="أقصى عدد ألواح في السلسلة">أقصى/سلسلة</th><th>الحالة</th><th>ظاهر للعميل</th><th></th></tr></thead>
          <tbody>
          ${g.rows.map(({p,i})=>{
            const isDef = `${p.brand}|${p.power}`===(adminConfig.defaultPanelKey||'');
            const vis = p.visible!==false, priced = Number(p.priceW)>0;
            return `<tr data-pfrow data-brand="${pnlEsc(g.key)}" data-power="${Number(p.power)||0}" data-vis="${vis?1:0}" data-priced="${priced?1:0}">
              <td style="text-align:center">${isDef?'<span title="اللوح الافتراضي" style="color:#E7AC12;font-size:17px">★</span>':''}</td>
              <td><b>${pnlEsc(p.brand)}</b></td>
              <td dir="ltr" style="text-align:right">${pnlEsc(p.model||'')}</td>
              <td>${pnlEsc(p.power)}</td>
              <td>${pnlEsc(p.vimp)}</td>
              <td>${pnlEsc(p.voc)}</td>
              <td>${pnlEsc(p.iimp)}</td>
              <td>${pnlEsc(p.isc)}</td>
              <td>${pnlEsc(p.priceW)}</td>
              <td>${Number(p.maxPanelsPerString)>0 ? pnlEsc(p.maxPanelsPerString) : '<span style="color:var(--muted)">—</span>'}</td>
              <td data-pfstate>${pfBadges(vis, priced)}</td>
              <td style="text-align:center"><label class="pf-sw" title="إظهار / إخفاء اللوح للعميل"><input type="checkbox" data-pfvis="${i}" ${vis?'checked':''} aria-label="ظاهر للعميل: ${pnlEsc(p.brand)} ${pnlEsc(p.power)}W"><span></span></label></td>
              <td class="op" style="white-space:nowrap"><button class="btn ghost small" data-editpanel="${i}">✏️ تعديل</button> <button class="btn danger small" data-delpanel="${i}">✕</button></td>
            </tr>`; }).join('')}
          </tbody>
        </table>
      </div>
    </section>`).join('');

  return `
  <style>
    #pfRoot [hidden]{display:none!important}
    .pf-bar{display:flex;flex-wrap:wrap;gap:10px 14px;align-items:center;margin-bottom:10px}
    .pf-seg{display:inline-flex;border:1px solid var(--line);border-radius:10px;overflow:hidden}
    .pf-seg button{border:0;background:transparent;padding:7px 12px;font:inherit;font-size:12.5px;cursor:pointer;color:var(--ink);border-inline-start:1px solid var(--line)}
    .pf-seg button:first-child{border-inline-start:0}
    .pf-seg button.on{background:var(--teal);color:#fff}
    .pf-pow{display:inline-flex;align-items:center;gap:6px;font-size:12.5px;color:var(--muted)}
    .pf-pow input{width:84px;padding:6px 8px;font-size:12.5px}
    .pf-brands{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-bottom:12px;font-size:12.5px;color:var(--muted)}
    .pf-chip{border:1px solid var(--line);background:var(--sand);color:var(--ink);border-radius:20px;padding:4px 11px;font:inherit;font-size:12.5px;cursor:pointer}
    .pf-chip b{font-weight:600;color:var(--muted);margin-inline-start:3px}
    .pf-chip.on{background:var(--teal);border-color:var(--teal);color:#fff}
    .pf-chip.on b{color:#fff}
    .pf-group{border:1px solid var(--line);border-radius:12px;margin-bottom:10px;overflow:hidden}
    .pf-ghead{display:flex;align-items:center;gap:10px;flex-wrap:wrap;width:100%;padding:10px 12px;background:var(--sand);border:0;cursor:pointer;font:inherit;text-align:start;color:var(--ink)}
    .pf-gname{font-size:15px}
    .pf-chev{display:inline-block;width:14px;transition:transform .15s}
    .pf-ghead[aria-expanded="false"] .pf-chev{transform:rotate(90deg)}
    .pf-gmeta{display:inline-flex;flex-wrap:wrap;gap:6px}
    .pf-pill{font-size:11.5px;border:1px solid var(--line);background:#fff;border-radius:20px;padding:2px 9px;color:var(--muted)}
    .pf-pill.good{color:#0B7A66;border-color:#BDE9DF}
    .pf-gbody{overflow-x:auto}
    .pf-tbl{table-layout:fixed;min-width:960px;margin:0}
    .pf-sw{position:relative;display:inline-block;width:38px;height:22px;cursor:pointer}
    .pf-sw input{position:absolute;opacity:0;inset:0;margin:0;width:100%;height:100%;cursor:pointer}
    .pf-sw span{position:absolute;inset:0;background:#DEE7E4;border-radius:22px;transition:background .15s}
    .pf-sw span::after{content:"";position:absolute;top:3px;inset-inline-start:3px;width:16px;height:16px;background:#fff;border-radius:50%;transition:inset-inline-start .15s}
    .pf-sw input:checked + span{background:var(--teal)}
    .pf-sw input:checked + span::after{inset-inline-start:19px}
    .pf-sw input:disabled + span{opacity:.5}
    .pf-sw input:focus-visible + span{outline:2px solid var(--teal-dark);outline-offset:2px}
  </style>
  <div id="pfRoot">
    <div class="pf-bar no-print">
      <div class="pf-seg" role="group" aria-label="فلتر الحالة">
        <button type="button" data-pfstatus="all">الكل <span data-pfcnt="all"></span></button>
        <button type="button" data-pfstatus="avail">متاح <span data-pfcnt="avail"></span></button>
        <button type="button" data-pfstatus="unavail">غير متاح <span data-pfcnt="unavail"></span></button>
      </div>
      <div class="pf-pow">القدرة من
        <input type="number" id="pf_min" min="0" step="1" inputmode="numeric" placeholder="${pwMin}" value="${pnlEsc(pfUi.min)}" aria-label="القدرة من (واط)">
        إلى
        <input type="number" id="pf_max" min="0" step="1" inputmode="numeric" placeholder="${pwMax}" value="${pnlEsc(pfUi.max)}" aria-label="القدرة إلى (واط)"> W
      </div>
      <button type="button" class="btn ghost small" id="pf_clear">مسح الفلاتر</button>
      <span class="note" id="pf_count" aria-live="polite"></span>
      <span style="margin-inline-start:auto;display:inline-flex;gap:6px">
        <button type="button" class="btn ghost small" id="pf_expand">فتح الكل</button>
        <button type="button" class="btn ghost small" id="pf_collapse">طي الكل</button>
      </span>
    </div>
    <div class="pf-brands no-print"><span>البراند:</span>${chips}</div>
    <div id="pf_groups">${groupsHtml}</div>
    <div class="note" id="pf_empty" hidden style="padding:14px;text-align:center">لا توجد ألواح مطابقة للفلاتر الحالية.</div>
  </div>`;
}

function pfApply(){
  const root = document.getElementById('pfRoot'); if(!root) return;
  const num = v => (v===''||v==null||!isFinite(+v)) ? null : +v;
  const min = num(pfUi.min), max = num(pfUi.max);
  const rows = [...root.querySelectorAll('tr[data-pfrow]')];
  let avail = 0, shown = 0;
  rows.forEach(tr=>{
    const vis = tr.dataset.vis==='1', priced = tr.dataset.priced==='1', ok = vis && priced, pw = +tr.dataset.power;
    tr.dataset.avail = ok ? '1' : '0';
    const st = tr.querySelector('[data-pfstate]'); if(st) st.innerHTML = pfBadges(vis, priced);
    tr.style.opacity = ok ? '' : '.62';
    if(ok) avail++;
    let m = true;
    if(pfUi.status==='avail' && !ok) m = false;
    if(pfUi.status==='unavail' && ok) m = false;
    if(pfUi.brands.size && !pfUi.brands.has(tr.dataset.brand)) m = false;
    if(min!=null && pw<min) m = false;
    if(max!=null && pw>max) m = false;
    tr.hidden = !m; if(m) shown++;
  });
  root.querySelectorAll('.pf-group').forEach(g=>{
    const rs = [...g.querySelectorAll('tr[data-pfrow]')];
    const vis = rs.filter(r=>!r.hidden).length, av = rs.filter(r=>r.dataset.avail==='1').length;
    const pws = rs.map(r=>+r.dataset.power).filter(x=>x>0);
    const lo = pws.length ? Math.min(...pws) : 0, hi = pws.length ? Math.max(...pws) : 0;
    const range = !pws.length ? '' : (lo===hi ? lo+'W' : lo+'–'+hi+'W');
    const col = pfUi.collapsed.has(g.dataset.pfgroup);
    g.hidden = vis===0;
    const head = g.querySelector('.pf-ghead'); head.setAttribute('aria-expanded', col ? 'false' : 'true');
    g.querySelector('.pf-gbody').hidden = col;
    g.querySelector('[data-pfmeta]').innerHTML =
      `<span class="pf-pill">${vis===rs.length ? rs.length+' لوح' : vis+' من '+rs.length+' لوح'}</span>`
      + (range ? `<span class="pf-pill">${range}</span>` : '')
      + `<span class="pf-pill ${av?'good':''}">متاح ${av}/${rs.length}</span>`;
  });
  root.querySelectorAll('[data-pfstatus]').forEach(b=>b.classList.toggle('on', b.dataset.pfstatus===pfUi.status));
  root.querySelectorAll('[data-pfbrand]').forEach(b=>{ const on = pfUi.brands.has(b.dataset.pfbrand); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on?'true':'false'); });
  const set = (k,v)=>{ const el = root.querySelector(`[data-pfcnt="${k}"]`); if(el) el.textContent = '('+v+')'; };
  set('all', rows.length); set('avail', avail); set('unavail', rows.length-avail);
  const active = pfUi.status!=='all' || pfUi.brands.size>0 || min!=null || max!=null;
  const clr = root.querySelector('#pf_clear'); if(clr) clr.disabled = !active;
  const cnt = root.querySelector('#pf_count'); if(cnt) cnt.textContent = `عرض ${shown} من ${rows.length} لوح`;
  const emp = root.querySelector('#pf_empty'); if(emp) emp.hidden = shown!==0;
}


async function loadOverviewStats(force){
  if(overviewStatsLoading || (overviewStats && !force) || (overviewStatsError && !force)) return;
  overviewStatsLoading = true; overviewStatsError = false;
  try{
    overviewStats = await callEngine('admin-overview-stats', { adminToken: adminTokenMem });
  }catch(e){ overviewStats = null; overviewStatsError = true; }
  overviewStatsLoading = false;
  render();
}

async function loadCustomers(force){
  if(customersLoading || (cachedCustomers && !force) || (customersError && !force)) return;
  customersLoading = true; customersError = null;
  try{
    const data = await callEngine('admin-list-customers', { adminToken: adminTokenMem });
    cachedCustomers = data.customers || [];
  }catch(e){
    customersError = e.message || 'تعذر تحميل قائمة العملاء';
  }
  customersLoading = false;
  render();
}

async function openCustomerDetail(id){
  customerDetail = null; customerDetailLoading = true; render();
  try{
    const data = await callEngine('admin-customer-detail', { adminToken: adminTokenMem, customerId: id });
    customerDetail = data;
  }catch(e){
    customerDetail = { error: e.message || 'تعذر تحميل بيانات العميل' };
  }
  customerDetailLoading = false;
  render();
}

function renderCustomersSection(){
  if(customerDetailLoading || customerDetail){
    if(customerDetailLoading) return `<div class="card"><div class="note">جارِ التحميل...</div></div>`;
    if(customerDetail.error) return `<div class="card"><div class="note" style="color:#B0432C">${customerDetail.error}</div><button class="btn ghost small" id="custBackBtn" style="margin-top:8px">◀ رجوع لقائمة العملاء</button></div>`;
    const c = customerDetail.customer, qs = customerDetail.quotes || [];
    return `
    <div class="card">
      <button class="btn ghost small no-print" id="custBackBtn">◀ رجوع لقائمة العملاء</button>
      <h3 style="margin-top:10px">${c.name || '(بدون اسم)'} <span class="tag">${c.phone}</span></h3>
      <div class="stats" style="margin:12px 0">
        <div class="stat"><div class="v">${c.quotes_count}</div><div class="l">إجمالي عروض الأسعار</div></div>
        <div class="stat"><div class="v" style="font-size:14px">${c.rep_username||'-'}</div><div class="l">آخر مندوب تواصل</div></div>
        <div class="stat"><div class="v" style="font-size:13px">${c.first_quote_at?new Date(c.first_quote_at).toLocaleDateString('en-GB'):'-'}</div><div class="l">أول تواصل</div></div>
        <div class="stat"><div class="v" style="font-size:13px">${c.last_quote_at?new Date(c.last_quote_at).toLocaleDateString('en-GB'):'-'}</div><div class="l">آخر تواصل</div></div>
      </div>
      <table class="admtable">
        <thead><tr><th>التاريخ</th><th>المندوب</th><th>القدرة HP</th><th>الإجمالي</th></tr></thead>
        <tbody>${qs.length ? qs.map(q=>`<tr><td>${new Date(q.created_at).toLocaleString('en-GB')}</td><td>${q.rep_display_name||'-'}</td><td class="num">${q.hp||'-'}</td><td class="num">${fmt(+q.final_total||0)} ﷼</td></tr>`).join('') : '<tr><td colspan="4" style="color:var(--muted);padding:10px">لا توجد عروض بعد</td></tr>'}</tbody>
      </table>
    </div>`;
  }
  const list = (cachedCustomers || []).filter(c=>{
    if(!customerSearchQuery) return true;
    const q = customerSearchQuery.toLowerCase();
    return (c.name||'').toLowerCase().includes(q) || (c.phone||'').includes(q);
  });
  return `
  <div class="card">
    <h3>قاعدة بيانات العملاء <span class="tag">${cachedCustomers?cachedCustomers.length:'…'} عميل مسجّل — مركزية، من أي مندوب وأي جهاز</span></h3>
    <input type="text" id="customerSearch" placeholder="ابحث بالاسم أو الهاتف..." value="${customerSearchQuery}">
    ${customersLoading ? `<div class="note" style="margin-top:8px">جارِ التحميل...</div>` :
      customersError ? `<div class="note" style="color:#B0432C;margin-top:8px">${customersError}</div><button class="btn ghost small" id="customersRetryBtn" style="margin-top:6px">إعادة المحاولة</button>` :
      `<table class="admtable" style="margin-top:10px">
        <thead><tr><th>الاسم</th><th>الهاتف</th><th>عدد العروض</th><th>آخر مندوب</th><th>آخر تواصل</th><th></th></tr></thead>
        <tbody>${list.length ? list.map(c=>`
          <tr class="customer-row" data-custid="${c.id}" style="cursor:pointer">
            <td>${c.name||'(بدون اسم)'}</td><td class="num">${c.phone}</td><td class="num">${c.quotes_count}</td>
            <td>${c.rep_username||'-'}</td><td>${c.last_quote_at?new Date(c.last_quote_at).toLocaleDateString('en-GB'):'-'}</td>
            <td class="op"><button class="btn ghost small" data-custid-open="${c.id}">عرض التفاصيل</button></td>
          </tr>`).join('') : '<tr><td colspan="6" style="color:var(--muted);padding:10px">لا يوجد عملاء بعد</td></tr>'}</tbody>
      </table>`}
  </div>
  <div class="card">
    <h3>تصدير خارجي (اختياري) <span class="tag">${adminConfig.leadsWebhookUrl?'مفعّل — Google Sheet':'غير مفعّل'}</span></h3>
    <label>رابط المزامنة السحابية (Google Apps Script Web App URL)</label>
    <input type="text" id="a_webhook" value="${adminConfig.leadsWebhookUrl}" placeholder="https://script.google.com/macros/s/xxxxx/exec">
    <div class="notice-row" style="margin-top:6px">${infoIcon(`قاعدة العملاء أعلاه هي المصدر الرئيسي الآن (تشتغل من أي جهاز تلقائيًا). الرابط ده اختياري بس، لو حابب نسخة إضافية على Google Sheet.`)}</div>
  </div>`;
}

let productsNav = 'categories'; // 'categories' | 'category' | 'detail'
let selectedCategoryIdx = null;
let selectedProduct = null; // {catIdx, rowIdx} when viewing a single product's detail page
let productsGlobalSearch = ''; // search box on the level-1 "all categories" landing page
let hideUnavailableProducts = false; // toggle on the level-2 category page
let facetSheetOpen = false; // الموبايل: لوحة التصفية بتفتح كـ bottom sheet (بتتقفل أوتوماتيك خارج صفحة الفئة)
let cachedPortfolio = null; // fetched lazily when the portfolio tab opens
let portfolioLoading = false;
let portfolioError = null;

async function loadPortfolio(){
  portfolioLoading = true;
  portfolioError = null;
  try{
    const [data] = await Promise.all([callEngine('get-portfolio', {}), loadPortfolioStats()]);
    cachedPortfolio = data.portfolio || null;
  }catch(e){
    portfolioError = e.message || 'تعذر الاتصال بالخادم';
  }
  portfolioLoading = false;
  render();
}

// عداد المشاريع التلقائي من النظام (رقم فقط) — لو فشل بيظهر الرقم المحفوظ
let portfolioStats = null;
async function loadPortfolioStats(){
  try{
    const r = await fetch(SUPABASE_URL + '/rest/v1/rpc/public_portfolio_stats', { method:'POST',
      headers:{ 'Content-Type':'application/json', 'apikey':SUPABASE_ANON_KEY, 'Authorization':'Bearer '+SUPABASE_ANON_KEY }, body:'{}' });
    if(r.ok) portfolioStats = await r.json();
  }catch(e){}
}
const pfKpiValue = k => (k.auto === 'projects' && portfolioStats && portfolioStats.projects != null) ? portfolioStats.projects : k.v;

// مسودات البورتفوليو: مشاريع مكتملة في النظام ولسه ملهاش كارت
let pfHarvest = null;
let pfCandidates = null, pfCandidatesErr = '', pfCandidatesLoading = false;
async function loadPfCandidates(){
  if(pfCandidatesLoading) return;
  pfCandidatesLoading = true;
  try{
    const r = await fetch(SUPABASE_URL + '/functions/v1/tasks-api', { method:'POST',
      headers:{ 'Content-Type':'application/json', 'apikey':SUPABASE_ANON_KEY, 'Authorization':'Bearer '+SUPABASE_ANON_KEY },
      body: JSON.stringify({ action:'tasks-portfolio-candidates', adminToken: adminTokenMem }) });
    const d = await r.json();
    if(!r.ok || d.error) throw new Error(d.error || 'تعذر التحميل');
    pfCandidates = d.projects || []; pfCandidatesErr = '';
  }catch(e){ pfCandidates = []; pfCandidatesErr = e.message || 'تعذر التحميل'; }
  pfCandidatesLoading = false;
  if(currentView === 'admin'){ if(pfHarvest) pfHarvest(); render(); }
}
function pfDraftsHtml(){
  const pf = adminConfig.portfolio || {};
  if(currentAdminSection !== 'portfolio') return '';
  if(pfCandidates === null){ setTimeout(loadPfCandidates, 0); return '<div class="note">جارِ تحميل مشاريع النظام…</div>'; }
  if(pfCandidatesErr) return `<div class="note" style="color:var(--bad)">${esc(pfCandidatesErr)}</div>`;
  const used = new Set([...(pf.projects||[]).map(p=>p.projectId), ...(pf.dismissed||[])]);
  const list = pfCandidates.filter(p=>!used.has(p.id));
  if(!list.length) return '<div class="note">مفيش مشاريع جديدة محتاجة كروت.</div>';
  const scope = {supply:'توريد', installation:'تركيب', lumpsum:'توريد وتركيب'};
  return list.map(p=>`<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;border-bottom:1px solid var(--line);padding:6px 0">
      <span><bdi dir="ltr" style="font-size:11px;color:var(--muted)">${esc(p.number)}</bdi><br>${esc(p.city||'—')} · ${esc(p.date)} · ${esc(scope[p.scope]||p.scope||'')}${p.hp?' · '+esc(p.hp)+' HP':''}</span>
      <span style="display:flex;gap:6px"><button class="btn small" type="button" data-pfdraft="${p.id}">تجهيز كارت</button><button class="btn ghost small" type="button" data-pfdismiss="${p.id}">تجاهل</button></span>
    </div>`).join('');
}

function renderPortfolio(){
  if(!cachedPortfolio && !portfolioLoading && !portfolioError){
    loadPortfolio();
  }
  if(portfolioLoading && !cachedPortfolio){
    return `<div class="card" style="max-width:420px;margin:60px auto;text-align:center"><h3>جارِ التحميل...</h3></div>`;
  }
  if(portfolioError){
    return `<div class="card" style="max-width:420px;margin:60px auto;text-align:center">
      <h3 style="color:#B0432C">تعذر تحميل البورتفوليو</h3>
      <div class="note">${portfolioError}</div>
      <button class="btn small" id="retryPortfolioBtn" style="margin-top:12px">إعادة المحاولة</button>
    </div>`;
  }
  const pf = cachedPortfolio || {};
  const hero = pf.hero || {};
  const kpis = pf.kpis || [];
  const timeline = pf.timeline || [];
  const capabilitySteps = pf.capabilitySteps || [];
  const projects = (pf.projects || []).filter(p => p.published !== false && p.img);
  const businessCases = pf.businessCases || [];
  const roiCases = pf.roiCases || [];
  const partners = pf.partners || [];
  return `
  <section class="portfolio-view">
    <div class="portfolio-eyebrow">هندسة، توريد، تنفيذ، تشغيل — EPC متكامل</div>
    <nav class="portfolio-subnav no-print">
      <a href="#pf-capabilities">⚙️ قدراتنا</a>
      <a href="#pf-projects">🏗️ مشاريعنا</a>
      ${(businessCases.length || roiCases.length) ? `<a href="#pf-roi">📈 عائد الاستثمار</a>` : ''}
      ${partners.length ? `<a href="#pf-partners">🤝 شركاؤنا</a>` : ''}
    </nav>
    <div class="portfolio-hero">
      <div class="visual">
        <img src="${hero.image||''}" alt="Holoul Energy solar irrigation project" loading="eager">
        <div class="caption">
          <h2>${hero.title||''}</h2>
          <p>${hero.description||''}</p>
        </div>
      </div>
      <div class="panel">
        <h3>${pf.panelTitle||''}</h3>
        <div class="note">${pf.panelNote||''}</div>
        <div class="portfolio-kpis">
          ${kpis.map(k=>`<div class="portfolio-kpi"><div class="v">${pfKpiValue(k)}</div><div class="l">${k.l}</div></div>`).join('')}
        </div>
      </div>
    </div>

    <div class="portfolio-band">
      <div class="card">
        <h3>رحلتنا الهندسية</h3>
        <div class="timeline">
          ${timeline.map(t=>`<div class="timeline-item">${t.image ? `<img class="timeline-thumb" src="${t.image}" alt="${t.title||''}" loading="lazy">` : `<strong>${t.label||''}</strong>`}<div><b>${t.title||''}</b><p>${t.desc||''}</p></div></div>`).join('')}
        </div>
      </div>
      <div class="card" id="pf-capabilities">
        <h3>قدرات التنفيذ</h3>
        <div class="stats">
          ${capabilitySteps.map(s=>`<div class="stat"><div class="v">${s.v}</div><div class="l">${s.l}</div></div>`).join('')}
        </div>
      </div>
    </div>

    <div class="card" id="pf-projects">
      <h3>${pf.projectsTitle||''} <span class="tag">${pf.projectsTag||''}</span></h3>
      <div class="portfolio-projects">
        ${projects.map(p=>`
          <article class="project-card">
            <div class="imgwrap">
              <img src="${p.img}" alt="${p.hp} ${p.title}" loading="lazy">
              <div class="hp-badge">${p.hp}</div>
            </div>
            <div class="body">
              <h3>${p.title}</h3>
              <p>${p.place}<br>${p.desc}</p>
              <div class="meta">${(p.tags||[]).map(t=>`<span>${t}</span>`).join('')}</div>
            </div>
          </article>
        `).join('')}
      </div>
    </div>

    ${businessCases.length ? `
    <div class="card" id="pf-roi">
      <h3>حالات عائد استثماري فعلية <span class="tag">مشاريع منفذة ومُشغّلة</span></h3>
      <div class="bc-grid">
        ${businessCases.map(b=>`
          <div class="bc-card">
            <div class="bc-head">
              <div>
                <h4>${b.title||'منظومة ري زراعي بالطاقة الشمسية'}</h4>
                <div class="bc-place">${b.place||''}</div>
              </div>
              <div class="bc-hp">${b.hp}</div>
            </div>
            <div class="bc-stats">
              <div class="bc-stat"><div class="v">${b.investment||''}</div><div class="l">تكلفة المنظومة</div></div>
              <div class="bc-stat"><div class="v">${b.diesel||''}</div><div class="l">تكلفة الديزل الشهرية سابقًا</div></div>
              <div class="bc-stat"><div class="v">${b.payback||''}</div><div class="l">فترة الاسترداد التقديرية</div></div>
              <div class="bc-stat"><div class="v">${b.hp}</div><div class="l">قدرة المضخة</div></div>
            </div>
            <ul class="bc-results">
              ${(b.results||[]).map(r=>`<li>${r}</li>`).join('')}
            </ul>
          </div>
        `).join('')}
      </div>
    </div>` : ''}

    <div class="portfolio-band"${businessCases.length ? '' : ' id="pf-roi"'}>
      <div class="card">
        <h3>${businessCases.length ? 'مؤشرات إضافية' : 'حالات عائد الاستثمار'}</h3>
        <div class="stats">
          ${roiCases.map(r=>`<div class="stat"><div class="v">${r.v}</div><div class="l">${r.l}</div></div>`).join('')}
        </div>
      </div>
      <div class="card" id="pf-partners">
        <h3>شركاء وتقنيات</h3>
        <div class="partner-grid">
          ${partners.map(p=>`<div class="partner-logo"><img src="${p.img}" alt="${p.name}" loading="lazy"></div>`).join('')}
        </div>
      </div>
    </div>

    <div class="card quote-banner">
      <div class="hero-summary">
        <div>
          <h3>هل لديك مشروع ري زراعي؟</h3>
          <div class="note">نقدر نبدأ بدراسة أولية للقدرة المطلوبة، تكلفة التشغيل الحالية، وفترة الاسترداد المتوقعة.</div>
        </div>
        <div class="compact-actions">
          <a class="btn" href="https://wa.me/${companyWaNumber()}" target="_blank" rel="noopener">تواصل واتساب</a>
          <button class="btn ghost" type="button" onclick="document.querySelector('[data-view=&quot;calc&quot;]').click()">افتح الحاسبة</button>
        </div>
      </div>
    </div>
  </section>`;
}

let productViewMode = localStorage.getItem('holoul_product_view') || 'cards'; // 'cards' | 'list' — remembered across visits
let categoriesViewMode = localStorage.getItem('holoul_categories_view') || 'cards'; // products landing page (level 1)
let readyViewMode = localStorage.getItem('holoul_ready_view') || 'cards'; // منظومات جاهزة

// ---- Level-2 category page: filter/sort/paginate state (screenshot-style catalog) ----
let categorySearchQuery = '';       // text search scoped to the open category
let productBrandFilter = new Set(); // selected brand facet values
let productSpecFilter = new Set();  // selected secondary spec facet values
let productSort = 'default';        // 'default' | 'price_asc' | 'price_desc' | 'name_asc'
let productsPerPage = 12;           // 12 | 24 | 48 | Infinity
let productsCurrentPage = 1;

function resetCategoryFilters(){
  categorySearchQuery = '';
  productBrandFilter = new Set();
  productSpecFilter = new Set();
  productSort = 'default';
  productsCurrentPage = 1;
}

// ---- Product cart: pick items across categories, then send one consolidated
// quote request instead of one WhatsApp message per product. ----
let productCart = [];     // [{catIdx, ri, name, category, price, qty}]
let cartPanelOpen = false;
let cartQuoteView = false;
let cartClientName = '';
let cartClientPhone = '';
const CART_VAT_RATE = 0.15;
// معلومات الأدمن للسلة (تكلفة/هامش/أقصى خصم مسموح) — من السيرفر (cart-admin-view) بعد التحقق من توكن الأدمن،
// وبنفس سلوك حاسبات الأنظمة: بتتفتح بباسورد الأدمن (adminInfoUnlocked مشترك)، وبتتقفل لو الجلسة خلصت.
let cartAdminInfo = null;          // {fin, limits:{itemsSell, itemsCost, maxDiscount}}
let cartAdminInfoError = false;
let cartAdminInfoSig = '';
let cartAdminInfoLoading = false;
function cartInfoSig(){
  const t = cartTotals();
  return JSON.stringify([productCart.map(c=>[c.name, c.price, c.qty]), cartExtraLines().map(l=>l.amount), cartRound2(t.adj), cartDiscountNote]);
}
async function loadCartAdminInfo(){
  if(!adminTokenMem || !(adminInfoUnlocked || discountUnlocked) || !productCart.length){ cartAdminInfo = null; cartAdminInfoError = false; return null; }
  const t = cartTotals();
  cartAdminInfoSig = cartInfoSig();
  try{
    cartAdminInfo = await callEngine('cart-admin-view', {
      adminToken: adminTokenMem,
      items: productCart.map(c=>({name:c.name, category:c.category, price:c.price, qty:c.qty})),
      extras: cartExtraLines().map(l=>({amount:l.amount})),
      specialDiscountAmt: cartRound2(t.adj), subtotal: cartRound2(t.subtotal), vat: cartRound2(t.vat), total: cartRound2(t.total)
    });
    cartAdminInfoError = false;
  }catch(e){
    cartAdminInfo = null; cartAdminInfoError = true;
    // جلسة الأدمن خلصت → يرجّع القفل ويطلب الباسورد (زي الحاسبات)؛ وكمان يقفل فك خصم السلة
    if(/admin session expired/i.test((e && e.message) || '')){ adminInfoUnlocked = false; discountUnlocked = false; }
  }
  return cartAdminInfo;
}
// يحدّث المعلومات تلقائيًا لما بنود السلة/الكميات/التركيب/الخصم تتغيّر (بدون إعادة رسم الصفحة عشان مايضيعش التركيز)
function maybeRefreshCartAdminInfo(){
  if(!repAuthed || !(adminInfoUnlocked || discountUnlocked) || !adminTokenMem || !productCart.length || cartAdminInfoLoading) return;
  if(cartInfoSig() === cartAdminInfoSig) return;
  cartAdminInfoLoading = true;
  loadCartAdminInfo().then(()=>{
    cartAdminInfoLoading = false;
    if(!cartQuoteView) return;
    if(!adminInfoUnlocked && !discountUnlocked){ render(); return; }
    const body = document.getElementById('adminInfoBody');
    if(body && adminInfoUnlocked){ body.innerHTML = renderCartAdminFinancials(cartAdminInfo || {__error:true}); wireAdminInfo(async()=>{ await loadCartAdminInfo(); render(); }); }
    const ml = document.getElementById('cartMaxDiscLine'); if(ml) ml.innerHTML = cartMaxDiscText();
  });
}
function cartMaxDiscText(){
  if(cartAdminInfo && cartAdminInfo.limits) return `أقصى خصم مسموح: <b>${fmt(cartAdminInfo.limits.maxDiscount||0)}</b> ر.س — التكلفة والهامش في «معلومات إضافية».`;
  return cartAdminInfoError ? 'تعذّر تحميل حد التكلفة — الخصم الموجب متوقف لحد ما يتحمّل.' : 'جارِ تحميل حد التكلفة...';
}
function renderCartAdminFinancials(info){
  const btns = `<div style="display:flex;gap:8px;margin-top:14px"><button class="btn ghost small" id="collapseAdminInfo" type="button">▲ طيّ</button><button class="btn ghost small" id="lockAdminInfo" type="button">🔒 قفل (يطلب الباسورد)</button></div>`;
  if(!info || info.__error) return `<div class="note" style="border-color:#E0B3A8;background:#F4E4E0;color:#B0432C">تعذّر تحميل معلومات الأدمن — الجلسة انتهت أو السيرفر محتاج تحديث. اقفل وافتح تاني.</div>${btns}`;
  const f = info.fin || {}, L = info.limits || {};
  const items = f.items || [];
  const itemsSell = +f.sellTotal || 0, extras = +f.extrasTotal || 0, adj = +f.manualDiscountAmt || 0;
  const unknownSell = items.reduce((s,it)=> it.costBasis == null ? s + (+it.sell||0) : s, 0);   // خارج الكتالوج: بدون هامش (cost = sell)
  const cost = (+f.totalCost || 0) + unknownSell + extras;                                       // التركيب والنقل: بدون هامش
  const sellBase = +f.netAfterManual || 0;
  const profit = sellBase - cost;
  const profitPct = sellBase ? (profit / sellBase * 100) : 0;
  const vatRate = sellBase ? ((+f.vat || 0) / sellBase) : CART_VAT_RATE;
  const costVat = cost * vatRate, profitVat = profit * vatRate;
  const drift = items.filter(it=> it.curUnitSell != null && Math.abs((+it.curUnitSell) - (+it.unitSell)) > 0.011);
  return `
    <table class="admtable">
      <thead><tr><th>البند</th><th>سعر التكلفة</th><th>سعر البيع</th><th>الهامش</th></tr></thead>
      <tbody>
        ${items.map(it=>`<tr><td>${esc(it.label)}${it.qty>1?' × '+it.qty:''}</td><td class="num">${it.costBasis==null?'—':fmt(it.costBasis)}</td><td class="num">${fmt(it.sell)}</td><td class="num">${it.costBasis==null?'—':fmt(it.sell-it.costBasis)}</td></tr>`).join('')}
        ${extras ? `<tr><td>التركيب والنقل</td><td class="num">${fmt(extras)}</td><td class="num">${fmt(extras)}</td><td class="num">0</td></tr>` : ''}
      </tbody>
    </table>
    ${f.unknownCostItems ? `<div class="note" style="margin-bottom:10px">⚠ ${f.unknownCostItems} صنف بدون تكلفة معروفة (خارج الكتالوج) — اتحسب بدون هامش.</div>` : ''}
    ${drift.length ? `<div class="note" style="margin-bottom:10px;border-color:#E0B3A8;background:#F4E4E0;color:#B0432C">⚠ سعر بعض الأصناف مختلف عن سعر الكتالوج الحالي: ${drift.map(it=>esc(it.label)).join('، ')} — السيرفر هيرفض الحفظ لحد ما السلة تتحدّث.</div>` : ''}
    ${adj ? `<div class="note" style="margin-bottom:10px">إجمالي الأصناف قبل الخصم: ${fmt(itemsSell)} ﷼ · ${adj>0 ? 'الخصم الخاص: '+fmt(adj) : 'الزيادة الخاصة: '+fmt(Math.abs(adj))} ﷼ · أقصى خصم مسموح: ${fmt(L.maxDiscount||0)} ﷼</div>` : `<div class="note" style="margin-bottom:10px">أقصى خصم مسموح: ${fmt(L.maxDiscount||0)} ﷼ (السعر لا ينزل تحت تكلفة الأصناف)</div>`}

    <div class="fin-groups">
      <div class="fin-group fin-group-sell">
        <div class="fin-group-title">التسعير <span class="tag">البيع</span></div>
        <div class="fin-row"><span class="l">إجمالي سعر البيع</span><span class="v">${fmt(sellBase)} ﷼</span></div>
        <div class="fin-row"><span class="l">الضريبة</span><span class="v">${fmt(f.vat||0)} ﷼</span></div>
        <div class="fin-row total"><span class="l">السعر شامل الضريبة</span><span class="v">${fmt(f.finalTotal||0)} ﷼</span></div>
      </div>
      <div class="fin-group fin-group-cost">
        <div class="fin-group-title">التكلفة <span class="tag">Cost</span></div>
        <div class="fin-row"><span class="l">إجمالي التكلفة الفعلية</span><span class="v">${fmt(cost)} ﷼</span></div>
        <div class="fin-row"><span class="l">ضريبة التكاليف</span><span class="v">${fmt(costVat)} ﷼</span></div>
        <div class="fin-row total"><span class="l">إجمالي التكلفة شاملة الضريبة</span><span class="v">${fmt(cost+costVat)} ﷼</span></div>
      </div>
      <div class="fin-group fin-group-profit">
        <div class="fin-group-title">الربح <span class="tag">${profitPct.toFixed(1)}%</span></div>
        <div class="fin-row"><span class="l">صافي الربح المتوقع</span><span class="v">${fmt(profit)} ﷼</span></div>
        <div class="fin-row"><span class="l">ضريبة الربح</span><span class="v">${fmt(profitVat)} ﷼</span></div>
        <div class="fin-row total"><span class="l">الربح شامل الضريبة</span><span class="v">${fmt(profit+profitVat)} ﷼</span></div>
      </div>
    </div>

    ${buildFinancialsDonut(cost, Math.max(0, profit), +f.vat || 0)}
    <div class="notice-row" style="margin-top:10px">${infoIcon(`التركيب والنقل مالهمش نموذج تكلفة، فمعتبرين بدون هامش.`)}</div>
    ${btns}`;
}
// نفس بطاقة «معلومات إضافية» بتاعة الحاسبات (عنوان → باسورد الأدمن → طيّ/قفل)
function renderCartAdminInfoCard(){
  if(!repAuthed) return '';
  const fin = cartAdminInfo || (adminInfoUnlocked && cartAdminInfoError ? {__error:true} : null);
  return `<div class="card no-print">${adminInfoCardHtml(fin, renderCartAdminFinancials)}</div>`;
}
// ---- Rep-prepared cart quote: display mode + revisions (same R1/R2 scheme as the calculator) ----
let cartDisplayMode = 'detailed';   // 'detailed' = unit + line prices | 'summary' = items only, totals before/after VAT
let cartSavedInfo = null;           // {sig, ref} — last saved version of exactly this document
let cartRevisionParent = null;      // {ref, phone, explicit, sig} — quote the next save is a revision of
let cartPrevMatches = [];           // earlier cart quotes found for the typed phone
let cartPrevSeq = 0;
let cartPrevTimer = null;
function cartRound2(n){ return Math.round((+n||0)*100)/100; }

// ---- التركيب (مدني/كهربائي) والنقل + خصم خاص/زيادة: أسعار الأدمن من حاسبة الأوف-جريد ----
const CART_EXTRAS_URL = (typeof SUPABASE_URL !== 'undefined' ? SUPABASE_URL : '') + '/functions/v1/cart-extras';
const CART_EXTRA_KEYS = ['civil', 'elec', 'transport'];
let cartExtrasCfg = null;           // {civil, elec, transport} من الـ Edge Function cart-extras (بيانات الأدمن)
let cartExtrasLoading = false;
let cartExtrasError = '';
function cartBlankExtrasSel(){
  return { civil:{on:false,qty:null,price:null}, elec:{on:false,qty:null,price:null}, transport:{on:false,qty:null,price:null} };
}
let cartExtrasSel = cartBlankExtrasSel();   // اختيار المندوب: تفعيل + كمية يدوية + سعر (لو الأدمن فاتح التعديل)
let cartSpecialAmt = 0;             // موجب = خصم، سالب = زيادة (نفس "خصم خاص" في الحاسبة)
let cartDiscountNote = '';          // ملاحظة بتظهر بجوار سطر الخصم

function cartPanelStats(){
  let panels = 0, watts = 0;
  productCart.forEach(c=>{
    if(c.category !== 'الألواح الشمسية') return;
    const m = String(c.name||'').match(/(\d+(?:\.\d+)?)\s*W\b/i);
    const q = c.qty || 1;
    panels += q;
    if(m) watts += (+m[1]) * q;
  });
  return { panels, kw: Math.round(watts)/1000 };
}
function cartExtraAutoQty(key){
  const cfg = cartExtrasCfg && cartExtrasCfg[key];
  if(!cfg) return 0;
  const st = cartPanelStats();
  if(key === 'transport') return st.kw > 0 ? Math.max(1, Math.ceil(st.kw / (cfg.kwPerTrip || 20))) : 0;
  return cfg.unit === 'kw' ? cartRound2(st.kw) : st.panels;
}
function cartExtraQty(key){
  const cfg = cartExtrasCfg && cartExtrasCfg[key];
  if(!cfg) return 0;
  if(cfg.mode === 'fixed') return 1;
  const sel = cartExtrasSel[key];
  const q = (sel && sel.qty != null && sel.qty !== '') ? +sel.qty : cartExtraAutoQty(key);
  return isFinite(q) && q > 0 ? q : 0;
}
function cartExtraUnitPrice(key){
  const cfg = cartExtrasCfg && cartExtrasCfg[key];
  if(!cfg) return 0;
  const sel = cartExtrasSel[key];
  // السعر بيتغيّر بس لو الأدمن فاتح التعديل للمندوب؛ غير كده سعر الأدمن (والسيرفر بيطبّق نفس القاعدة عند الحفظ)
  if(cfg.repEdit === true && sel && sel.price != null && sel.price !== '' && isFinite(+sel.price) && +sel.price >= 0) return +sel.price;
  return +cfg.price || 0;
}
function cartExtraAmount(key){
  const cfg = cartExtrasCfg && cartExtrasCfg[key];
  if(!cfg) return 0;
  const price = cartExtraUnitPrice(key);
  if(cfg.mode === 'fixed') return cartRound2(price);
  const qty = cartExtraQty(key);
  let amt = qty * price;
  if(key === 'transport' && qty > 0 && (+cfg.minimum || 0) > 0) amt = Math.max(amt, +cfg.minimum);
  return cartRound2(amt);
}
function cartExtraLines(){
  if(!cartExtrasCfg) return [];
  return CART_EXTRA_KEYS
    .filter(k=>cartExtrasSel[k] && cartExtrasSel[k].on && cartExtrasCfg[k])
    .map(k=>({ key:k, label:cartExtrasCfg[k].label, mode:cartExtrasCfg[k].mode, unit:cartExtrasCfg[k].unit,
               qty:cartExtraQty(k), unitPrice:cartExtraUnitPrice(k), amount:cartExtraAmount(k) }))
    .filter(l=>l.amount > 0);
}

function cartQuoteSig(){
  return JSON.stringify([cartDisplayMode, phoneTail(cartClientPhone), String(cartClientName||'').trim(),
    productCart.map(c=>[c.name, c.category, +c.price||0, c.qty||1]),
    cartExtraLines().map(l=>[l.key, l.qty, l.unitPrice, l.amount]), +cartSpecialAmt || 0, cartNotesOnly(), cartDiscountNote]);
}
// ملاحظات السلة بس (p:/x:) عشان ملاحظات عروض المنظومات ما تتخلطش معاها
function cartNotesOnly(){
  const n = cleanNotes(), out = {};
  Object.keys(n).forEach(k=>{ if(k.startsWith('p:') || k.startsWith('x:')) out[k] = n[k]; });
  return out;
}
function cartResetQuoteMeta(){
  cartSavedInfo = null; cartRevisionParent = null; cartPrevMatches = []; cartDisplayMode = 'detailed';
  cartExtrasSel = cartBlankExtrasSel(); cartSpecialAmt = 0; cartDiscountNote = '';
  Object.keys(quoteItemNotes).forEach(k=>{ if(k.startsWith('p:') || k.startsWith('x:')) delete quoteItemNotes[k]; });
}
function cartRefText(){
  const ok = cartSavedInfo && cartSavedInfo.ref && cartSavedInfo.sig === cartQuoteSig();
  return ok ? 'رقم العرض: ' + cartSavedInfo.ref : '';
}
function cartRevHintText(){
  const ok = cartSavedInfo && cartSavedInfo.ref && cartSavedInfo.sig === cartQuoteSig();
  if(ok || !cartRevisionParent || !cartRevisionParent.ref) return '';
  return '✏️ أي طباعة أو إرسال بعد هذا التعديل هيتسجل كمراجعة جديدة للعرض ' + cartRevisionParent.ref;
}
function refreshCartRefLines(){
  const t = cartRefText(), h = cartRevHintText();
  document.querySelectorAll('.cart-ref-line').forEach(el=>{ el.textContent = t; el.style.display = t ? '' : 'none'; });
  document.querySelectorAll('.cart-rev-hint').forEach(el=>{ el.textContent = h; el.style.display = h ? '' : 'none'; });
}
function cartKey(catIdx, ri){ return `${catIdx}:${ri}`; }
function cartHas(catIdx, ri){ return productCart.some(c=>c.catIdx===catIdx && c.ri===ri); }
function cartToggle(cat, catIdx, ri){
  if(cartHas(catIdx, ri)){
    productCart = productCart.filter(c=>!(c.catIdx===catIdx && c.ri===ri));
  } else {
    const row = cat.rows[ri];
    const nCols = cat.columns.length;
    const price = nCols>=2 ? row[nCols-2] : row[nCols-1];
    productCart.push({ catIdx, ri, name: row[0], category: cat.category, price, qty: 1 });
  }
}
function cartSetQty(idx, qty){
  qty = Math.max(1, Math.round(+qty) || 1);
  if(productCart[idx]) productCart[idx].qty = qty;
}
function cartTotals(){
  const itemsSubtotal = productCart.reduce((s,c)=>s + (parseFloat(c.price)||0) * (c.qty||1), 0);
  const extrasSubtotal = cartExtraLines().reduce((s,l)=>s + l.amount, 0);
  const gross = itemsSubtotal + extrasSubtotal;
  // خصم خاص/زيادة: موجب = خصم (لا يزيد عن الإجمالي)، سالب = زيادة — قبل الضريبة (زي الحاسبة)
  const adjIn = (typeof repAuthed !== 'undefined' && repAuthed) ? (+cartSpecialAmt || 0) : 0;
  const adj = adjIn > 0 ? Math.min(gross, adjIn) : adjIn;
  const subtotal = gross - adj;               // الإجمالي بدون ضريبة (بعد الخصم/الزيادة)
  const vat = subtotal * CART_VAT_RATE;
  const total = subtotal + vat;
  return { subtotal, vat, total, itemsSubtotal, extrasSubtotal, gross, adj };
}

// Known multi-word brand names checked before falling back to "first word",
// so e.g. "JA Solar 625W" groups under "JA Solar" not just "JA".
const KNOWN_PRODUCT_BRANDS = ['JA Solar','Canadian Solar','Jinko Solar','JinkoSolar','Astronergy','LONGi','AIKO','Jinko','Risen','Trina Solar','Trina','VEICHI','Huawei','Growatt','Deye','Solis','Sungrow','GoodWe'];
function extractProductBrand(cat, ri){
  const detail = (cat.productDetails && cat.productDetails[ri]) || {};
  if(detail.brand) return detail.brand;
  const name = (cat.rows[ri] && cat.rows[ri][0]) || '';
  // Only ever label something as a "brand" when it's a real manufacturer name
  // we recognize — otherwise the first word of a product name (e.g. "MCCB",
  // "FUSE", "Holder") gets mistaken for a brand, which is wrong.
  const hit = KNOWN_PRODUCT_BRANDS.find(b => name.toUpperCase().startsWith(b.toUpperCase()));
  return hit || '';
}

// شعار الماركة كـ chip صغير فوق/جنب صورة المنتج. الشعار يصل من السيرفر في
// productDetails[i].brandLogo (يُحسب من سجل الماركات). يرجع '' لو مفيش شعار.
function brandLogoChip(logo, name, extraCls){
  if(!logo) return '';
  return `<span class="brand-logo-chip ${extraCls||''}" title="${escAttr(name||'')}"><img class="brand-logo-img" src="${escAttr(logo)}" alt="${escAttr(name||'')}" loading="lazy"></span>`;
}

// Builds the two facets shown in the sidebar for the open category: brand
// (derived above) and a secondary spec facet based on the category's own
// first spec column (e.g. wattage for panels, current rating for batteries).
function computeCategoryFacets(cat){
  const brandCounts = {};
  const specCounts = {};
  const specLabel = cat.columns[1] || 'المواصفة';
  cat.rows.forEach((row, ri)=>{
    const b = extractProductBrand(cat, ri);
    if(b) brandCounts[b] = (brandCounts[b]||0) + 1;
    const v = row[1];
    if(v!=null && v!=='') specCounts[v] = (specCounts[v]||0) + 1;
  });
  return { brandCounts, specLabel, specCounts };
}

function getFilteredCategoryRowIdxs(cat){
  const q = categorySearchQuery.trim().toLowerCase();
  let idxs = cat.rows.map((_,ri)=>ri).filter(ri=>{
    if(hideUnavailableProducts && !isProductAvailable(cat, ri)) return false;
    if(productBrandFilter.size && !productBrandFilter.has(extractProductBrand(cat, ri))) return false;
    if(productSpecFilter.size && !productSpecFilter.has(String(cat.rows[ri][1]))) return false;
    if(q && !cat.rows[ri].join(' ').toLowerCase().includes(q)) return false;
    return true;
  });
  const nCols = cat.columns.length;
  const priceOf = ri => parseFloat(cat.rows[ri][nCols-2]) || 0;
  if(productSort==='price_asc') idxs = idxs.sort((a,b)=>priceOf(a)-priceOf(b));
  else if(productSort==='price_desc') idxs = idxs.sort((a,b)=>priceOf(b)-priceOf(a));
  else if(productSort==='name_asc') idxs = idxs.sort((a,b)=>String(cat.rows[a][0]).localeCompare(String(cat.rows[b][0]),'ar'));
  return idxs;
}

// Sticky cart bar (bottom) + expandable panel — lets someone pick several
// products across categories, then send ONE consolidated WhatsApp quote
// request instead of one message per product.
function renderProductCartBar(){
  if(!productCart.length) return '';
  const { subtotal, vat, total } = cartTotals();
  return `
  <div class="cart-panel-wrap no-print">
    ${cartPanelOpen ? `
    <div class="cart-panel">
      <div class="cart-panel-head">
        <div class="cart-panel-title">🛒 سلة المنتجات (${productCart.length})</div>
        <button class="cart-panel-close" id="cartPanelCloseBtn" type="button">✕</button>
      </div>
      <div class="cart-panel-list">
        ${productCart.map((c,idx)=>`
        <div class="cart-panel-row">
          <div class="info">
            <div class="name">${c.name}</div>
            <div class="cat">${c.category}</div>
          </div>
          <div class="cart-qty-stepper">
            <button type="button" class="cart-qty-btn" data-cartqtydec="${idx}" ${c.qty<=1?'disabled':''}>−</button>
            <input type="number" class="cart-qty-input" min="1" step="1" value="${c.qty}" data-cartqtyinput="${idx}">
            <button type="button" class="cart-qty-btn" data-cartqtyinc="${idx}">+</button>
          </div>
          <div class="price">${(c.price*c.qty).toLocaleString('en-US')} ﷼</div>
          <button class="rm" data-cartremove="${idx}" title="إزالة">✕</button>
        </div>`).join('')}
      </div>
      <div class="cart-panel-totals">
        <div class="cart-panel-total-row"><span>الإجمالي بدون ضريبة</span><span>${subtotal.toLocaleString('en-US',{maximumFractionDigits:2})} ﷼</span></div>
        <div class="cart-panel-total-row"><span>ضريبة القيمة المضافة (15%)</span><span>${vat.toLocaleString('en-US',{maximumFractionDigits:2})} ﷼</span></div>
        <div class="cart-panel-total-row grand"><span>الإجمالي شامل الضريبة</span><span>${total.toLocaleString('en-US',{maximumFractionDigits:2})} ﷼</span></div>
      </div>
      <div class="cart-panel-actions">
        <button class="btn ghost small" id="cartClearBtn" type="button">🗑 إفراغ السلة</button>
        ${repAuthed ? `<button class="btn small" id="cartPrepareQuoteBtn" type="button">🧾 تجهيز عرض سعر</button>` : ''}
        <button class="btn small pcard2-quote" id="cartRequestQuoteBtn" type="button">🗨️ طلب عرض سعر للسلة</button>
      </div>
      ${!repAuthed ? `<div class="notice-row" style="margin-top:6px">${infoIcon(`🧾 تجهيز عرض سعر رسمي (PDF) متاح للمناديب المسجّلين دخولهم فقط`)}</div>` : ''}
    </div>` : ''}
    <button class="cart-bar" id="cartBarToggleBtn" type="button">
      <span class="cart-bar-ic">🛒</span>
      <span class="cart-bar-txt">السلة: ${productCart.length} منتج — ${total.toLocaleString('en-US',{maximumFractionDigits:2})} ﷼ (شامل الضريبة)</span>
      <span class="cart-bar-chevron">${cartPanelOpen ? '▾' : '▴'}</span>
    </button>
  </div>`;
}

// One product card in the screenshot-style grid.
function renderProductCardV2(cat, catIdx, ri){
  const row = cat.rows[ri];
  const detail = (cat.productDetails && cat.productDetails[ri]) || {};
  const available = isProductAvailable(cat, ri);
  const thumb = detail.image || cat.categoryImage || '';
  const brand = extractProductBrand(cat, ri);
  const nCols = cat.columns.length;
  const priceVal = nCols>=2 ? row[nCols-2] : row[nCols-1];
  const specEntries = Object.entries(detail.specs||{}).slice(0,4);
  const fallbackSpecs = cat.columns.slice(1, Math.max(1,nCols-2)).map((c,i)=>[c, row[1+i]]);
  const chips = (specEntries.length ? specEntries : fallbackSpecs).slice(0,4);
  return `<div class="pcard2${available?'':' unavailable-row'}" data-search="${row.join(' ').toLowerCase()}">
    ${!available ? `<span class="pcard2-badge unavail">غير متاح</span>` : ''}
    <label class="pcard2-cartcheck" title="أضف للسلة">
      <input type="checkbox" data-carttoggle="${catIdx}:${ri}" ${cartHas(catIdx,ri)?'checked':''}>
      <span>🛒 أضف للسلة</span>
    </label>
    <div class="pcard2-photo">${thumb ? `<img src="${thumb}" alt="${row[0]}" loading="lazy">` : `<div class="noimg">📦</div>`}${brandLogoChip(detail.brandLogo, brand||detail.brand, 'on-photo')}</div>
    <div class="pcard2-body">
      ${brand ? `<div class="pcard2-brand">${brand}</div>` : ''}
      <div class="pcard2-name">${row[0]}</div>
      <div class="pcard2-specs">
        ${chips.map(([k,v])=>`<div class="pcard2-spec"><span class="k">${k}:</span> <span class="v">${v}</span></div>`).join('')}
      </div>
      <div class="pcard2-price">${!available ? `<span class="price-tbd">سوف يتوفر في اقرب وقت</span>` : (priceVal!=null && priceVal!=='') ? `${priceVal} ﷼ <small>بدون ضريبة</small>` : `<span class="price-tbd">السعر عند الطلب</span>`}</div>
    </div>
    <div class="pcard2-actions">
      <button class="btn ghost small" data-viewproduct="${catIdx}:${ri}">التفاصيل</button>
      <button class="btn small pcard2-quote" data-requestquote="${catIdx}:${ri}">🗨️ طلب عرض سعر</button>
    </div>
  </div>`;
}

function isProductAvailable(cat, ri){
  const detail = (cat.productDetails && cat.productDetails[ri]) || {};
  if(detail.available === false) return false;
  const row = cat.rows[ri];
  const nCols = cat.columns.length;
  const price = row ? row[nCols-2] : null;
  if(price === '' || price === null || price === undefined) return false;
  const n = parseFloat(price);
  if(isNaN(n) || n <= 0) return false;
  return true;
}

// Small heuristic so the icon spec-strip (temperature/weight/protection/etc.)
// works generically across every category's differently-named spec keys,
// without hand-mapping icons per product.
function specIcon(key){
  const k = String(key);
  if(/وزن/.test(k)) return '⚖️';
  if(/حماية|IP\d/i.test(k)) return '🛡️';
  if(/جهد|فولت|V\b/i.test(k)) return '⚡';
  if(/سعة|Ah\b/i.test(k)) return '🔋';
  if(/ضمان/.test(k)) return '📜';
  if(/حرارة|تشغيل|°/.test(k)) return '🌡️';
  if(/دورات|عمر/.test(k)) return '🔄';
  if(/كفاءة|%/.test(k)) return '📈';
  if(/أبعاد|مقاس|مم|mm/i.test(k)) return '📐';
  return '📌';
}
let detailTab = 'description'; // 'description' | 'specs' — product detail page tabs

// Panels live in D.panels (used by the calculator engine), not D.productCatalog
// — but reps want to browse them like any other product, with a real price
// (total panel price, excl. VAT, same convention as every other category).
// Building a synthetic category here reuses 100% of the existing catalog
// browsing/search/grid-list-toggle/detail-page code for free.
function buildCatalogWithPanels(realCatalog){
  if(!cachedPanelsPublic) ensurePanelsPublicLoaded();
  const panels = (cachedPanelsPublic || []).slice().sort(panelCmp);
  if(!panels.length) return realCatalog;
  const panelsCat = {
    category: 'الألواح الشمسية',
    // Matches the "last two columns = price pair" convention every other
    // category uses (so the existing card/detail renderers work unchanged);
    // panels only have one real price (excl. VAT), so it's duplicated here —
    // the detail-page table dedupes identical column names automatically.
    columns: ['الموديل', 'القدرة', 'السعر', 'السعر'],
    rows: panels.map(p => [`${p.brand} ${p.power}W`, `${p.power} واط`, p.priceExclVat ?? '', p.priceExclVat ?? '']),
    categoryImage: panels.find(p=>p.image)?.image || '',
    categoryInfo: '',
    productDetails: Object.fromEntries(panels.map((p,i) => [i, {
      image: p.image, description: p.description, specs: p.specs, datasheetUrl: p.datasheetUrl, brand: p.brand, brandLogo: p.brandLogo || '',
    }])),
  };
  return [panelsCat, ...realCatalog];
}

// "Similar products" rail on the detail page — other models from the same
// category, reusing the ready-card visual language for consistency.
function renderSimilarProducts(catalog, catIdx, excludeRowIdx){
  const cat = catalog[catIdx];
  if(!cat) return '';
  const others = cat.rows.map((r,i)=>({r,i})).filter(({i})=>i!==excludeRowIdx).slice(0,8);
  if(!others.length) return '';
  const nCols = cat.columns.length;
  return `
  <div class="card">
    <h3>منتجات مشابهة</h3>
    <div class="similar-rail">
      ${others.map(({r,i})=>{
        const d = (cat.productDetails && cat.productDetails[i]) || {};
        const img = d.image || cat.categoryImage;
        const price = r[nCols-2];
        return `<div class="ready-card" data-similar="${catIdx}:${i}">
          <div class="visual">${img ? `<img src="${img}" alt="${r[0]}" loading="lazy">` : `<div class="noimg">📦</div>`}${brandLogoChip(d.brandLogo, d.brand, 'on-photo small')}</div>
          <div class="body">
            <h3 class="name">${r[0]}</h3>
            <div class="price" style="color:var(--teal-dark)">${price} ﷼</div>
            <button class="btn ghost small full" data-similar="${catIdx}:${i}" style="margin-top:6px">‹ عرض التفاصيل</button>
          </div>
        </div>`;
      }).join('')}
    </div>
  </div>`;
}

/* =======================================================================
   Product-cart quote document — lets a logged-in rep (or guest) turn the
   product cart into a proper client-facing price quote: same banner/
   itemized-table/VAT/print/PDF/WhatsApp pipeline as the main system quote
   (reuses #quotePrintArea + downloadQuotePdf as-is), saved centrally via
   save-quote so it shows up in the customer database and the rep's history.
   ======================================================================= */
function validateCartClient(){
  if(!isValidClientPhone(cartClientPhone)){
    alert('من فضلك أدخل رقم هاتف العميل بشكل صحيح (05xxxxxxxx) — الاسم اختياري');
    return false;
  }
  return true;
}
async function saveCartQuote(){
  const asRep = !!(repUsername && repTokenMem);
  const asEmbedAdmin = (typeof embedAdminToken !== 'undefined' && !!embedAdminToken);
  if(!asRep && !asEmbedAdmin && !guestMode) return null;
  const sig = cartQuoteSig();
  // نفس العرض بالظبط (نفس البنود/الشكل/العميل) ما بيتحفظش مرتين — نرجّع الرمز المرجعي اللي اتحفظ
  if(cartSavedInfo && cartSavedInfo.sig === sig) return cartSavedInfo;
  const phoneT = phoneTail(cartClientPhone);
  const par = cartRevisionParent;
  // عرض اتحمّل للتعديل وطُبع/اتبعت من غير أي تغيير → نفس الرمز المرجعي، من غير مراجعة جديدة
  if(par && par.explicit && par.sig === sig && par.phone === phoneT && (par.total == null || par.total === Math.round(cartTotals().total))){
    cartSavedInfo = { sig, ref: par.ref };
    refreshCartRefLines();
    return cartSavedInfo;
  }
  const exLines = cartExtraLines();
  // أسعار التركيب/النقل اتحدّثت من الأدمن بعد ما العرض اتفتح → نعرض الجديد قبل الحفظ بدل ما نطبع سعر قديم
  if(asRep && exLines.length){
    const before = JSON.stringify(cartExtrasCfg);
    await loadCartExtras(true);
    if(cartExtrasCfg && JSON.stringify(cartExtrasCfg) !== before){
      render();
      alert('تم تحديث أسعار التركيب/النقل من الإدارة — راجع العرض ثم اطبع أو أرسل مرة أخرى.');
      return 'stale';
    }
  }
  const { subtotal, vat, total, itemsSubtotal, extrasSubtotal, adj } = cartTotals();
  const snapshot = {
    type: 'product-cart',
    displayMode: cartDisplayMode,
    vatRate: CART_VAT_RATE,
    items: productCart.map(c=>({name:c.name, category:c.category, price:c.price, qty:c.qty})),
    // السيرفر (trigger quotes_cart_enforce) بيعيد حساب البنود دي من إعدادات الأدمن عند الحفظ
    extras: exLines.map(l=>({ key:l.key, label:l.label, mode:l.mode, unit:l.unit, qty:l.qty, unitPrice:l.unitPrice, amount:l.amount })),
    specialDiscountAmt: cartRound2(adj),
    itemsSubtotal: cartRound2(itemsSubtotal), extrasSubtotal: cartRound2(extrasSubtotal),
    subtotal: cartRound2(subtotal), vat: cartRound2(vat), total: cartRound2(total)
  };
  { const n = cartNotesOnly(); if(Object.keys(n).length) snapshot.itemNotes = n; }
  if(cartDiscountNote && adj > 0) snapshot.discountNote = cartDiscountNote;
  if(par && par.ref && par.phone === phoneT) snapshot.revisionOf = par.ref;
  logLead({name:cartClientName, phone:cartClientPhone, hp:null, total:Math.round(total), date:new Date().toISOString()});
  let res = null;
  try{
    res = await callEngine('save-quote', asRep
      ? { token: repTokenMem, discountAdminToken: (adj !== 0 && discountUnlocked) ? adminTokenMem : undefined, clientName: cartClientName, clientPhone: cartClientPhone, hp: null, finalTotal: Math.round(total), snapshot }
      : asEmbedAdmin
      ? { adminToken: embedAdminToken, clientName: cartClientName, clientPhone: cartClientPhone, hp: null, finalTotal: Math.round(total), snapshot }
      : { guest: true, clientName: cartClientName, clientPhone: cartClientPhone, hp: null, finalTotal: Math.round(total), snapshot });
  }catch(e){
    res = null;
    const dbm = /\[CART_([A-Z_]+)(?:\|([^\]]*))?\]/.exec(String((e && e.message) || ''));
    if(dbm){
      if(dbm[1] === 'DISCOUNT_BELOW_COST' && dbm[2] != null && isFinite(+dbm[2])){ cartSpecialAmt = +dbm[2]; }
      alert(String(e.message).replace(/\s*\[CART_[^\]]*\]\s*$/, ''));
      render();
      return 'stale';
    }
    const d = e && e.data;
    if(d && ['prices-changed','discount-below-cost','discount-locked','item-not-in-catalog','empty-cart'].includes(d.code)){
      if(d.code === 'discount-below-cost' && d.maxDiscount != null){ cartSpecialAmt = d.maxDiscount; }
      alert(d.error + (d.code === 'prices-changed' && Array.isArray(d.changed) ? '\n' + d.changed.map(c=>`• ${c.name}: ${c.clientPrice} ← ${c.serverPrice}`).join('\n') : ''));
      render();
      return 'stale';
    }
  }
  if(res && res.ok){
    cartSavedInfo = { sig, ref: res.refCode || null };
    if(res.refCode) cartRevisionParent = { ref: res.refCode, phone: phoneT, explicit: false, sig };
    refreshCartRefLines();
    if(asRep) cartLookupPrev();
    return cartSavedInfo;
  }
  return null;
}
async function handleCartPrint(){
  if(!validateCartClient()) return;
  if(await saveCartQuote() === 'stale') return;
  const originalTitle = document.title;
  const ref = (cartSavedInfo && cartSavedInfo.ref) ? cartSavedInfo.ref + '_' : '';
  document.title = ('عرض-سعر-منتجات-'+ref+cartClientName).replace(/[\/\\?%*:|"<>]/g,'-');
  window.print();
  setTimeout(()=>{ document.title = originalTitle; }, 1000);
}
async function sendCartQuoteToClientWhatsapp(){
  if(!validateCartClient()) return;
  const phone = normalizePhone(cartClientPhone);
  if(phone.length<11){ alert('رقم هاتف العميل غير صحيح — تأكد إنه بالصيغة الصحيحة (05xxxxxxxx)'); return; }
  if(await saveCartQuote() === 'stale') return;
  const { total } = cartTotals();
  const ref = (cartSavedInfo && cartSavedInfo.ref) ? cartSavedInfo.ref : '';
  const filename = ('عرض-سعر-منتجات-'+(ref?ref+'-':'')+cartClientName).replace(/[^A-Za-z0-9\u0600-\u06FF\-]/g,'') + '.pdf';
  const ok = await downloadQuotePdf(filename);
  const refLine = ref ? `رقم العرض: ${ref}\n` : '';
  const msg = ok
    ? `${companyShort()} — ${companyBrand()}\n\nمرفق لكم عرض السعر (PDF) — تم تنزيله على هذا الجهاز باسم "${filename}"، الرجاء إرفاقه في هذه المحادثة 📎\n\nملخص العرض:\n${refLine}${cartClientName ? 'العميل: '+cartClientName+'\n' : ''}عدد الأصناف: ${productCart.length}\nالسعر النهائي شامل ضريبة القيمة المضافة: ${fmt(total)} ﷼\n\nللتواصل: ${COMPANY.phone||''}`
    : `${companyShort()} — ${companyBrand()}\n\nعرض سعر منتجات\n${refLine}${cartClientName ? 'العميل: '+cartClientName+'\n' : ''}عدد الأصناف: ${productCart.length}\nالسعر النهائي شامل ضريبة القيمة المضافة: ${fmt(total)} ﷼\n\nللتواصل: ${COMPANY.phone||''}`;
  setTimeout(()=>window.open('https://wa.me/'+phone+'?text='+encodeURIComponent(msg), '_blank'), ok?600:0);
}

/* ---- عروض سلة سابقة لنفس العميل (مندوب فقط) → تعديل كمراجعة جديدة R1/R2 ---- */
function cartFindCatalogPos(name, category){
  try{
    const cats = buildCatalogWithPanels(cachedProductCatalog || []);
    for(let ci=0; ci<cats.length; ci++){
      if(cats[ci].category !== category) continue;
      const ri = cats[ci].rows.findIndex(r=>r[0]===name);
      if(ri>=0) return { catIdx: ci, ri };
    }
  }catch(e){}
  return null;
}
async function loadCartExtras(silent){
  const auth = repTokenMem ? { token: repTokenMem } : (adminTokenMem ? { adminToken: adminTokenMem } : null);
  if(!auth) return;
  if(!silent){ cartExtrasLoading = true; cartExtrasError = ''; }
  try{
    const res = await fetch(CART_EXTRAS_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + SUPABASE_ANON_KEY, 'apikey': SUPABASE_ANON_KEY },
      body: JSON.stringify(auth)
    });
    const data = await res.json();
    if(!res.ok || !data.extras) throw new Error(data.error || 'خطأ في الخادم');
    cartExtrasCfg = data.extras;
    cartExtrasError = '';
  }catch(e){
    if(!silent) cartExtrasError = (e && e.message) || 'تعذر تحميل أسعار التركيب والنقل';
  }
  cartExtrasLoading = false;
  if(!silent){ try{ render(); }catch(e){} }
}
function renderCartPrevBox(){
  if(!cartPrevMatches.length) return '';
  return `<div style="margin-top:10px;background:#FCF3DE;border:1px solid #F0DDA6;border-radius:9px;padding:9px 11px;font-size:12px">
    🕓 هذا الرقم مسجّل عليه ${cartPrevMatches.length} عرض سلة سابق:
    ${cartPrevMatches.map((m,i)=>{
      const s = m.snapshot || {};
      const d = new Date(m.created_at);
      return `<div style="border-top:1px solid #F0DDA6;padding-top:8px;margin-top:8px">
        <b class="num">${esc(s.refCode||'—')}</b> — ${d.toLocaleDateString('en-GB')} — المندوب: <b>${esc(m.rep_display_name||'—')}</b><br>
        <span style="color:var(--muted)">${(s.items||[]).length} صنف &nbsp;|&nbsp; ${s.displayMode==='summary'?'عرض إجمالي':'عرض تفصيلي'} &nbsp;|&nbsp; الإجمالي: ${m.final_total!=null?fmt(+m.final_total):'—'} ﷼</span><br>
        <button class="btn small" type="button" data-cartloadprev="${i}" style="margin-top:6px">✏️ تعديل (مراجعة جديدة)</button>
      </div>`;
    }).join('')}
  </div>`;
}
function bindCartPrevBox(){
  document.querySelectorAll('[data-cartloadprev]').forEach(b=>{
    b.onclick = ()=>cartLoadPrev(cartPrevMatches[+b.dataset.cartloadprev]);
  });
}
async function cartLookupPrev(){
  const digits = String(cartClientPhone||'').replace(/\D/g,'');
  const setBox = ()=>{ const box = document.getElementById('cartPrevBox'); if(box){ box.innerHTML = renderCartPrevBox(); bindCartPrevBox(); } };
  if(digits.length<5 || !(repUsername && repTokenMem)){ cartPrevMatches = []; setBox(); return; }
  const mySeq = ++cartPrevSeq;
  let data;
  try{ data = await callEngine('find-client', { token: repTokenMem, phone: digits }); }catch(e){ return; }
  if(mySeq !== cartPrevSeq) return; // a newer keystroke already superseded this lookup
  cartPrevMatches = (data.matches||[]).filter(m=>m.snapshot && m.snapshot.type==='product-cart' && Array.isArray(m.snapshot.items));
  setBox();
}
function cartDebouncedLookupPrev(){
  clearTimeout(cartPrevTimer);
  cartPrevTimer = setTimeout(cartLookupPrev, 450);
}
function cartLoadPrev(m){
  if(!m || !m.snapshot) return;
  if(productCart.length && !confirm('سيتم استبدال بنود السلة الحالية ببنود هذا العرض. متابعة؟')) return;
  const s = m.snapshot;
  // البنود من الـ snapshot المجمّد (أسعار وقت العرض) — مش من أسعار الكتالوج الحالية
  productCart = s.items.map((it,i)=>{
    const loc = cartFindCatalogPos(it.name, it.category);
    return { catIdx: loc?loc.catIdx:-1, ri: loc?loc.ri:-(i+1), name: it.name, category: it.category, price: it.price, qty: Math.max(1, Math.round(+it.qty)||1) };
  });
  cartDisplayMode = s.displayMode === 'summary' ? 'summary' : 'detailed';
  cartClientName = m.client_name || cartClientName;
  // التركيب/النقل والخصم: الكميات والأسعار المفتوحة بترجع من العرض المحفوظ؛ السعر المقفول بيستخدم سعر الأدمن الحالي
  cartExtrasSel = cartBlankExtrasSel();
  (Array.isArray(s.extras) ? s.extras : []).forEach(e=>{
    if(cartExtrasSel[e.key]) cartExtrasSel[e.key] = { on:true, qty:(e.mode === 'fixed' ? null : e.qty), price:e.unitPrice };
  });
  cartSpecialAmt = +s.specialDiscountAmt || 0;
  cartDiscountNote = s.discountNote || '';
  { const keep = {}; Object.keys(quoteItemNotes).forEach(k=>{ if(!(k.startsWith('p:') || k.startsWith('x:'))) keep[k] = quoteItemNotes[k]; });
    quoteItemNotes = Object.assign(keep, s.itemNotes || {}); }
  cartSavedInfo = null;
  cartRevisionParent = s.refCode ? { ref: s.refCode, phone: phoneTail(cartClientPhone), explicit: true, sig: cartQuoteSig(),
    total: (m.final_total != null ? Math.round(Number(m.final_total)) : null) } : null;
  render();
}

function renderCartExtrasCard(){
  if(!repAuthed) return '';
  if(cartExtrasLoading) return `<div class="card no-print"><h3>التركيب والنقل</h3><div class="note">جارِ تحميل الأسعار...</div></div>`;
  if(cartExtrasError) return `<div class="card no-print"><h3>التركيب والنقل</h3><div class="note" style="color:var(--bad)">${esc(cartExtrasError)}</div><button class="btn ghost small" id="cartExtrasRetryBtn" type="button" style="margin-top:6px">إعادة المحاولة</button></div>`;
  if(!cartExtrasCfg) return '';
  const st = cartPanelStats();
  const rows = CART_EXTRA_KEYS.map(k=>{
    const cfg = cartExtrasCfg[k]; if(!cfg) return '';
    const sel = cartExtrasSel[k]; const on = !!sel.on;
    const qtyUnit = k === 'transport' ? 'رحلة' : (cfg.unit === 'kw' ? 'كيلووات' : 'لوح');
    const priceUnit = cfg.mode === 'fixed' ? 'مبلغ ثابت' : (k === 'transport' ? '﷼ / رحلة' : (cfg.unit === 'kw' ? '﷼ / كيلووات' : '﷼ / لوح'));
    const priceCell = cfg.repEdit === true
      ? `<input type="number" min="0" step="any" data-cxprice="${k}" value="${cartExtraUnitPrice(k)}" style="width:90px"> <span style="font-size:11px;color:var(--muted)">${priceUnit} 🔓</span>`
      : `<b class="num">${cartExtraUnitPrice(k).toLocaleString('en-US')}</b> <span style="font-size:11px;color:var(--muted)">${priceUnit} 🔒</span>`;
    const qtyCell = cfg.mode === 'fixed' ? '' : `<input type="number" min="0" step="any" data-cxqty="${k}" value="${cartExtraQty(k)}" style="width:80px" ${on?'':'disabled'}> <span style="font-size:11px;color:var(--muted)">${qtyUnit}</span>`;
    return `<div style="display:flex;flex-wrap:wrap;align-items:center;gap:10px;padding:8px 0;border-top:1px solid var(--line, #DEE7E4)">
      <label style="display:flex;align-items:center;gap:6px;min-width:170px;font-weight:700"><input type="checkbox" data-cxon="${k}" ${on?'checked':''}> ${esc(cfg.label)}</label>
      <div>${priceCell}</div>
      <div>${qtyCell}</div>
      <div style="margin-inline-start:auto;font-weight:700" class="num">${on ? cartExtraAmount(k).toLocaleString('en-US') + ' ﷼' : '—'}</div>
    </div>`;
  }).join('');
  const minNote = (cartExtrasCfg.transport && +cartExtrasCfg.transport.minimum > 0) ? ` الحد الأدنى للنقل ${(+cartExtrasCfg.transport.minimum).toLocaleString('en-US')} ﷼.` : '';
  return `<div class="card no-print">
    <h3 style="margin-bottom:6px">التركيب والنقل</h3>
    ${rows}
    <div class="notice-row" style="margin-top:8px">${infoIcon(`الألواح في السلة: ${st.panels} لوح (${st.kw} كيلووات) — الكميات المتغيرة بتتحسب منها تلقائيًا ويمكن تعديلها.${minNote} 🔒 السعر محدد من الإدارة · 🔓 مفتوح للتعديل.`)}</div>
  </div>`;
}
function renderCartAdjustCard(){
  if(!repAuthed) return '';
  return `<div class="card no-print">
    <h3 style="margin-bottom:6px">خصم خاص / زيادة</h3>
    ${discountUnlocked ? `
      <div style="display:flex;gap:8px">
        <input type="number" id="cartSpecialAmtInput" value="${cartSpecialAmt}" step="50" style="flex:1;min-width:0">
        ${signBtn('cartSpecialAmtInput')}
        <button class="btn small" id="cartSpecialAmtBtn" type="button">تأكيد</button>
      </div>
      <div class="notice-row" style="margin-top:6px">${infoIcon(`مبلغ صريح بالريال يُخصم من إجمالي البنود قبل الضريبة — استخدم رقمًا سالبًا مثل ‎-1000 لزيادة السعر بدلًا من خصمه. الخصم لا يتجاوز هامش الأصناف (لا بيع تحت التكلفة).`)}</div>
      <label style="margin-top:8px">ملاحظة الخصم <span style="color:var(--muted);font-weight:400">(اختياري، بتظهر للعميل بجوار الخصم)</span></label>
      <input type="text" id="cartDiscNoteInput" maxlength="120" value="${escAttr(cartDiscountNote)}">
      <div id="cartMaxDiscLine" class="note" style="margin-top:8px;font-size:11px">${cartMaxDiscText()}</div>` : `
      <button class="btn ghost small" id="cartUnlockDiscountBtn" type="button">فك القفل</button>
      <div class="notice-row" style="margin-top:6px">${infoIcon(`الخصم والزيادة مقفولين بكلمة سر الأدمن.`)}</div>`}
  </div>`;
}

function renderCartQuoteDocument(){
  if(repAuthed && !cartExtrasCfg && !cartExtrasLoading && !cartExtrasError) loadCartExtras();
  maybeRefreshCartAdminInfo();
  const { subtotal, vat, total, gross, adj } = cartTotals();
  const exLines = cartExtraLines();
  const exQty = l => l.mode === 'fixed' ? '—' : (cartRound2(l.qty).toLocaleString('en-US'));
  return `
  <div class="grid2">
    <div class="input-rail no-print">
      <div style="margin-bottom:12px">
        <button class="btn ghost small" id="cartQuoteBackBtn" type="button">→ رجوع للسلة</button>
      </div>
      <div class="card no-print">
        <h3 style="margin-bottom:8px">بيانات العميل</h3>
        <div class="field-group g2" style="display:grid;grid-template-columns:1fr;gap:10px">
          <div><label style="font-size:12px;color:var(--muted)">اسم العميل (اختياري)</label><input type="text" id="cartQuoteClientName" value="${cartClientName}" placeholder="اسم العميل"></div>
          <div><label style="font-size:12px;color:var(--muted)">رقم الجوال</label><input type="text" id="cartQuoteClientPhone" value="${cartClientPhone}" placeholder="05xxxxxxxx"></div>
        </div>
        <div id="cartPrevBox">${renderCartPrevBox()}</div>
      </div>

      <div class="card no-print">
        <h3 style="margin-bottom:8px">شكل عرض السعر</h3>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button type="button" class="btn small ${cartDisplayMode==='detailed'?'':'ghost'}" id="cartModeDetailedBtn">🧾 تفصيلي (سعر كل بند)</button>
          <button type="button" class="btn small ${cartDisplayMode==='summary'?'':'ghost'}" id="cartModeSummaryBtn">📋 إجمالي (البنود بدون أسعار)</button>
        </div>
        <div class="notice-row" style="margin-top:6px">${infoIcon(`${cartDisplayMode==='summary'?'يظهر في العرض: البنود والكميات فقط، ثم الإجمالي قبل الضريبة والضريبة والإجمالي بعدها.':'يظهر في العرض: سعر الوحدة وإجمالي كل بند، ثم الإجمالي قبل الضريبة والضريبة والإجمالي بعدها.'}`)}</div>
        <div class="note cart-rev-hint" style="margin-top:6px;font-size:11px;${cartRevHintText()?'':'display:none'}">${esc(cartRevHintText())}</div>
      </div>

      ${renderCartExtrasCard()}
      ${renderCartAdjustCard()}
      ${renderCartAdminInfoCard()}
    </div>
    <div id="quotePrintArea" class="quote-shell">
      <div class="card quote-banner" style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:14px;align-items:center;padding-top:16px;padding-bottom:16px">
        <div style="display:flex;align-items:center;gap:10px">
          <img src="${LOGO_SRC}" alt="${escAttr(companyBrand())}" style="width:46px;height:46px;object-fit:contain">
          <div>
            <div style="font-family:'Cairo',sans-serif;font-weight:800;font-size:16px">${esc(companyShort())}</div>
            <div style="font-size:10px;color:var(--muted);margin-top:2px">${[COMPANY.crNumber?'الرقم الوطني الموحد: '+esc(COMPANY.crNumber):'', COMPANY.commercialReg?'السجل التجاري: '+esc(COMPANY.commercialReg):'', COMPANY.vatNumber?'الرقم الضريبي: '+esc(COMPANY.vatNumber):''].filter(Boolean).join(' · ')}</div>
            <div style="font-size:11px;color:var(--muted);margin-top:1px">${esc(companyBrand())}${COMPANY.phone?' · '+companyPhoneHtml():''}</div>
          </div>
        </div>
        <div>
          <div style="font-size:11px;color:var(--muted);letter-spacing:.02em">عرض سعر مُقدَّم إلى</div>
          <div style="font-family:'Cairo',sans-serif;font-weight:800;font-size:18px;margin-top:1px">${cartClientName || '—'}</div>
          <div class="num" style="font-size:12.5px;color:var(--muted);margin-top:1px">${cartClientPhone || '—'}</div>
        </div>
        <div style="text-align:left">
          <div style="font-size:11px;color:var(--muted);letter-spacing:.02em">تاريخ العرض</div>
          <div class="num" style="font-size:14px;font-weight:700;margin-top:1px">${new Date().toLocaleDateString('en-GB')}</div>
          <div class="num cart-ref-line" style="font-size:12px;font-weight:700;margin-top:3px;${cartRefText()?'':'display:none'}">${esc(cartRefText())}</div>
        </div>
      </div>

      <div class="card">
        <h3 style="margin-bottom:2px">العرض المالي</h3>
        <div style="font-size:13px;margin:8px 0 4px">تحية طيبة وبعد،</div>
        <div style="font-size:13px;color:var(--ink);line-height:1.8">نتشرف بتقديم عرض السعر التالي للمنتجات المطلوبة.</div>
        <div class="note" style="margin-top:8px">
          ${repAuthed && repDisplayName ? `📋 قدّم هذا العرض: <b>${repDisplayName}</b>` : `🖥️ تم إصدار هذا العرض مباشرة عبر الحاسبة الإلكترونية`}
        </div>
      </div>

      <div class="card">
        <h3>تفصيل عرض السعر</h3>
        <table class="bom${anyNoteFor([...productCart.map(c=>'p:'+c.name), ...exLines.map(l=>'x:'+l.key)]) ? ' has-notes' : ''}">
          ${cartDisplayMode==='summary' ? `
          <thead><tr><th>#</th><th>المنتج</th><th>الفئة</th><th>الكمية</th>${noteTh()}</tr></thead>
          <tbody>
            ${productCart.map((c,i)=>`
              <tr>
                <td>${i+1}</td>
                <td class="bom-label">${esc(c.name)}</td>
                <td style="font-size:11.5px;color:var(--muted)">${esc(c.category)}</td>
                <td style="font-size:11.5px">${c.qty}</td>
                ${noteTd('p:'+c.name)}
              </tr>`).join('')}
            ${exLines.map((l,i)=>`
              <tr>
                <td>${productCart.length+i+1}</td>
                <td class="bom-label">${esc(l.label)}</td>
                <td style="font-size:11.5px;color:var(--muted)">تركيب ونقل</td>
                <td style="font-size:11.5px">${exQty(l)}</td>
                ${noteTd('x:'+l.key)}
              </tr>`).join('')}
          </tbody>` : `
          <thead><tr><th>#</th><th>المنتج</th><th>الفئة</th><th>الكمية</th><th>سعر الوحدة</th><th>الإجمالي</th>${noteTh()}</tr></thead>
          <tbody>
            ${productCart.map((c,i)=>`
              <tr>
                <td>${i+1}</td>
                <td class="bom-label">${esc(c.name)}</td>
                <td style="font-size:11.5px;color:var(--muted)">${esc(c.category)}</td>
                <td style="font-size:11.5px">${c.qty}</td>
                <td style="font-size:11.5px" class="num">${(+c.price).toLocaleString('en-US')} ﷼</td>
                <td style="font-size:11.5px;font-weight:700" class="num">${(c.price*c.qty).toLocaleString('en-US')} ﷼</td>
                ${noteTd('p:'+c.name)}
              </tr>`).join('')}
            ${exLines.map((l,i)=>`
              <tr>
                <td>${productCart.length+i+1}</td>
                <td class="bom-label">${esc(l.label)}</td>
                <td style="font-size:11.5px;color:var(--muted)">تركيب ونقل</td>
                <td style="font-size:11.5px">${exQty(l)}</td>
                <td style="font-size:11.5px" class="num">${l.mode === 'fixed' ? '—' : (+l.unitPrice).toLocaleString('en-US') + ' ﷼'}</td>
                <td style="font-size:11.5px;font-weight:700" class="num">${l.amount.toLocaleString('en-US')} ﷼</td>
                ${noteTd('x:'+l.key)}
              </tr>`).join('')}
          </tbody>`}
        </table>
        <div class="note" style="margin-top:10px">
          ${adj ? `<div style="display:flex;justify-content:space-between;padding:3px 0"><span>إجمالي البنود</span><span class="num" style="color:var(--ink)">${fmt(gross)} ﷼</span></div>${renderPriceAdjustLine(adj, cartDiscountNote)}` : ''}
          <div style="display:flex;justify-content:space-between;padding:3px 0"><span>الإجمالي بدون ضريبة</span><span class="num" style="color:var(--ink)">${fmt(subtotal)} ﷼</span></div>
          <div style="display:flex;justify-content:space-between;padding:3px 0"><span>ضريبة القيمة المضافة (15%)</span><span class="num" style="color:var(--ink)">${fmt(vat)} ﷼</span></div>
        </div>
        <div class="totalbar" style="justify-content:center">
          <div class="line">
            <div class="lbl">السعر النهائي شامل الضريبة</div>
            <div class="big num">${fmt(total)} ﷼</div>
          </div>
        </div>

        ${quoteTermsHtml({materials:true, start:'approval', installWarranty:false})}
        <div class="legal-note" style="margin-top:12px;font-size:11px;color:#B0432C;line-height:1.9">
          الارتباط بهذا السعر لمدة ثلاثة أيام عمل فقط من تاريخ العرض (${new Date().toLocaleDateString('en-GB')}).
        </div>
        <div class="contact-note" style="margin-top:12px;text-align:center;font-size:11px;color:var(--muted);line-height:1.9">
          <b style="color:var(--ink)">للتواصل</b><br>
          ${companyContactHtml()}
        </div>

        <div style="margin-top:16px;display:flex;gap:10px;flex-wrap:wrap" class="no-print">
          <button class="btn" onclick="handleCartPrint()">🖨️ طباعة / حفظ PDF</button>
          <button class="btn" style="background:#25D366;color:#fff" onclick="sendCartQuoteToClientWhatsapp()">📤 إرسال العرض للعميل (واتساب)</button>
        </div>
      </div>
    </div>
  </div>`;
}

// كارت الأدمن: أسعار التركيب (مدني/كهربائي) والنقل لعروض السلة — قسم مستقل داخل حاسبات الأنظمة ← عروض سلة المنتجات.
function renderCartExtrasAdminCard(){
  const cx = (adminConfig && adminConfig.offgrid && adminConfig.offgrid.cartExtras) || {};
  const sel = (v, cur) => v === cur ? 'selected' : '';
  const row = (key, title, unitHtml) => {
    const c = cx[key] || {};
    return `<tr>
      <td><b>${title}</b></td>
      <td><input type="number" step="any" min="0" id="a_cx_${key}_price" value="${c.price ?? 0}" style="width:100px"></td>
      <td><select id="a_cx_${key}_mode">
        <option value="variable" ${sel('variable', c.mode === 'fixed' ? 'fixed' : 'variable')}>متغير (سعر الوحدة × الكمية)</option>
        <option value="fixed" ${sel('fixed', c.mode === 'fixed' ? 'fixed' : 'variable')}>ثابت (مبلغ واحد للبند)</option>
      </select></td>
      <td>${unitHtml}</td>
      <td><select id="a_cx_${key}_edit">
        <option value="0" ${c.repEdit === true ? '' : 'selected'}>🔒 مقفول — سعر الأدمن فقط</option>
        <option value="1" ${c.repEdit === true ? 'selected' : ''}>🔓 مفتوح للمندوب</option>
      </select></td>
    </tr>`;
  };
  const unitSel = key => `<select id="a_cx_${key}_unit">
      <option value="panel" ${sel('panel', (cx[key] || {}).unit === 'kw' ? 'kw' : 'panel')}>﷼ لكل لوح</option>
      <option value="kw" ${sel('kw', (cx[key] || {}).unit === 'kw' ? 'kw' : 'panel')}>﷼ لكل كيلووات</option>
    </select>`;
  const t = cx.transport || {};
  return `
  <div class="card">
    <h3>عروض سلة المنتجات <span class="tag">يظهر للمندوب في عرض السعر</span></h3>
    <div class="notice-row" style="margin-bottom:10px">${infoIcon(`أسعار بيع فقط. <b>ثابت</b> = مبلغ واحد للبند مهما كان حجم المنظومة. <b>متغير</b> = سعر الوحدة × الكمية (الكمية بتتحسب تلقائيًا من الألواح في السلة والمندوب يقدر يعدّلها). <b>مفتوح للمندوب</b> = المندوب يقدر يغيّر سعر البند في العرض؛ <b>مقفول</b> = بيتسجّل بسعرك دايمًا (والسيرفر هو اللي يطبّق ده عند الحفظ).`)}</div>
    <div style="overflow-x:auto">
    <table class="admtable">
      <thead><tr><th>البند</th><th>السعر (﷼)</th><th>نوع التسعير</th><th>الوحدة (للمتغير)</th><th>تعديل المندوب</th></tr></thead>
      <tbody>
        ${row('civil', 'التركيب المدني', unitSel('civil'))}
        ${row('elec', 'التركيب الكهربائي', unitSel('elec'))}
        ${row('transport', 'النقل', `﷼ لكل رحلة (رحلة كل <input type="number" step="any" min="1" id="a_cx_transport_kwpertrip" value="${t.kwPerTrip ?? 20}" style="width:60px"> كيلووات)`)}
      </tbody>
    </table>
    </div>
    <div class="assump" style="margin-top:10px">
      <div><label>الحد الأدنى للنقل (﷼)</label><input type="number" step="any" min="0" id="a_cx_transport_min" value="${t.minimum ?? 0}"></div>
    </div>
  </div>`;
}

function renderProducts(){
  if(cartQuoteView && !repAuthed){ cartQuoteView = false; }
  if(cartQuoteView) return renderCartQuoteDocument();
  if(!cachedProductCatalog && !productCatalogLoading && !productCatalogError){
    loadProductCatalog();
  }
  if(productCatalogLoading && !cachedProductCatalog){
    return `<div class="card" style="max-width:420px;margin:60px auto;text-align:center"><h3>جارِ التحميل...</h3></div>`;
  }
  if(productCatalogError){
    return `<div class="card" style="max-width:420px;margin:60px auto;text-align:center">
      <h3 style="color:#B0432C">تعذر تحميل قائمة المنتجات</h3>
      <div class="note">${productCatalogError}</div>
      <button class="btn small" id="retryProductsBtn" style="margin-top:12px">إعادة المحاولة</button>
    </div>`;
  }
  const catalog = buildCatalogWithPanels(cachedProductCatalog || []);
  let innerHtml = '';

  // ---- Level 3: single product detail page ----
  if(productsNav==='detail' && selectedProduct){
    const cat = catalog[selectedProduct.catIdx];
    const row = cat && cat.rows[selectedProduct.rowIdx];
    if(!cat || !row){ productsNav='category'; selectedProduct=null; }
    else {
      const detail = (cat.productDetails && cat.productDetails[selectedProduct.rowIdx]) || {};
      const img = detail.image || cat.categoryImage;
      const available = isProductAvailable(cat, selectedProduct.rowIdx);
      // price = second-to-last column, same convention used everywhere else (excl. VAT)
      const priceVal = row[cat.columns.length-2];
      const specEntries = Object.entries(detail.specs||{});
      const otherCols = cat.columns.map((c,i)=>({c,i})).filter(({c,i},idx,arr)=>i!==0 && !c.includes('شامل الضريبة') && arr.findIndex(x=>x.c===c)===idx && arr.findIndex(x=>x.c===c)!==arr.length-1);
      // كل المواصفات في جدول واحد: مواصفات المنتج التفصيلية (كانت في الكروت) + أعمدة الكتالوج، بدون تكرار
      const _seen = new Set();
      const allSpecRows = [];
      specEntries.forEach(([k,v])=>{ const key=String(k).trim(); if(v==null||v===''||_seen.has(key)) return; _seen.add(key); allSpecRows.push([k,v]); });
      otherCols.forEach(({c,i})=>{ const key=String(c).trim(); const v=row[i]; if(v==null||v===''||_seen.has(key)) return; _seen.add(key); allSpecRows.push([c,v]); });
      innerHtml = `
      <div class="card no-print">
        <div class="crumbs">
          <button id="crumbAllCats">كل الفئات</button>
          <span class="sep">/</span>
          <button id="backToCategoryBtn">${cat.category}</button>
          <span class="sep">/</span>
          <span class="current">${row[0]}</span>
        </div>
      </div>
      <div class="card">
        <div class="detail-split">
          <div class="photo">${img ? `<img src="${img}" alt="${row[0]}" loading="lazy">` : `<div class="noimg">📦</div>`}${brandLogoChip(detail.brandLogo, detail.brand, 'on-photo')}</div>
          <div class="detail-info">
            <div class="detail-topline">
              <span class="detail-cat-badge">${cat.category}</span>
              ${!available ? `<span class="unavail-chip">غير متاح حاليًا</span>` : `<span class="detail-avail">✓ متوفر</span>`}
              <button type="button" class="share-icon-btn no-print" id="shareProductLinkBtn" title="مشاركة المنتج" aria-label="مشاركة المنتج" data-shareproduct="${selectedProduct.catIdx}:${selectedProduct.rowIdx}" data-sharename="${escAttr(String(row[0]))}" data-shareprice="${available && priceVal!=null && priceVal!=='' ? escAttr(String(priceVal)) : ''}" data-sharebrand="${escAttr(detail.brand||'')}"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 10.5l6.8-4M8.6 13.5l6.8 4"/></svg></button>
            </div>
            ${detail.brand ? `<div class="detail-brand-name">${esc(detail.brand)}</div>` : ''}
            <h2 class="detail-title">${row[0]}</h2>
            <div class="detail-price-block">
              ${available
                ? `<span class="big-price">${priceVal} ﷼</span><span class="detail-vat">بدون ضريبة القيمة المضافة 15%</span>`
                : `<div class="big-price" style="font-size:20px;color:var(--muted)">سوف يتوفر في اقرب وقت</div>`}
            </div>
            <div class="detail-cta no-print">
              <button type="button" class="btn pcard2-quote detail-quote-main" data-requestquote="${selectedProduct.catIdx}:${selectedProduct.rowIdx}">🗨️ طلب عرض سعر</button>
              <div class="detail-actions-row">
                <label class="pcard2-cartcheck detail-cartcheck" title="أضف للسلة">
                  <input type="checkbox" data-carttoggle="${selectedProduct.catIdx}:${selectedProduct.rowIdx}" ${cartHas(selectedProduct.catIdx,selectedProduct.rowIdx)?'checked':''}>
                  <span>🛒 ${cartHas(selectedProduct.catIdx,selectedProduct.rowIdx)?'في السلة':'أضف للسلة'}</span>
                </label>
                <button type="button" class="btn ghost small share-wa-btn" id="shareWhatsappBtn" data-shareproduct="${selectedProduct.catIdx}:${selectedProduct.rowIdx}" data-sharename="${escAttr(String(row[0]))}" data-shareprice="${available && priceVal!=null && priceVal!=='' ? escAttr(String(priceVal)) : ''}" data-sharebrand="${escAttr(detail.brand||'')}">💬 أرسله عبر واتساب</button>
              </div>
            </div>
            ${detail.datasheetUrl ? `<a href="${detail.datasheetUrl}" target="_blank" rel="noopener" class="detail-datasheet">📄 تحميل الداتا شيت</a>` : ''}
          </div>
        </div>
      </div>
      <div class="card">
        <div class="detail-tabs-nav no-print">
          <button class="${detailTab==='description'?'active':''}" data-detailtab="description">الوصف</button>
          <button class="${detailTab==='specs'?'active':''}" data-detailtab="specs">المواصفات</button>
        </div>
        ${detailTab==='description' ? `
          ${detail.description ? `<div class="note" style="font-size:13px">${detail.description}</div>` : `<div class="note">لا يوجد وصف مفصّل لهذا المنتج بعد.</div>`}
        ` : `
          ${allSpecRows.length ? `<table class="admtable">
            <tbody>
              ${allSpecRows.map(([k,v])=>`<tr><td class="spec-k" style="font-weight:600">${k}</td><td class="num">${v}</td></tr>`).join('')}
            </tbody>
          </table>` : `<div class="note">لا توجد مواصفات مفصّلة لهذا المنتج بعد.</div>`}
        `}
      </div>
      ${renderSimilarProducts(catalog, selectedProduct.catIdx, selectedProduct.rowIdx)}`;
    }
  }

  // ---- Level 2: filterable product grid within one category (screenshot-style) ----
  let categoryFacetsHtml = '';
  if(productsNav==='category' && selectedCategoryIdx!=null){
    const cat = catalog[selectedCategoryIdx];
    if(!cat){ productsNav='categories'; }
    else {
      const facets = computeCategoryFacets(cat);
      const allIdxs = getFilteredCategoryRowIdxs(cat);
      const total = allIdxs.length;
      const perPage = productsPerPage===Infinity ? total || 1 : productsPerPage;
      const totalPages = Math.max(1, Math.ceil(total / perPage));
      if(productsCurrentPage > totalPages) productsCurrentPage = totalPages;
      const start = (productsCurrentPage-1) * perPage;
      const pageIdxs = allIdxs.slice(start, start + perPage);

      const activeChips = [];
      if(categorySearchQuery) activeChips.push({label:`"${categorySearchQuery}"`, kind:'search'});
      productBrandFilter.forEach(b=>activeChips.push({label:b, kind:'brand', value:b}));
      productSpecFilter.forEach(v=>activeChips.push({label:v, kind:'spec', value:v}));

      // Facet panel rendered inside the persistent sidebar (below the category nav).
      const activeFacetCount = productBrandFilter.size + productSpecFilter.size + (hideUnavailableProducts ? 1 : 0);
      categoryFacetsHtml = `
      <div class="facet-panel" role="dialog" aria-label="تصفية المنتجات">
        <div class="facet-sheet-head">
          <div class="facet-sheet-title">تصفية المنتجات</div>
          <button type="button" class="facet-close" data-closefacets aria-label="إغلاق">✕</button>
        </div>
        <div class="facet-panel-title">تصفية المنتجات</div>
        ${Object.keys(facets.brandCounts).length>1 ? `
        <div class="facet-group">
          <div class="facet-group-title">العلامة التجارية</div>
          ${Object.entries(facets.brandCounts).sort((a,b)=>b[1]-a[1]).map(([b,n])=>`
            <label class="facet-check">
              <input type="checkbox" data-brandfacet="${b}" ${productBrandFilter.has(b)?'checked':''}>
              <span class="lbl">${b}</span><span class="cnt">(${n})</span>
            </label>`).join('')}
        </div>` : ''}
        ${(Object.keys(facets.specCounts).length>1 && !/وصف/.test(facets.specLabel)) ? `
        <div class="facet-group">
          <div class="facet-group-title">${facets.specLabel}</div>
          ${Object.entries(facets.specCounts).map(([v,n])=>`
            <label class="facet-check">
              <input type="checkbox" data-specfacet="${v}" ${productSpecFilter.has(v)?'checked':''}>
              <span class="lbl">${v}</span><span class="cnt">(${n})</span>
            </label>`).join('')}
        </div>` : ''}
        <label class="facet-check">
          <input type="checkbox" id="hideUnavailableToggle" ${hideUnavailableProducts?'checked':''}>
          <span class="lbl">إخفاء غير المتاح</span>
        </label>
        ${(productBrandFilter.size||productSpecFilter.size||categorySearchQuery||hideUnavailableProducts) ? `<button class="btn ghost small full" id="clearCategoryFiltersBtn" style="margin-top:8px">🔄 مسح كل الفلاتر</button>` : ''}
        <div class="facet-sheet-foot">
          <button type="button" class="btn teal full" data-closefacets>عرض ${total} منتج</button>
        </div>
      </div>`;

      innerHtml = `
      <div class="card no-print">
        <div class="crumbs" style="margin-bottom:var(--sp-2)">
          <button id="backToCategoriesBtn">كل الفئات</button>
          <span class="sep">/</span>
          <span class="current">${cat.category}</span>
        </div>
        <div class="note" style="color:var(--bad);font-weight:600;margin-bottom:10px">⚠️ الأسعار بدون ضريبة القيمة المضافة (15%)</div>
        <div class="catalog-toolbar">
          <input type="text" id="productSearch" placeholder="ابحث عن منتج..." value="${categorySearchQuery}">
          <button type="button" class="btn ghost facet-open-btn" data-openfacets aria-haspopup="dialog">🎛 تصفية${activeFacetCount ? ` (${activeFacetCount})` : ''}</button>
          <select id="productSortSelect">
            <option value="default" ${productSort==='default'?'selected':''}>ترتيب حسب: الأكثر مبيعًا</option>
            <option value="price_asc" ${productSort==='price_asc'?'selected':''}>الأقل سعرًا</option>
            <option value="price_desc" ${productSort==='price_desc'?'selected':''}>الأعلى سعرًا</option>
            <option value="name_asc" ${productSort==='name_asc'?'selected':''}>الاسم (أ-ي)</option>
          </select>
          <select id="productsPerPageSelect">
            <option value="12" ${productsPerPage===12?'selected':''}>عرض 12</option>
            <option value="24" ${productsPerPage===24?'selected':''}>عرض 24</option>
            <option value="48" ${productsPerPage===48?'selected':''}>عرض 48</option>
            <option value="all" ${productsPerPage===Infinity?'selected':''}>عرض الكل</option>
          </select>
          <div class="viewmode-toggle" role="group" aria-label="طريقة العرض" style="margin-top:0">
            <button class="${productViewMode==='cards'?'active':''}" data-viewmode="cards">▦ كروت</button>
            <button class="${productViewMode==='list'?'active':''}" data-viewmode="list">☰ ليستة</button>
          </div>
        </div>
        ${activeChips.length ? `
        <div class="filter-chips">
          ${activeChips.map(c=>`<span class="filter-chip" data-clearchip="${c.kind}" data-chipvalue="${c.value||''}">${c.label} <span class="x">✕</span></span>`).join('')}
          <button class="filter-chip clearall" id="clearCategoryFiltersBtn2">مسح الكل 🗑</button>
        </div>` : ''}
        <div class="note" style="margin-top:8px">عرض ${total ? (start+1) : 0}–${Math.min(start+perPage,total)} من ${total} منتج</div>
      </div>
      <div class="pcard2-grid view-${productViewMode}">
        ${pageIdxs.map(ri=>renderProductCardV2(cat, selectedCategoryIdx, ri)).join('')}
        ${!pageIdxs.length ? `<div class="card" style="grid-column:1/-1"><div class="note" style="text-align:center;padding:20px">لا توجد منتجات مطابقة لهذه الفلاتر.</div></div>` : ''}
      </div>
      ${totalPages>1 ? `
      <div class="pagination">
        <button class="pg-btn" id="pgPrevBtn" ${productsCurrentPage<=1?'disabled':''}>‹</button>
        ${Array.from({length:totalPages},(_,i)=>i+1).map(p=>`<button class="pg-btn ${p===productsCurrentPage?'active':''}" data-pgpage="${p}">${p}</button>`).join('')}
        <button class="pg-btn" id="pgNextBtn" ${productsCurrentPage>=totalPages?'disabled':''}>›</button>
      </div>` : ''}`;
    }
  }

  // ---- Level 1: main categories landing page ----
  if(!innerHtml){
    const gq = (productsGlobalSearch||'').trim().toLowerCase();
    let globalMatches = [];
    if(gq){
      catalog.forEach((cat,ci)=>{
        cat.rows.forEach((row,ri)=>{
          if(row.join(' ').toLowerCase().includes(gq)) globalMatches.push({cat, ci, row, ri});
        });
      });
    }
    innerHtml = `
    <div class="card no-print">
      <h3>قائمة المنتجات</h3>
      <div class="notice-row">${infoIcon(`اختر نوع المنتج لعرض الموديلات المتاحة، أو تصفح المنظومات الجاهزة أدناه`)}</div>
      <div class="note" style="color:var(--bad);font-weight:600;margin-top:4px">⚠️ جميع الأسعار المعروضة بدون ضريبة القيمة المضافة (15%)</div>
      <input type="text" id="productGlobalSearch" placeholder="ابحث في كل المنتجات..." value="${productsGlobalSearch||''}" style="margin-top:10px">
      ${!gq ? `<div class="viewmode-toggle" role="group" aria-label="طريقة العرض" data-catview-toggle>
        <button class="${categoriesViewMode==='cards'?'active':''}" data-catviewmode="cards">▦ شبكة</button>
        <button class="${categoriesViewMode==='list'?'active':''}" data-catviewmode="list">☰ ليستة</button>
      </div>` : ''}
    </div>
    ${gq ? `
    <div class="card">
      <div class="note">${globalMatches.length} نتيجة عن "${productsGlobalSearch}"</div>
      <div class="model-list view-cards" style="margin-top:8px">
        ${globalMatches.map(({cat,ci,row,ri})=>{
          const available = isProductAvailable(cat, ri);
          const detail = (cat.productDetails && cat.productDetails[ri]) || {};
          const thumb = detail.image || '';
          const nCols = cat.columns.length;
          const priceVal = nCols>=2 ? row[nCols-2] : row[nCols-1];
          return `<div class="model-card${available?'':' unavailable-row'}">
            ${thumb ? `<img class="thumb" src="${thumb}" alt="${row[0]}" loading="lazy">` : `<div class="thumb-noimg">📦</div>`}
            <div class="body">
              <div class="name">${row[0]}${brandLogoChip(detail.brandLogo, detail.brand, 'inline')}${!available?' <span class="unavail-chip">غير متاح</span>':''}</div>
              <div class="specs"><span>${cat.category}</span></div>
            </div>
            <div class="side">
              <div class="price">${available ? `${priceVal} ﷼<small>بدون ضريبة</small>` : `<span class="price-tbd">سوف يتوفر في اقرب وقت</span>`}</div>
              <button class="btn ghost small" data-viewproduct="${ci}:${ri}">التفاصيل</button>
            </div>
          </div>`;
        }).join('')}
        ${!globalMatches.length ? `<div class="note" style="padding:10px">لا توجد نتائج مطابقة.</div>` : ''}
      </div>
    </div>` : `
    <div class="category-grid view-${categoriesViewMode}">
      <div class="category-card" onclick="window.goToView('ready')" style="cursor:pointer">
        <div class="noimg">🗂️</div>
        <div class="overlay">
          <h3>منظومات جاهزة (عروض جاهزة)</h3>
          <div class="count">تصفّح المنظومات المجهزة مسبقًا بسعر ثابت</div>
        </div>
      </div>
      <div class="category-card" onclick="window.goToView('irrigation-quick')" style="cursor:pointer">
        <div class="noimg">🚜</div>
        <div class="overlay">
          <h3>مواتير الري بالطاقة الشمسية</h3>
          <div class="count">اختر قدرة الموتور/الغاطس واحصل على السعر فورًا</div>
        </div>
      </div>
      ${catalog.map((cat,ci)=>`
        <div class="category-card" data-opencat="${ci}">
          ${cat.categoryImage ? `<img src="${cat.categoryImage}" alt="${cat.category}" loading="lazy">` : `<div class="noimg">📦</div>`}
          <div class="overlay">
            <h3>${cat.category}</h3>
            <div class="count">${cat.rows.length} موديل</div>
          </div>
        </div>`).join('')}
    </div>
    ${!catalog.length ? `<div class="card"><div class="note">لا توجد منتجات مسجّلة بعد.</div></div>` : ''}
    `}
    `;
  }

  // ---- Persistent category sidebar (hybrid: sidebar + cards) ----
  const sidebarHtml = `
  <aside class="catalog-sidebar no-print">
    <div class="catalog-sidebar-head">
      <div class="catalog-sidebar-title">تصفّح المنتجات</div>
      <div class="catalog-sidebar-sub">${catalog.reduce((s,c)=>s+c.rows.length,0)} موديل في ${catalog.length} فئة</div>
    </div>
    <nav class="catalog-nav">
      <button class="catalog-nav-btn ${productsNav==='categories'?'active':''}" id="sidebarAllCatsBtn" type="button">
        <span class="ic">🗂️</span><span class="lbl">كل الفئات</span>
      </button>
      ${catalog.map((cat,ci)=>`
        <button class="catalog-nav-btn ${(productsNav==='category'||productsNav==='detail')&&selectedCategoryIdx===ci?'active':''}" data-opencat="${ci}" type="button">
          <span class="ic">📦</span><span class="lbl">${cat.category}</span><span class="cnt">${cat.rows.length}</span>
        </button>`).join('')}
      <button class="catalog-nav-btn" onclick="window.goToView('ready')" type="button">
        <span class="ic">🧰</span><span class="lbl">منظومات جاهزة</span>
      </button>
      <button class="catalog-nav-btn ${currentView==='irrigation-quick'?'active':''}" onclick="window.goToView('irrigation-quick')" type="button">
        <span class="ic">🚜</span><span class="lbl">مواتير الري بالطاقة الشمسية</span>
      </button>
    </nav>
    ${categoryFacetsHtml}
  </aside>`;

  if(!categoryFacetsHtml) facetSheetOpen = false; // اللوحة موجودة بس في صفحة الفئة
  return `<div class="catalog-shell${facetSheetOpen?' facets-open':''}">${sidebarHtml}<div class="facet-backdrop" data-closefacets></div><div class="catalog-main">${innerHtml}</div></div>${renderProductCartBar()}`;
}


async function loadProductCatalog(){
  productCatalogLoading = true;
  productCatalogError = null;
  try{
    const data = await callEngine('get-product-catalog', {});
    cachedProductCatalog = data.productCatalog || [];
  }catch(e){
    productCatalogError = e.message || 'تعذر الاتصال بالخادم';
  }
  productCatalogLoading = false;
  render();
}

// ---------------------------------------------------------------------------
// Ready-made off-grid packages — display-only browsing (no sizing calculation).
// A rep/client picks one of these fixed named systems instead of running the
// dynamic off-grid calculator. Data comes straight from D.readyOffgridSystems.
// ---------------------------------------------------------------------------
async function loadReadySystems(){
  readySystemsLoading = true;
  readySystemsError = null;
  try{
    const data = await callEngine('get-ready-offgrid-systems', {});
    cachedReadySystems = data.systems || [];
  }catch(e){
    readySystemsError = e.message || 'تعذر الاتصال بالخادم';
  }
  readySystemsLoading = false;
  render();
}

/* ---- أسعار قائمة المنتجات: السعر المُسجَّل = قبل الضريبة، والعمود الأخير "السعر شامل الضريبة" بيتحسب تلقائيًا من نسبة الضريبة المسجلة في النظام ---- */
function catVatRate(){
  const el = (typeof document !== 'undefined') ? document.getElementById('a_vat') : null;
  const v = el ? parseFloat(el.value) : NaN;
  const r = isFinite(v) ? v : parseFloat(typeof adminConfig !== 'undefined' && adminConfig ? adminConfig.vat : NaN);
  return (isFinite(r) && r >= 0) ? r : 0.15;
}
// نفس اتفاق المحرك: السعر قبل الضريبة = قبل-الأخير، والأخير = شامل الضريبة (لو اسمه فيه "شامل")
function catPriceCols(cat){
  const cols = (cat && cat.columns) || [];
  const n = cols.length;
  return (n >= 2 && /شامل/.test(cols[n-1])) ? { price: n-2, incl: n-1 } : null;
}
function catInclPrice(priceVal, vat){
  const s = String(priceVal == null ? '' : priceVal).replace(/,/g, '').trim();
  const p = parseFloat(s);
  if(s === '' || !isFinite(p)) return '';
  return (Math.round(p * (1 + vat) * 100 + 1e-7) / 100).toFixed(2);
}
function catSyncInclPrices(){
  if(typeof adminConfig === 'undefined' || !adminConfig) return;
  const vr = catVatRate();
  (adminConfig.productCatalog || []).forEach(cat=>{
    const pc = catPriceCols(cat); if(!pc) return;
    (cat.rows || []).forEach(r=>{ r[pc.incl] = catInclPrice(r[pc.price], vr); });
  });
}

function openAddProductModal(catIdx){
  const cat = adminConfig.productCatalog[catIdx];
  document.getElementById('apm_categoryName').textContent = `الفئة: ${cat.category}`;
  const fieldsEl = document.getElementById('apm_fields');
  const apmPc = catPriceCols(cat);
  fieldsEl.innerHTML = cat.columns.map((col,i)=>{
    const isPrice = /سعر/.test(col);
    if(apmPc && i === apmPc.incl){
      return `<div class="modal-field">
      <label>${col} (يُحسب تلقائيًا)</label>
      <input data-apmfield="${i}" type="text" readonly tabindex="-1" placeholder="يُحسب من السعر قبل الضريبة" style="background:#F6F8F7;color:#63736F">
      <div class="modal-error" data-apmerr="${i}"></div>
    </div>`;
    }
    return `<div class="modal-field">
      <label>${col}${isPrice?' (رقم)':''}${apmPc && i === apmPc.price ? ' — قبل الضريبة' : ''}</label>
      <input data-apmfield="${i}" type="${isPrice?'number':'text'}" placeholder="${col}">
      <div class="modal-error" data-apmerr="${i}"></div>
    </div>`;
  }).join('');
  if(apmPc){
    const pIn = fieldsEl.querySelector(`[data-apmfield="${apmPc.price}"]`);
    const iIn = fieldsEl.querySelector(`[data-apmfield="${apmPc.incl}"]`);
    if(pIn && iIn) pIn.addEventListener('input', ()=>{ iIn.value = catInclPrice(pIn.value, catVatRate()); });
  }
  document.getElementById('apm_error').style.display = 'none';
  document.getElementById('addProductModalOverlay').dataset.cat = catIdx;
  document.getElementById('addProductModalOverlay').style.display = 'flex';
}

function getReadyInverterModelOptions(cfg){
  const cat = (cfg.productCatalog||[]).find(c=>(c.category||'').includes('انفرتر'));
  if(!cat) return [];
  return cat.rows.map(r=>r[0]).filter(m=>/(\d+(\.\d+)?)\s*KW/i.test(m) && !/^VLT|^VHT|Rack/i.test(m));
}
function getReadyBatteryModelOptions(cfg){
  const cat = (cfg.productCatalog||[]).find(c=>(c.category||'').includes('بطاريات ليثيوم'));
  if(!cat) return [];
  return cat.rows.map(r=>r[0]);
}

function readySystemCoolingLine(s){
  if(s.acType === 'لا يوجد' || (!s.acCountDay && !s.acCountNight)) return `<span class="chip chip-muted">❄️ بدون تبريد</span>`;
  const parts = [];
  if(s.acCountDay) parts.push(`${s.acCountDay}× ${s.acPowerDayW}W نهارًا ${s.acHoursDay}س`);
  if(s.acCountNight) parts.push(`${s.acCountNight}× ${s.acPowerNightW}W ليلاً ${s.acHoursNight}س`);
  return `<span class="chip">❄️ ${s.acType} — ${parts.join(' + ')}</span>`;
}

function renderReadySystems(){
  if(!cachedReadySystems && !readySystemsLoading && !readySystemsError){
    loadReadySystems();
  }
  if(readySystemsLoading && !cachedReadySystems){
    return `<div class="card" style="max-width:420px;margin:60px auto;text-align:center"><h3>جارِ التحميل...</h3></div>`;
  }
  if(readySystemsError){
    return `<div class="card" style="max-width:420px;margin:60px auto;text-align:center">
      <h3 style="color:#B0432C">تعذر تحميل المنظومات الجاهزة</h3>
      <div class="note">${readySystemsError}</div>
      <button class="btn small" id="retryReadyBtn" style="margin-top:12px">إعادة المحاولة</button>
    </div>`;
  }
  const systems = (cachedReadySystems || []).filter(s=>s.status !== 'اخفاء من العروض');
  return `
  <div class="card no-print">
    <div class="crumbs" style="margin-bottom:var(--sp-2)">
      <button id="backToProductsFromReadyBtn">قائمة المنتجات</button>
      <span class="sep">/</span>
      <span class="current">منظومات أوف-جريد جاهزة</span>
    </div>
    <h3>منظومات أوف-جريد جاهزة</h3>
    <div class="notice-row">${infoIcon(`اضغط على أي منظومة لمعرفة تفاصيل ومواصفات المكونات المستخدمة فيها.`)}</div>
    <div class="viewmode-toggle" role="group" aria-label="طريقة العرض">
      <button class="${readyViewMode==='cards'?'active':''}" data-readyviewmode="cards">▦ شبكة</button>
      <button class="${readyViewMode==='list'?'active':''}" data-readyviewmode="list">☰ ليستة</button>
    </div>
  </div>
  <div class="pcard2-grid view-${readyViewMode}">
    ${systems.map(s=>`
      <div class="pcard2">
        <span class="pcard2-badge ${s.status==='متوفر'?'avail':'unavail'}">${s.status}</span>
        <div class="pcard2-photo">${s.image ? `<img src="${s.image}" alt="${s.name}" loading="lazy">` : `<div class="noimg">🗂️</div>`}</div>
        <div class="pcard2-body">
          <div class="pcard2-name">${s.name}</div>
          <div class="pcard2-specs">
            <div class="pcard2-spec">${readySystemCoolingLine(s)}</div>
            <div class="pcard2-spec">${s.fridgeCount ? `🧊 ثلاجة ${s.fridgeHours}س` : '🧊 بدون ثلاجة'}</div>
            ${s.lampCount ? `<div class="pcard2-spec">💡 ${s.lampCount}× ${s.lampPowerW}W — ${s.lampHours}س</div>` : ''}
            ${s.otherDevices ? `<div class="pcard2-spec">${s.otherDevices}</div>` : ''}
          </div>
          <div class="pcard2-price">${fmt(s.priceSar)} ﷼</div>
        </div>
        <div class="pcard2-actions">
          <button class="btn ghost small" data-readydetail="${s.id}">التفاصيل</button>
          <button class="btn small pcard2-quote" data-readyquote="${s.id}">🗨️ طلب عرض سعر</button>
        </div>
      </div>`).join('')}
  </div>
  ${!systems.length ? `<div class="card"><div class="note">لا توجد منظومات جاهزة متاحة حاليًا.</div></div>` : ''}
  `;
}

function openReadySystemDetail(id){
  const url = new URL(window.location.href);
  url.search = '?readysystem=' + id;
  window.open(url.toString(), '_blank');
}

function findCatalogEntryByModel(catalog, categoryNameIncludes, model){
  if(!model) return null;
  const catIdx = (catalog||[]).findIndex(c=>(c.category||'').includes(categoryNameIncludes));
  if(catIdx===-1) return null;
  const cat = catalog[catIdx];
  const rowIdx = cat.rows.findIndex(r=>r[0]===model);
  if(rowIdx===-1) return null;
  const details = (cat.productDetails && cat.productDetails[String(rowIdx)]) || {};
  return { catIdx, rowIdx, row: cat.rows[rowIdx], columns: cat.columns, image: details.image || cat.categoryImage, specs: details.specs || {}, description: details.description || '' };
}

function renderReadySystemDetail(id){
  if((!cachedReadySystems || !cachedProductCatalog) && !readySystemsLoading && !readySystemsError && !productCatalogLoading && !productCatalogError){
    if(!cachedReadySystems) loadReadySystems();
    if(!cachedProductCatalog) loadProductCatalog();
  }
  if((readySystemsLoading || productCatalogLoading) && (!cachedReadySystems || !cachedProductCatalog)){
    return `<div class="card" style="max-width:420px;margin:60px auto;text-align:center"><h3>جارِ التحميل...</h3></div>`;
  }
  if(readySystemsError || productCatalogError){
    return `<div class="card" style="max-width:420px;margin:60px auto;text-align:center">
      <h3 style="color:#B0432C">تعذر التحميل</h3>
      <div class="note">${readySystemsError || productCatalogError}</div>
    </div>`;
  }
  const s = (cachedReadySystems||[]).find(sys=>sys.id===id);
  if(!s){
    return `<div class="card" style="max-width:420px;margin:60px auto;text-align:center"><h3>المنظومة غير موجودة</h3></div>`;
  }
  const invEntry = findCatalogEntryByModel(cachedProductCatalog, 'انفرتر', s.inverterModel);
  const batEntry = findCatalogEntryByModel(cachedProductCatalog, 'بطاريات ليثيوم', s.batteryModel);

  // Compact facts only — count/power/voltage/capacity, no images, specs or
  // descriptions. Inverter kW isn't a stored field; it's parsed from the
  // model name (matches the same convention the pricing engine itself uses).
  const invKw = s.inverterModel ? (String(s.inverterModel).match(/([\d.]+)\s*KW/i)||[])[1] : null;
  const invVoltage = (()=>{
    if(!invEntry) return null;
    const specText = (invEntry.specs && (invEntry.specs['جهد البطارية الاسمي'] || invEntry.specs['الجهد الاسمي'])) || '';
    const nums = Array.from(new Set((specText.match(/\d+(\.\d+)?/g)||[]).map(Number).filter(n=>n===12||n===24||n===48)));
    if(nums.length) return nums.join('/')+'V';
    const fromName = String(s.inverterModel||'').match(/\b(12|24|48)V\b/i);
    return fromName ? fromName[1]+'V' : null;
  })();
  const batVoltage = batEntry ? batEntry.row[2] : null;
  const batAh = batEntry ? batEntry.row[1] : null;

  const facts = [
    { ico:'☀️', label:'الألواح الشمسية', value:`${s.panelCount}× ${s.panelPowerW||'-'}W` },
    { ico:'🔌', label:'الإنفرتر', value: s.inverterModel ? `1×${invKw?` ${invKw}KW`:''}${invVoltage?` — جهد التشغيل ${invVoltage}`:''}` : 'بدون إنفرتر — منظم شحن فقط' },
    { ico:'🔋', label:'البطاريات', value:`${s.batteryCount}×${batVoltage?` ${batVoltage}V`:''}${batAh?` — ${batAh}Ah`:''}` },
  ];

  return `
  <div class="card">
    <div class="detail-split">
      <div class="photo">${s.image ? `<img src="${s.image}" alt="${s.name}" loading="lazy">` : `<div class="noimg">🗂️</div>`}</div>
      <div>
        <span class="detail-cat-badge">منظومة أوف-جريد جاهزة</span>
        <div style="display:flex;align-items:center;gap:var(--sp-1);flex-wrap:wrap;margin-top:var(--sp-1)">
          <h2 style="margin:0">${s.name}</h2>
          <span class="${s.status==='متوفر'?'tag':'unavail-chip'}">${s.status}</span>
        </div>
        <div class="detail-price-block">
          <div class="big-price">${fmt(s.priceSar)} ﷼</div>
          <div class="notice-row" style="display:inline-block;margin-top:4px">${infoIcon(`* توريد المعدات فقط — بدون تركيب أو شاسيه`)}</div>
        </div>
        ${renderReadySystemAppliancesBlock(s)}
      </div>
    </div>
  </div>
  <div class="card">
    <h3>المكوّنات</h3>
    <div style="display:flex;flex-direction:column;gap:var(--sp-1)">
      ${facts.map((f,i)=>`
        <div style="display:flex;align-items:center;gap:var(--sp-2);padding:var(--sp-1) 0;${i<facts.length-1?'border-bottom:1px solid var(--line)':''}">
          <span style="font-size:20px">${f.ico}</span>
          <div>
            <div style="font-weight:700;font-size:13.5px">${f.label}</div>
            <div class="note" style="margin-top:2px">${f.value}</div>
          </div>
        </div>`).join('')}
    </div>
  </div>
  `;
}

// The admin already records, per ready off-grid package, roughly what
// devices it's sized to run (AC type/count, fridge, lighting, other
// devices) — this is the single thing customers care about most when
// comparing packages, so it sits right inside the hero, immediately under
// the price, before any component detail.
function renderReadySystemAppliancesBlock(s){
  const rows = [];
  if(s.acType && s.acType!=='لا يوجد'){
    const dayPart = s.acCountDay ? `نهارًا: ${s.acCountDay}× ${s.acPowerDayW||0}W لمدة ${s.acHoursDay||0} ساعة` : '';
    const nightPart = s.acCountNight ? `ليلاً: ${s.acCountNight}× ${s.acPowerNightW||0}W لمدة ${s.acHoursNight||0} ساعة` : '';
    rows.push({icon:'❄️', label:'التبريد/التكييف', value:`${s.acType}${dayPart?' — '+dayPart:''}${nightPart?' — '+nightPart:''}`});
  }
  if(s.fridgeCount) rows.push({icon:'🧊', label:'الثلاجة', value:`تشغيل حتى ${s.fridgeHours||0} ساعة يوميًا`});
  if(s.lampCount) rows.push({icon:'💡', label:'الإضاءة', value:`${s.lampCount}× ${s.lampPowerW||0}W لمدة ${s.lampHours||0} ساعة يوميًا`});
  if(s.otherDevices) rows.push({icon:'🔌', label:'أجهزة أخرى', value:s.otherDevices});
  if(!rows.length) return '';
  return `
  <div style="background:var(--teal-tint);border-radius:10px;padding:var(--sp-2);margin:var(--sp-2) 0">
    <div style="font-weight:800;font-size:13px;color:var(--teal-dark);margin-bottom:var(--sp-1)">الأجهزة التي تقدر المنظومة تشغّلها</div>
    <div style="display:flex;flex-direction:column;gap:6px">
      ${rows.map(r=>`
        <div style="display:flex;align-items:baseline;gap:8px;font-size:12.5px">
          <span>${r.icon}</span>
          <span style="font-weight:700">${r.label}:</span>
          <span style="color:var(--muted)">${r.value}</span>
        </div>`).join('')}
    </div>
  </div>`;
}

// Generic recurring BOM line items that aren't tied to one specific catalog
// model (unlike panels/inverters/batteries, which already carry real photos
// automatically) — the admin can attach a representative photo to each.
const BOM_GENERIC_ITEM_KEYS = [
  ['inverter', 'الانفرتر (الحاسبة المخصصة)'],
  ['ip65', 'لوحة الحماية IP65'],
  ['combiner', 'صندوق التجميع (Combiner Box)'],
  ['cables', 'الكابلات - DC'],
  ['mc4', 'وصلات MC4'],
  ['structure', 'الشاسيه/الحوامل'],
  ['concrete', 'الخرسانة'],
  ['earth', 'التأريض'],
  ['reactor', 'الريأكتور'],
  ['install_mech', 'الأعمال الميدانية وتثبيت الألواح'],
  ['install_elec', 'التركيبات والتوصيلات الكهربائية'],
  ['transport', 'النقل'],
  ['cabling', 'الكابلات ولوحة الحماية (أوف-جريد/أون-جريد)'],
  ['install', 'التركيب والتشغيل (أوف-جريد/أون-جريد)'],
  ['netmetering', 'رسوم صافي القياس'],
];


/* =======================================================================
   بيانات المؤسسة (white-label) — قسم في لوحة التحكم
   الحفظ عبر invoice-api (admin-save-company-profile / admin-upload-logo)؛ المصدر الوحيد جدول company_profile.
   ======================================================================= */
let companyAdmin = { loaded:false, loading:false, trialMode:true, form:null, status:'', statusKind:'', busy:false };
function companyToForm(c){
  const a = c.address || {};
  return {
    name:c.name||'', shortName:c.shortName||'', nameEn:c.nameEn||'', vatNumber:c.vatNumber||'', crNumber:c.crNumber||'',
    commercialReg:c.commercialReg||'', nationalAddress:c.nationalAddress||'',
    buildingNo:a.buildingNo||'', street:a.street||'', district:a.district||'', city:a.city||'', postalCode:a.postalCode||'',
    additionalNo:a.additionalNo||'', country:a.country||'',
    phone:c.phone||'', whatsapp:c.whatsapp||'', email:c.email||'', website:c.website||'', invoicePrefix:c.invoicePrefix||'', logoUrl:c.logoUrl||''
  };
}
async function invoiceApiAdmin(action, payload){
  const res = await fetch(INVOICE_API_URL, {
    method:'POST',
    headers:{ 'Content-Type':'application/json', 'Authorization':'Bearer '+SUPABASE_ANON_KEY, 'apikey':SUPABASE_ANON_KEY },
    body: JSON.stringify(Object.assign({ action, adminToken: adminTokenMem }, payload||{}))
  });
  let d; try{ d = await res.json(); }catch(e){ throw new Error('استجابة غير صالحة من الخادم'); }
  if(d.error) throw new Error(d.error);
  return d;
}
async function loadCompanyAdmin(force){
  if(companyAdmin.loading || (companyAdmin.loaded && !force)) return;
  companyAdmin.loading = true; companyAdmin.status = '';
  try{
    const d = await invoiceApiAdmin('admin-get-company-profile');
    companyAdmin.form = companyToForm(d.company || COMPANY);
    companyAdmin.trialMode = !!d.trialMode;
    companyAdmin.loaded = true;
    if(d.company) setCompany(d.company);
  }catch(e){
    companyAdmin.status = 'تعذّر تحميل بيانات المؤسسة: ' + e.message; companyAdmin.statusKind = 'bad';
    companyAdmin.form = companyAdmin.form || companyToForm(COMPANY);
  }
  companyAdmin.loading = false;
  if(currentView === 'admin') render();
}
function readCompanyFormFromDom(){
  const g = id => { const el = document.getElementById(id); return el ? el.value.trim() : ''; };
  const f = companyAdmin.form || companyToForm(COMPANY);
  Object.assign(f, {
    name:g('co_name'), shortName:g('co_short'), nameEn:g('co_en'), vatNumber:g('co_vat'), crNumber:g('co_cr'),
    commercialReg:g('co_reg'), nationalAddress:g('co_nat'),
    buildingNo:g('co_bno'), street:g('co_street'), district:g('co_district'), city:g('co_city'), postalCode:g('co_postal'),
    additionalNo:g('co_addno'), country:g('co_country'),
    phone:g('co_phone'), whatsapp:g('co_wa'), email:g('co_email'), website:g('co_web')
  });
  const pre = document.getElementById('co_prefix'); if(pre && !pre.disabled) f.invoicePrefix = pre.value.trim();
  companyAdmin.form = f;
  return f;
}
function companyPayloadFromForm(f){
  return {
    name:f.name, shortName:f.shortName, nameEn:f.nameEn, vatNumber:f.vatNumber, crNumber:f.crNumber, commercialReg:f.commercialReg,
    nationalAddress:f.nationalAddress, phone:f.phone, whatsapp:f.whatsapp, email:f.email, website:f.website, invoicePrefix:f.invoicePrefix,
    address:{ buildingNo:f.buildingNo, street:f.street, district:f.district, city:f.city, postalCode:f.postalCode, additionalNo:f.additionalNo, country:f.country }
  };
}
function fileToLogoDataUrl(file){
  return new Promise((resolve, reject)=>{
    if(!/^image\/(png|jpeg|webp)$/.test(file.type)) return reject(new Error('الصورة لازم تكون PNG أو JPG أو WEBP'));
    const fr = new FileReader();
    fr.onerror = ()=>reject(new Error('تعذّر قراءة الملف'));
    fr.onload = ()=>{
      const img = new Image();
      img.onerror = ()=>reject(new Error('تعذّر قراءة الصورة'));
      img.onload = ()=>{
        const max = 600, sc = Math.min(1, max / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * sc)), h = Math.max(1, Math.round(img.height * sc));
        const c = document.createElement('canvas'); c.width = w; c.height = h;
        c.getContext('2d').drawImage(img, 0, 0, w, h);
        resolve(c.toDataURL(file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png', 0.92)); // PNG بيحافظ على الشفافية
      };
      img.src = fr.result;
    };
    fr.readAsDataURL(file);
  });
}
function renderCompanySection(){
  const f = companyAdmin.form || companyToForm(COMPANY);
  const inp = (id, label, val, extra) => `<div><label for="${id}">${label}</label><input type="text" id="${id}" value="${escAttr(val)}" ${extra||''}></div>`;
  const grid = 'display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:10px';
  const st = companyAdmin.status ? `<div class="note" style="margin-top:10px;color:${companyAdmin.statusKind==='bad'?'#B0432C':'#0B7A66'}">${esc(companyAdmin.status)}</div>` : '';
  const logo = f.logoUrl || 'assets/logo.png';
  return `
  <div class="card no-print">
    <h3 style="margin-top:0">🏢 هوية المؤسسة</h3>
    <div class="notice-row" style="margin-bottom:12px">${infoIcon(`البيانات دي بتظهر في عروض الأسعار والفواتير وشهادات الضمان ورسائل الواتساب، وبتتحمّل تلقائيًا في الحاسبة والـCRM. <b>الاسم والرقم الضريبي والعنوان لازم يطابقوا تسجيل المنشأة في هيئة الزكاة (ZATCA)</b>، لأنهم بيدخلوا في الـQR. الفواتير اللي اتصدرت قبل كده بتحتفظ ببيانات وقت إصدارها.`)}</div>
    ${companyAdmin.loading ? '<div class="note">جاري تحميل البيانات…</div>' : ''}
    <div style="display:flex;gap:16px;flex-wrap:wrap;align-items:center;margin-bottom:14px">
      <img id="co_logo_img" src="${escAttr(logo)}" alt="logo" style="width:96px;height:96px;object-fit:contain;border:1px solid var(--line);border-radius:12px;padding:6px;background:#fff">
      <div>
        <input type="file" id="co_logo_file" accept="image/png,image/jpeg,image/webp" style="display:none">
        <button class="btn small" id="co_logo_btn" type="button" ${companyAdmin.busy?'disabled':''}>⬆️ رفع لوجو جديد</button>
        <button class="btn ghost small" id="co_logo_reset" type="button" ${companyAdmin.busy||!f.logoUrl?'disabled':''}>↩ الرجوع للوجو الافتراضي</button>
        <div class="notice-row" style="margin-top:6px">${infoIcon(`PNG أو JPG أو WEBP (حتى 2 ميجا). يفضّل خلفية شفافة ومربع تقريبًا. بيتصغّر تلقائيًا قبل الرفع.`)}</div>
      </div>
    </div>
    <h4 style="margin:6px 0">الاسم</h4>
    <div style="${grid}">
      ${inp('co_name','الاسم الرسمي (يطابق السجل وهيئة الزكاة) *',f.name)}
      ${inp('co_short','الاسم المختصر (للعناوين والترويسة)',f.shortName)}
      ${inp('co_en','الاسم الإنجليزي / العلامة التجارية',f.nameEn)}
    </div>
    <h4 style="margin:14px 0 6px">البيانات الضريبية والتجارية</h4>
    <div style="${grid}">
      ${inp('co_vat','الرقم الضريبي (15 رقم، يبدأ وينتهي بـ 3)',f.vatNumber,'inputmode="numeric" dir="ltr"')}
      ${inp('co_cr','الرقم الوطني الموحد',f.crNumber,'inputmode="numeric" dir="ltr"')}
      ${inp('co_reg','رقم السجل التجاري',f.commercialReg,'inputmode="numeric" dir="ltr"')}
    </div>
    <h4 style="margin:14px 0 6px">العنوان الوطني</h4>
    <div style="${grid}">
      ${inp('co_nat','كود العنوان المختصر (مثال RDMC8001)',f.nationalAddress,'dir="ltr"')}
      ${inp('co_bno','رقم المبنى',f.buildingNo,'inputmode="numeric" dir="ltr"')}
      ${inp('co_street','الشارع',f.street)}
      ${inp('co_district','الحي',f.district)}
      ${inp('co_city','المدينة',f.city)}
      ${inp('co_postal','الرمز البريدي',f.postalCode,'inputmode="numeric" dir="ltr"')}
      ${inp('co_addno','الرقم الإضافي',f.additionalNo,'inputmode="numeric" dir="ltr"')}
      ${inp('co_country','الدولة',f.country)}
    </div>
    <h4 style="margin:14px 0 6px">التواصل</h4>
    <div style="${grid}">
      ${inp('co_phone','رقم الهاتف (يظهر على العروض)',f.phone,'dir="ltr"')}
      ${inp('co_wa','رقم واتساب (بصيغة 9665XXXXXXXX)',f.whatsapp,'inputmode="numeric" dir="ltr"')}
      ${inp('co_email','البريد الإلكتروني',f.email,'dir="ltr"')}
      ${inp('co_web','الموقع الإلكتروني (يبدأ بـ https://)',f.website,'dir="ltr"')}
    </div>
    <h4 style="margin:14px 0 6px">ترقيم الفواتير</h4>
    <div style="${grid}">
      ${inp('co_prefix','بادئة الترقيم (حروف إنجليزية/أرقام، 2–10)',f.invoicePrefix,(companyAdmin.trialMode?'':'disabled ')+'dir="ltr" maxlength="10"')}
    </div>
    <div class="note" style="margin-top:6px">${companyAdmin.trialMode
      ? 'شكل الرقم: <b dir="ltr">'+esc((f.invoicePrefix||'XXXX').toUpperCase())+'-INV-YYYYMM-0001</b>. تقدر تغيّر البادئة طول فترة التجربة بس — بعد GO LIVE بتتقفل علشان تسلسل الفواتير يفضل سليم.'
      : 'البادئة مقفولة بعد GO LIVE علشان تسلسل الفواتير يفضل سليم.'}</div>
    <div style="margin-top:16px;display:flex;gap:10px;flex-wrap:wrap">
      <button class="btn" id="co_save" type="button" ${companyAdmin.busy?'disabled':''}>💾 حفظ بيانات المؤسسة</button>
      <button class="btn ghost" id="co_reload" type="button" ${companyAdmin.busy?'disabled':''}>↻ إعادة تحميل</button>
    </div>
    ${st}
  </div>`;
}
function wireCompanySection(){
  if(!document.getElementById('co_save')) return;
  if(!companyAdmin.loaded && !companyAdmin.loading) loadCompanyAdmin();
  document.querySelectorAll('.admsec[data-admsec="company"] input[type="text"]').forEach(el=>{
    el.addEventListener('input', ()=>readCompanyFormFromDom());
  });
  const setStatus = (msg, kind)=>{ companyAdmin.status = msg; companyAdmin.statusKind = kind; };
  document.getElementById('co_reload').onclick = ()=>{ companyAdmin.loaded = false; loadCompanyAdmin(true); };
  document.getElementById('co_save').onclick = async ()=>{
    const f = readCompanyFormFromDom();
    if(!f.name){ setStatus('الاسم الرسمي مطلوب','bad'); return render(); }
    companyAdmin.busy = true; setStatus('جاري الحفظ…','ok'); render();
    try{
      const d = await invoiceApiAdmin('admin-save-company-profile', companyPayloadFromForm(f));
      setCompany(d.company); companyAdmin.form = companyToForm(d.company); companyAdmin.trialMode = !!d.trialMode;
      setStatus('✅ اتحفظت بيانات المؤسسة. هتظهر في العروض والفواتير الجديدة، وفي الـCRM بعد تحديث الصفحة.','ok');
    }catch(e){ setStatus('❌ ' + e.message,'bad'); }
    companyAdmin.busy = false; render();
  };
  const fileEl = document.getElementById('co_logo_file');
  document.getElementById('co_logo_btn').onclick = ()=>fileEl.click();
  fileEl.onchange = async ()=>{
    const file = fileEl.files && fileEl.files[0]; if(!file) return;
    readCompanyFormFromDom();
    companyAdmin.busy = true; setStatus('جاري رفع اللوجو…','ok'); render();
    try{
      const dataUrl = await fileToLogoDataUrl(file);
      const d = await invoiceApiAdmin('admin-upload-logo', { imageBase64: dataUrl });
      companyAdmin.form.logoUrl = d.url; setCompany(Object.assign({}, COMPANY, { logoUrl: d.url }));
      setStatus('✅ اتحدّث اللوجو.','ok');
    }catch(e){ setStatus('❌ ' + e.message,'bad'); }
    companyAdmin.busy = false; render();
  };
  document.getElementById('co_logo_reset').onclick = async ()=>{
    if(!confirm('الرجوع للوجو الافتراضي؟')) return;
    const f = readCompanyFormFromDom();
    companyAdmin.busy = true; render();
    try{
      const d = await invoiceApiAdmin('admin-save-company-profile', Object.assign(companyPayloadFromForm(f), { logoUrl: '' }));
      setCompany(d.company); companyAdmin.form = companyToForm(d.company);
      setStatus('اتحذف اللوجو المخصّص.','ok');
    }catch(e){ setStatus('❌ ' + e.message,'bad'); }
    companyAdmin.busy = false; render();
  };
}

function renderAdmin(){
  const admSectionTitles = {'overview':'نظرة عامة','discounts':'الخصومات','pricing':'الأسعار والهوامش','calcs':'حاسبات الأنظمة','products':'المنتجات والكتالوج','portfolio':'البورتفوليو','leads':'قاعدة العملاء','company':'بيانات المؤسسة','security':'الحماية والنظام'};
  return `
  <div class="admin-shell">
  <aside class="admin-sidebar no-print">
    <div class="admin-sidebar-head">
      <div class="admin-sidebar-title">لوحة التحكم</div>
      <div class="admin-sidebar-sub">${esc(companyBrand())}</div>
    </div>
    <nav class="admin-nav">
      <button class="admin-nav-btn ${currentAdminSection==='overview'?'active':''}" data-admsec="overview" type="button"><span class="ic">📊</span><span class="lbl">نظرة عامة</span></button>
      <button class="admin-nav-btn ${currentAdminSection==='calcs'?'active':''}" data-admsec="calcs" type="button"><span class="ic">🧮</span><span class="lbl">حاسبات الأنظمة</span></button>
      <button class="admin-nav-btn ${currentAdminSection==='products'?'active':''}" data-admsec="products" type="button"><span class="ic">📦</span><span class="lbl">المنتجات والكتالوج</span></button>
      <button class="admin-nav-btn ${currentAdminSection==='portfolio'?'active':''}" data-admsec="portfolio" type="button"><span class="ic">🖼️</span><span class="lbl">البورتفوليو</span></button>
      <button class="admin-nav-btn ${currentAdminSection==='leads'?'active':''}" data-admsec="leads" type="button"><span class="ic">📋</span><span class="lbl">قاعدة العملاء</span></button>
      <button class="admin-nav-btn ${currentAdminSection==='company'?'active':''}" data-admsec="company" type="button"><span class="ic">🏢</span><span class="lbl">بيانات المؤسسة</span></button>
      <button class="admin-nav-btn ${currentAdminSection==='security'?'active':''}" data-admsec="security" type="button"><span class="ic">🔒</span><span class="lbl">الحماية والنظام</span></button>
    </nav>
    <button class="btn ghost small full" id="adm_logout_side" style="margin-top:14px">🚪 تسجيل الخروج</button>
  </aside>
  <div class="admin-main">
    <div class="admin-topbar">
      <div class="admin-topbar-title" id="admTopbarTitle">نظرة عامة</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn small" id="admSaveTop">💾 حفظ التعديلات</button>
      </div>
    </div>
    <section class="admsec ${currentAdminSection==='overview'?'active':''}" data-admsec="overview">
  <div class="stats" style="margin-bottom:16px">
    <div class="stat stat-click" data-admsec-jump="products"><div class="v">${adminConfig.productCatalog.length}</div><div class="l">فئات المنتجات</div></div>
    <div class="stat stat-click" data-admsec-jump="products"><div class="v">${adminConfig.productCatalog.reduce((s,c)=>s+(c.rows?.length||0),0)}</div><div class="l">إجمالي المنتجات</div></div>
    <div class="stat stat-click" data-admsec-jump="products"><div class="v">${adminConfig.panels.length}</div><div class="l">أنواع الألواح</div></div>
    <div class="stat stat-click" data-admsec-jump="products"><div class="v">${adminConfig.readyOffgridSystems.length}</div><div class="l">منظومات جاهزة</div></div>
    <div class="stat stat-click" data-admsec-jump="leads"><div class="v" id="ovLeadsCount">${overviewStats ? overviewStats.totalCustomers : '…'}</div><div class="l">عملاء مسجّلون</div></div>
    <div class="stat stat-click" data-admsec-jump="products" data-admsub-jump="discounts"><div class="v">${adminConfig.discountTiers.length}</div><div class="l">فئات الخصم</div></div>
  </div>
  <div class="stats" style="margin-bottom:16px">
    <div class="stat stat-click" data-admsec-jump="leads"><div class="v">${overviewStats ? overviewStats.quotesThisMonth : '…'}</div><div class="l">عروض أسعار هذا الشهر</div></div>
    <div class="stat stat-click" data-admsec-jump="leads"><div class="v">${overviewStats ? fmt(overviewStats.avgQuoteValue)+' ﷼' : '…'}</div><div class="l">متوسط قيمة العرض (الشهر)</div></div>
    <div class="stat stat-click" data-admsec-jump="leads"><div class="v" style="font-size:14px">${overviewStats ? overviewStats.mostActiveRep : '…'}</div><div class="l">الأكثر نشاطًا هذا الشهر (${overviewStats?overviewStats.mostActiveRepCount:0} عرض)</div></div>
  </div>
</section>


<section class="admsec ${currentAdminSection==='calcs'?'active':''}" data-admsec="calcs">
<div class="admsub-shell">
  <aside class="admsub-sidebar no-print">
    <button class="admsub-nav-btn ${currentAdminSubSection.calcs==='pump'?'active':''}" data-admsubparent="calcs" data-admsub="pump" type="button"><span class="ic">🚜</span><span class="lbl">أنظمة البامب</span></button>
    <button class="admsub-nav-btn ${currentAdminSubSection.calcs==='offgrid'?'active':''}" data-admsubparent="calcs" data-admsub="offgrid" type="button"><span class="ic">🔋</span><span class="lbl">حاسبة الأوف-جريد</span></button>
    <button class="admsub-nav-btn ${currentAdminSubSection.calcs==='ongrid'?'active':''}" data-admsubparent="calcs" data-admsub="ongrid" type="button"><span class="ic">🔌</span><span class="lbl">حاسبة الأون-جريد</span></button>
    <button class="admsub-nav-btn ${currentAdminSubSection.calcs==='cart'?'active':''}" data-admsubparent="calcs" data-admsub="cart" type="button"><span class="ic">🛒</span><span class="lbl">عروض سلة المنتجات</span></button>
    ${adminConfig.feas ? `<button class="admsub-nav-btn ${currentAdminSubSection.calcs==='feas'?'active':''}" data-admsubparent="calcs" data-admsub="feas" type="button"><span class="ic">📊</span><span class="lbl">دراسة الجدوى</span></button>` : ''}
  </aside>
  <div class="admsub-main">

  <div class="admsubsec ${currentAdminSubSection.calcs==='pump'?'active':''}" data-admsub="pump">
  <div class="card">
    <h3>معاملات عامة</h3>
    <div class="assump">
      <div><label>نسبة السعة للحصان <span style="color:var(--muted)">(معامل تحجيم عدد السلاسل بالنسبة للحصان)</span></label><input type="number" id="a_hpratio" step="0.01" value="${adminConfig.hpCapacityRatio}"></div>
      <div><label>ضريبة القيمة المضافة</label><input type="number" id="a_vat" step="0.01" value="${adminConfig.vat}"></div>
    </div>
  </div>

  <div class="card">
    <h3>الشاسيه والخرسانة والتركيب الميداني</h3>
    <div class="assump">
      <div><label>الشاسيه الثابت (﷼/سلسلة)</label><input type="number" id="a_stfix" value="${adminConfig.structurePriceFixed}"></div>
      <div><label>الشاسيه المتحرك (﷼/سلسلة)</label><input type="number" id="a_strot" value="${adminConfig.structurePriceRotational}"></div>
      <div><label>الخرسانة (﷼/وحدة)</label><input type="number" id="a_conc" value="${adminConfig.concretePerUnit}"></div>
      <div><label>التأريض / بئر أرضي (﷼/وحدة)</label><input type="number" id="a_earth" value="${adminConfig.earthingPerUnit}"></div>
      <div><label>لوحة الحماية IP65 (﷼/حصان)</label><input type="number" id="a_steel" step="0.001" value="${adminConfig.steelPanelPerHP}"></div>
      <div><label>الأعمال الميدانية وتثبيت الألواح (﷼/لوح)</label><input type="number" id="a_mechinst" value="${adminConfig.mechInstallPerPanel}"></div>
    </div>
  </div>

  <div class="card">
    <h3>التركيب الكهربائي والنقل</h3>
    <div class="assump">
      <div><label>التركيبات والتوصيلات الكهربائية (﷼/لوح)</label><input type="number" id="a_elecinst" value="${adminConfig.elecInstallPerPanel}"></div>
      <div><label>النقل (﷼/رحلة)</label><input type="number" id="a_trans" value="${adminConfig.transportPerTrip}"></div>
      <div><label>الحد الأدنى لتكلفة النقل (﷼)</label><input type="number" id="a_transmin" value="${adminConfig.transportMinimum}"></div>
    </div>
  </div>

  <div class="card">
    <h3>صناديق التجميع</h3>
    <div class="assump">
      <div><label>هامش أمان صندوق التجميع <span style="color:var(--muted)">(نسبة زيادة % فوق عدد المجموعات)</span></label><input type="number" id="a_combheadroom" step="0.01" value="${adminConfig.combinerHeadroom}"></div>
      <div><label>حد أدنى خطوط إضافية بصندوق التجميع</label><input type="number" id="a_combspare" step="1" value="${adminConfig.combinerMinSpareStrings}"></div>
    </div>
  </div>

  <div class="card">
    <h3>الكابلات والوصلات</h3>
    <div class="assump">
      <div><label>معامل طول الكابل (قدرة ≥100 كيلوواط، متر/مجموعة)</label><input type="number" id="a_cablehigh" value="${adminConfig.cableHighMultiplier}"></div>
      <div><label>معامل طول الكابل (قدرة أقل من 100 كيلوواط، متر/مجموعة)</label><input type="number" id="a_cablelow" value="${adminConfig.cableLowMultiplier}"></div>
      <div><label>هامش بيع الكابلات الأساسي (معامل ضرب، قبل خصم البيع)</label><input type="number" id="a_cablemarkup" step="0.01" value="${adminConfig.cableMarkup}"></div>
      <div><label>الأنابيب المرنة (﷼/وحدة)</label><input type="number" id="a_flex" value="${adminConfig.flexTubePerUnit}"></div>
    </div>
    <div class="notice-row" style="margin-top:8px">${infoIcon(`سعر الكابل الأساسي (﷼/متر)، MC4 والريأكتور نفسهم بقوا يُسحبوا من صفحة "قائمة المنتجات" (فئة الكابلات والوصلات، وفئة الريأكتور). سعر البيع في عروض حاسبة الأنظمة = (السعر المرجعي × الهامش الأساسي هنا) ثم يتطبّق عليه خصم البيع المسجّل لنفس الفئة/الماركة من صفحة "الخصومات". أما التكلفة الداخلية (الربح) فبتتحدد بخصم المورد بس.`)}</div>
  </div>
  </div>

  <div class="admsubsec ${currentAdminSubSection.calcs==='offgrid'?'active':''}" data-admsub="offgrid">
  <div class="card">
    <h3>حاسبة الأوف-جريد <span class="tag">الأسعار من الكتالوج + قسم الخصومات</span></h3>
    <div class="assump">
      <div><label>ساعات الشمس القصوى اليومية</label><input type="number" id="a_og_sun" step="0.1" value="${adminConfig.offgrid.sunHours}"></div>
      <div><label>كفاءة المنظومة الإجمالية</label><input type="number" id="a_og_eff" step="0.01" value="${adminConfig.offgrid.systemEfficiency}"></div>
      <div><label>عمق تفريغ البطارية القابل للاستخدام (DoD)</label><input type="number" id="a_og_dod" step="0.01" value="${adminConfig.offgrid.batteryDoD}"></div>
      <div><label>أيام الاستقلالية الافتراضية</label><input type="number" id="a_og_autonomy" step="1" value="${adminConfig.offgrid.defaultAutonomyDays}"></div>
      <div><label>الشاسيه (﷼/لوح) - تكلفة</label><input type="number" id="a_og_strcost" value="${adminConfig.offgrid.structurePerPanelCost}"></div>
      <div><label>الشاسيه (﷼/لوح) - بيع</label><input type="number" id="a_og_strsell" value="${adminConfig.offgrid.structurePerPanelSell}"></div>
      <div><label>الكابلات ولوحة الحماية (﷼) - تكلفة</label><input type="number" id="a_og_cabcost" value="${adminConfig.offgrid.cablingFixedCost}"></div>
      <div><label>الكابلات ولوحة الحماية (﷼) - بيع</label><input type="number" id="a_og_cabsell" value="${adminConfig.offgrid.cablingFixedSell}"></div>
      <div><label>التركيب (﷼/KW) - تكلفة</label><input type="number" id="a_og_instcost" value="${adminConfig.offgrid.installPerKwCost}"></div>
      <div><label>التركيب (﷼/KW) - بيع</label><input type="number" id="a_og_instsell" value="${adminConfig.offgrid.installPerKwSell}"></div>
    </div>
  </div>

  <div class="card">
    <h3>جدول الأحمال — قائمة الأجهزة الافتراضية <span class="tag">قائمة "+ إضافة من القائمة" في حاسبة الأوف-جريد</span></h3>
    <div class="notice-row" style="margin-bottom:10px">${infoIcon(`التعديل هنا بيغيّر الأجهزة الجاهزة اللي تظهر للمناديب والعملاء وهما بيبنوا ملف الأحمال. الـ Surge (تيار البدء) بيستخدمه السيرفر لحساب هل الانفرتر المختار كافي وقت تشغيل الجهاز أول مرة (موتورات/كمبروسورات عادةً محتاجة ×3 لـ×7 وقت البدء، أجهزة كهربائية عادية ×1).`)}</div>
    <table class="admtable" id="applPresetTable">
      <thead><tr><th>الجهاز</th><th>واط</th><th>نهار (س)</th><th>ليل (س)</th><th>Surge ×</th><th></th></tr></thead>
      <tbody>
        ${(adminConfig.offgrid.appliancePresets && adminConfig.offgrid.appliancePresets.length ? adminConfig.offgrid.appliancePresets : OFFGRID_APPLIANCE_PRESETS).map((p,i)=>`
          <tr>
            <td><input data-oga="${i}" data-af="name" value="${p.name}" style="width:100%"></td>
            <td><input data-oga="${i}" data-af="watts" type="number" value="${p.watts}" style="width:70px"></td>
            <td><input data-oga="${i}" data-af="dayHours" type="number" value="${p.dayHours ?? 0}" min="0" max="24" step="0.25" style="width:65px"></td>
            <td><input data-oga="${i}" data-af="nightHours" type="number" value="${p.nightHours ?? 0}" min="0" max="24" step="0.25" style="width:65px"></td>
            <td><input data-oga="${i}" data-af="surgeMultiplier" type="number" value="${p.surgeMultiplier ?? 1}" min="1" step="1" style="width:55px"></td>
            <td><button type="button" class="btn ghost small" data-deloga="${i}">✕</button></td>
          </tr>`).join('')}
      </tbody>
    </table>
    <button type="button" class="btn ghost small" id="addApplPresetBtn" style="margin-top:8px">+ إضافة جهاز للقائمة</button>
  </div>
  </div>

  <div class="admsubsec ${currentAdminSubSection.calcs==='cart'?'active':''}" data-admsub="cart">
  ${renderCartExtrasAdminCard()}
  </div>

  ${renderFeasAdminSection()}

  <div class="admsubsec ${currentAdminSubSection.calcs==='ongrid'?'active':''}" data-admsub="ongrid">
  <div class="card">
    <h3>حاسبة الأون-جريد <span class="tag">أسعار حقيقية من الكتالوج + هامش قابل للتعديل</span></h3>
    <div class="assump">
      <div><label>ساعات الشمس القصوى اليومية</label><input type="number" id="a_ng_sun" step="0.1" value="${adminConfig.ongrid.sunHours}"></div>
      <div><label>معامل الأداء (Performance Ratio)</label><input type="number" id="a_ng_pr" step="0.01" value="${adminConfig.ongrid.performanceRatio}"></div>
      <div><label>سعر تعرفة الكهرباء (﷼/كيلوواط ساعة) <span style="color:var(--muted)">(لتحويل الفاتورة لاستهلاك)</span></label><input type="number" id="a_ng_tariff" step="0.01" value="${adminConfig.ongrid.tariffRate}"></div>
      <div><label>هامش/خصم الانفرتر % <span style="color:var(--muted)">(فوق سعر الكتالوج)</span></label><input type="number" id="a_ng_invmarkup" step="1" value="${adminConfig.ongrid.inverterMarkupPct}"></div>
      <div><label>الشاسيه (﷼/لوح) - تكلفة</label><input type="number" id="a_ng_strcost" value="${adminConfig.ongrid.structurePerPanelCost}"></div>
      <div><label>الشاسيه (﷼/لوح) - بيع</label><input type="number" id="a_ng_strsell" value="${adminConfig.ongrid.structurePerPanelSell}"></div>
      <div><label>الكابلات ولوحة الحماية (﷼) - تكلفة</label><input type="number" id="a_ng_cabcost" value="${adminConfig.ongrid.cablingFixedCost}"></div>
      <div><label>الكابلات ولوحة الحماية (﷼) - بيع</label><input type="number" id="a_ng_cabsell" value="${adminConfig.ongrid.cablingFixedSell}"></div>
      <div><label>صافي القياس (﷼) - تكلفة</label><input type="number" id="a_ng_netcost" value="${adminConfig.ongrid.netMeteringFeeCost}"></div>
      <div><label>صافي القياس (﷼) - بيع</label><input type="number" id="a_ng_netsell" value="${adminConfig.ongrid.netMeteringFeeSell}"></div>
      <div><label>التركيب (﷼/KW) - تكلفة</label><input type="number" id="a_ng_instcost" value="${adminConfig.ongrid.installPerKwCost}"></div>
      <div><label>التركيب (﷼/KW) - بيع</label><input type="number" id="a_ng_instsell" value="${adminConfig.ongrid.installPerKwSell}"></div>
    </div>
  </div>
  </div>

  </div>
</div>
</section>

<section class="admsec ${currentAdminSection==='products'?'active':''}" data-admsec="products">
<div class="admsub-shell">
  <aside class="admsub-sidebar no-print">
    <button class="admsub-nav-btn ${currentAdminSubSection.products==='catalog'?'active':''}" data-admsubparent="products" data-admsub="catalog" type="button"><span class="ic">📋</span><span class="lbl">قائمة المنتجات</span></button>
    <button class="admsub-nav-btn ${currentAdminSubSection.products==='panels'?'active':''}" data-admsubparent="products" data-admsub="panels" type="button"><span class="ic">☀️</span><span class="lbl">الألواح الشمسية</span></button>
    <button class="admsub-nav-btn ${currentAdminSubSection.products==='bomimages'?'active':''}" data-admsubparent="products" data-admsub="bomimages" type="button"><span class="ic">🖼️</span><span class="lbl">صور عناصر العرض</span></button>
    <button class="admsub-nav-btn ${currentAdminSubSection.products==='items'?'active':''}" data-admsubparent="products" data-admsub="items" type="button"><span class="ic">🏷️</span><span class="lbl">الأصناف والضمان</span></button>
    <button class="admsub-nav-btn ${currentAdminSubSection.products==='discounts'?'active':''}" data-admsubparent="products" data-admsub="discounts" type="button"><span class="ic">💸</span><span class="lbl">الخصومات</span></button>
    <button class="admsub-nav-btn ${currentAdminSubSection.products==='brands'?'active':''}" data-admsubparent="products" data-admsub="brands" type="button"><span class="ic">🏷️</span><span class="lbl">الماركات والشعارات</span></button>
    <button class="admsub-nav-btn ${currentAdminSubSection.products==='ready'?'active':''}" data-admsubparent="products" data-admsub="ready" type="button"><span class="ic">🧰</span><span class="lbl">منظومات جاهزة</span></button>
  </aside>
  <div class="admsub-main">
  ${brdStyleHtml()}
  <div class="admsubsec ${currentAdminSubSection.products==='discounts'?'active':''}" data-admsub="discounts">
${(function(){
  const brandOptions = getCatalogBrandOptions(adminConfig);
  const categories = Object.keys(brandOptions);
  const selCategory = discountFormState.category || categories[0] || '';
  const brandsForSel = brandOptions[selCategory] || [];
  const selBrand = brandsForSel.includes(discountFormState.brand) ? discountFormState.brand : (brandsForSel[0] || '');
  const catOptsHtml = categories.map(c=>`<option value="${escAttr(c)}" ${c===selCategory?'selected':''}>${esc(c)}</option>`).join('') || '<option value="">لا توجد فئات</option>';
  const brandOptsHtml = brandsForSel.map(b=>`<option value="${escAttr(b)}" ${b===selBrand?'selected':''}>${esc(b)}</option>`).join('') || '<option value="">لا توجد ماركات</option>';
  const rows = (adminConfig.discounts||[]);
  const rowsHtml = rows.length ? rows.map((d,i)=>`
    <tr>
      <td>${esc(d.category)}</td>
      <td>${esc(d.brand)}</td>
      <td>${(Number(d.supplierDiscountPct)||0)}%</td>
      <td>${(Number(d.sellDiscountPct)||0)}%</td>
      <td>${d.promoActive ? `${(Number(d.promoDiscountPct)||0)}% (شغّال) <button class="btn ghost small" data-disc-clearpromo="${i}" type="button">حذف الترويجي</button>` : `${(Number(d.promoDiscountPct)||0)}% (متوقف)`}</td>
      <td style="white-space:nowrap">
        <button class="btn ghost small" data-disc-edit="${i}" type="button">تعديل</button>
        <button class="btn ghost small" data-disc-del="${i}" type="button">حذف</button>
      </td>
    </tr>`).join('') : `<tr><td colspan="6" style="text-align:center;color:var(--muted)">لا توجد خصومات مسجّلة بعد</td></tr>`;
  return `
  <div class="card" style="margin-bottom:16px">
    <h3 style="margin-top:0">🏷️ الخصومات</h3>
    <p style="color:var(--muted);font-size:14px;line-height:1.9;margin-bottom:16px">
      الخصم مسجّل على مستوى (الفئة + الماركة) — يعني يغطي كل موديلات نفس الماركة تلقائيًا، من غير ما تحتاج تسجّل كل موديل لوحده.
      يتحسب على سعر البيع المعروض على الموقع، ويُستخدم بس داخليًا لحساب هامش الربح في عروض أسعار المناديب — مش ظاهر للعميل ولا المندوب أبدًا.
    </p>
    <div style="display:flex;gap:12px;flex-wrap:wrap;margin-bottom:12px">
      <div style="flex:1;min-width:180px">
        <label>الفئة</label>
        <select id="disc_category">${catOptsHtml}</select>
      </div>
      <div style="flex:1;min-width:180px">
        <label>الماركة</label>
        <select id="disc_brand">${brandOptsHtml}</select>
      </div>
      <div style="flex:1;min-width:160px">
        <label>خصم المورد % (تكلفة الشركة)</label>
        <input type="number" id="disc_supplier" value="${discountFormState.supplierDiscountPct}" step="0.1">
      </div>
      <div style="flex:1;min-width:160px">
        <label>خصم البيع % (للعميل)</label>
        <input type="number" id="disc_sell" value="${discountFormState.sellDiscountPct}" step="0.1">
      </div>
    </div>
    <div style="display:flex;gap:12px;flex-wrap:wrap;align-items:end;margin-bottom:14px">
      <div style="flex:1;min-width:200px">
        <label>خصم ترويجي % (صفحة المنتجات فقط)</label>
        <input type="number" id="disc_promo" value="${discountFormState.promoDiscountPct}" step="0.1">
      </div>
      <div style="flex:1;min-width:160px">
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer;margin-top:8px">
          <input type="checkbox" id="disc_promo_active" ${discountFormState.promoActive?'checked':''}> الترويجي شغّال
        </label>
      </div>
    </div>
    <div style="display:flex;gap:10px;align-items:center">
      <button class="btn" id="disc_save_btn" type="button">💾 حفظ الخصومات</button>
      ${discountFormState.editKey ? '<button class="btn ghost" id="disc_cancel_edit" type="button">إلغاء التعديل</button>' : ''}
    </div>
    <p style="color:var(--muted);font-size:13px;margin-top:14px;line-height:1.9">
      خصم البيع لازم يكون أقل من أو يساوي خصم المورد دايمًا (عشان الشركة نفسها متبقاش بتخسر) — القاعدة نفسها بترفض أي قيمة مخالفة.
      الخصم الترويجي مستقل تمامًا ويؤثر بس على السعر الظاهر في صفحة المنتجات لنفس الفئة والماركة المختارة فوق — مبيلمسش خصم المورد ولا سعر عروض أسعار المناديب.
    </p>
  </div>

  <div class="card">
    <h3 style="margin-top:0">الخصومات المسجّلة حاليًا</h3>
    <table class="admtable">
      <thead><tr><th>الفئة</th><th>الماركة</th><th>خصم المورد</th><th>خصم البيع</th><th>خصم ترويجي</th><th></th></tr></thead>
      <tbody>${rowsHtml}</tbody>
    </table>
  </div>
  `;
})()}

  <div class="card">
    <h3>فئات الخصم</h3>
    <table class="admtable">
      <thead><tr><th>الاسم</th><th>نسبة من الهامش</th></tr></thead>
      <tbody>
        ${adminConfig.discountTiers.map((d,i)=>`
          <tr><td><input data-d="${i}" data-f="label" value="${d.label}"></td>
              <td><input data-d="${i}" data-f="factor" type="number" step="0.05" value="${d.factor}"></td></tr>`).join('')}
      </tbody>
    </table>
    <label>فئة الخصم المطبّقة تلقائيًا على كل العروض (غير ظاهرة للعميل)</label>
    <select id="a_defdisc">
      ${adminConfig.discountTiers.map((d,i)=>`<option value="${i}" ${i==(adminConfig.defaultDiscountIdx??1)?'selected':''}>${d.label}</option>`).join('')}
    </select>
  </div>
  </div>
  <div class="admsubsec ${currentAdminSubSection.products==='brands'?'active':''}" data-admsub="brands">
  ${brandsTabHtml()}
  </div>
  <div class="admsubsec ${currentAdminSubSection.products==='panels'?'active':''}" data-admsub="panels">
  <div class="card">
    <h3>الألواح الشمسية</h3>
    ${(()=>{
      const caps = (adminConfig.panels||[]).map(p=>Number(p.maxPanelsPerString)>0 ? Number(p.maxPanelsPerString) : 0);
      const common = caps.length && caps.every(c=>c===caps[0]) && caps[0] ? caps[0] : '';
      return `<div class="no-print" style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;background:var(--sand);border:1px solid var(--line);border-radius:10px;padding:10px 12px;margin-bottom:12px">
        <b>⚡ أقصى عدد ألواح في السلسلة (لكل الألواح)</b>
        <input type="number" id="bulkMaxPps" min="1" step="1" inputmode="numeric" placeholder="${common===''?'مختلف':''}" value="${common}" style="width:90px" aria-label="أقصى عدد ألواح في السلسلة لكل الألواح">
        <button class="btn small" id="bulkMaxPpsApply" type="button">تطبيق على كل الألواح</button>
        <span class="note" style="margin:0">الحاسبة بتاخد الأصغر بين الحد ده والحد الكهربائي للّوح (جهد السلسلة ÷ Vimp). تقدر تخصص رقم مختلف للوح معيّن من نافذة تعديله. سيبه فاضي وطبّق لإلغاء الحد.</span>
      </div>`;
    })()}
    ${pfRenderPanels()}
    <button class="btn ghost small" id="addPanel">+ إضافة لوح</button>
    <div class="notice-row" style="margin-top:8px">${infoIcon(`الألواح مجمّعة حسب البراند (JA وJa نفس البراند) ومرتّبة بالقدرة. استخدم الفلاتر لتضييق القائمة، واضغط على عنوان أي براند لطيّه أو فتحه (اختيارك بيتحفظ على جهازك). التعديل والإضافة بيتموا من نافذة منفصلة وبيتحفظوا فورًا — الجدول نفسه للعرض فقط عشان ما يتغيّرش أي رقم بالغلط، ما عدا سويتش "ظاهر للعميل" فبيحفظ فورًا.`)}</div>
    <div class="notice-row" style="margin-top:8px">${infoIcon(`اللوح يظهر للعميل فقط لو كان "ظاهر للعميل" مفعّل ومعاه سعر أكبر من صفر. عطّل التكة لإخفاء لوح مؤقتًا بدون حذفه.<br>اختَر لوح "افتراضي" ليكون هو المُحدَّد تلقائيًا للعميل عند فتح أي حاسبة (حتى لو أُضيفت ألواح جديدة بعد كده).`)}</div>
  </div>
  </div>

  <div id="panelModalOverlay" class="modal-overlay" style="display:none">
    <div class="modal-box">
      <h3 id="pm_title">لوح شمسي</h3>
      <div id="pm_fields"></div>
      <div class="note" id="pm_error" style="color:#B0432C;display:none;margin-bottom:10px"></div>
      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:8px">
        <button class="btn ghost small" id="pm_cancel" type="button">إلغاء</button>
        <button class="btn small" id="pm_save" type="button">حفظ اللوح</button>
      </div>
    </div>
  </div>
  <div class="admsubsec ${currentAdminSubSection.products==='catalog'?'active':''}" data-admsub="catalog">
  <div class="card no-print">
    <h3>قائمة المنتجات</h3>
    ${(adminConfig.productCatalog||[]).map((cat,ci)=>`
      <div style="border:1px solid var(--line);border-radius:10px;padding:10px;margin-bottom:10px">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px">
          <input data-pcat="${ci}" style="max-width:280px;font-weight:600" value="${cat.category}" placeholder="اسم الفئة">
          <button class="btn danger small" data-delcat="${ci}">🗑 حذف هذه الفئة</button>
        </div>
        <label>معلومة عامة تخص كل منتجات الفئة دي (تظهر أعلى صفحة الفئة)</label>
        <textarea data-pinfo="${ci}" rows="2" placeholder="مثال: عائلة انفرترات VEICHI الهجينة لأنظمة التخزين المنزلية...">${cat.categoryInfo||''}</textarea>
        <div style="display:flex;align-items:center;gap:10px;margin-top:6px">
          ${cat.categoryImage ? `<img src="${cat.categoryImage}" alt="صورة الفئة الحالية: ${cat.category||''}" style="width:60px;height:60px;object-fit:cover;border-radius:8px;border:1px solid var(--line)">` : ''}
          <label class="btn ghost small" style="cursor:pointer">📷 ${cat.categoryImage?'تغيير صورة الفئة':'رفع صورة الفئة'}<input type="file" accept="image/*" data-catimg="${ci}" style="display:none"></label>
        </div>
        <table class="admtable" style="margin-top:10px">
          <thead><tr>
            ${cat.columns.map((col,coli)=>`<th><input data-pcol="${ci}:${coli}" value="${col}" style="font-weight:600"></th>`).join('')}
            <th style="text-align:center">متاح</th>
            <th></th>
          </tr></thead>
          <tbody>
            ${cat.rows.map((row,ri)=>{
              const detail = (cat.productDetails && cat.productDetails[ri]) || {};
              return `<tr>
              ${row.map((cell,coli)=>{
                const pc = catPriceCols(cat);
                if(pc && coli === pc.incl) return `<td><input data-pvatcell="${ci}:${ri}" value="${catInclPrice(row[pc.price], catVatRate())}" readonly tabindex="-1" title="يُحسب تلقائيًا من السعر قبل الضريبة ونسبة الضريبة المسجلة في النظام" style="background:#F6F8F7;color:#63736F"></td>`;
                return `<td><input data-pcell="${ci}:${ri}:${coli}" value="${cell}"></td>`;
              }).join('')}
              <td style="text-align:center"><input type="checkbox" data-pavail="${ci}:${ri}" ${detail.available!==false?'checked':''} title="المنتج متاح حاليًا"></td>
              <td class="op" style="white-space:nowrap">
                <button class="btn ghost small" data-editdetail="${ci}:${ri}">${detail.image||detail.description?'✏️ تعديل التفاصيل':'+ تفاصيل'}</button>
                <button class="btn danger small" data-delrow="${ci}:${ri}">✕</button>
              </td>
            </tr>`;}).join('')}
          </tbody>
        </table>
        <div style="display:flex;gap:8px;margin-top:6px">
          <button class="btn ghost small" data-addrow="${ci}">+ إضافة صف</button>
          <button class="btn ghost small" data-addcol="${ci}">+ إضافة عمود</button>
        </div>
      </div>`).join('')}
    <button class="btn ghost small" id="addProductCategory">+ إضافة فئة منتجات جديدة</button>
    <div class="notice-row" style="margin-top:8px">${infoIcon(`سجّل السعر <b>قبل الضريبة</b> فقط، وعمود "السعر شامل الضريبة" بيتحسب تلقائيًا بنسبة الضريبة المسجلة في النظام. دي أسعار بيع مرجعية بدون خصم (منفصلة تمامًا عن أسعار محرك التسعير الداخلي للمحطات). هتظهر للمناديب في تبويب "قائمة المنتجات". أي خصم أو زيادة على هذه الأسعار يتم تسجيله من صفحة "الخصومات" فقط.`)}</div>
    ${(adminConfig.productCatalog||[]).some(c=>c.category.includes('إكسسوارات')) ? `
    <div style="margin-top:12px;padding-top:12px;border-top:1px solid var(--line)">
      <button class="btn ghost small" id="splitAccessoriesBtn">🔀 تقسيم فئة "إكسسوارات VEICHI" لفئات منفصلة (ريأكتور / صناديق تجميع / كابلات ووصلات / قواطع وفيوزات)</button>
    </div>` : ''}
  </div>

  <div id="addProductModalOverlay" class="modal-overlay" style="display:none">
    <div class="modal-box">
      <h3>إضافة منتج جديد</h3>
      <div class="note" id="apm_categoryName" style="margin-bottom:10px"></div>
      <div id="apm_fields"></div>
      <div class="note" id="apm_error" style="color:#B0432C;display:none;margin-bottom:10px"></div>
      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:8px">
        <button class="btn ghost small" id="apm_cancel">إلغاء</button>
        <button class="btn small" id="apm_save">حفظ المنتج</button>
      </div>
    </div>
  </div>

  <div class="card no-print" id="productDetailEditor" style="display:none">
    <h3>تفاصيل المنتج</h3>
    <input type="hidden" id="pde_target">
    <div style="display:flex;align-items:center;gap:10px;margin-bottom:8px">
      <img id="pde_imgpreview" src="" alt="معاينة صورة المنتج المختارة" style="width:80px;height:80px;object-fit:cover;border-radius:8px;border:1px solid var(--line);display:none">
      <label class="btn ghost small" style="cursor:pointer">📷 رفع صورة المنتج<input type="file" accept="image/*" id="pde_imgfile" style="display:none"></label>
      <button class="btn ghost small" id="pde_useForOthers" type="button">استخدم نفس الصورة لموديلات تانية</button>
    </div>
    <label style="display:flex;align-items:center;gap:8px;margin:8px 0">
      <input type="checkbox" id="pde_available" checked style="width:auto">
      <span>المنتج متاح حاليًا</span>
    </label>
    <label>الماركة <span style="color:var(--muted);font-weight:400">(تُستخدم في ربط المنتج بصفحة الخصومات)</span></label>
    <input type="text" id="pde_brand" placeholder="مثال: VEICHI">
    <label>أقصى قدرة ألواح مسموحة (KW) <span style="color:var(--muted);font-weight:400">(اختياري، لموديلات الانفرتر فقط — من الداتا شيت الرسمي، عمود Max solar power input)</span></label>
    <input type="number" id="pde_maxsolarkw" step="0.01" placeholder="اتركه فاضي لو غير معروف">
    <label>وصف المنتج</label>
    <textarea id="pde_description" rows="3"></textarea>
    <label>مواصفات إضافية <span style="color:var(--muted);font-weight:400">(سطر لكل مواصفة، بصيغة: الاسم: القيمة)</span></label>
    <textarea id="pde_specs" rows="4" placeholder="الكفاءة: 98.2%&#10;زمن التبديل: أقل من 10ms"></textarea>
    <div style="display:flex;gap:8px;margin-top:10px">
      <button class="btn small" id="pde_apply">تطبيق</button>
      <button class="btn ghost small" id="pde_cancel">إلغاء</button>
    </div>
    <div class="notice-row" style="margin-top:8px">${infoIcon(`التعديلات هنا بتتطبق فورًا على النموذج، وتتحفظ نهائيًا لما تدوس "💾 حفظ التعديلات" تحت.`)}</div>
  </div>

  <div class="card no-print" id="sharedImagePicker" style="display:none">
    <h3>اختر الموديلات اللي هتاخد نفس الصورة</h3>
    <div id="sharedImagePickerList"></div>
    <div style="display:flex;gap:8px;margin-top:10px">
      <button class="btn small" id="sip_apply">تطبيق على المحدد</button>
      <button class="btn ghost small" id="sip_cancel">إلغاء</button>
    </div>
  </div>
  </div>

  <div class="admsubsec ${currentAdminSubSection.products==='bomimages'?'active':''}" data-admsub="bomimages">
  <div class="card">
    <h3>صور عناصر عروض الأسعار <span class="tag">تظهر في جدول تفصيل العرض</span></h3>
    <div class="notice-row">${infoIcon(`صورة تمثيلية لكل بند متكرر (كابلات، شاسيه، صندوق تجميع...) تظهر في جدول تفصيل العرض بكل الحاسبات. الألواح والبطاريات وبعض الإنفرترات لها صور حقيقية تلقائيًا من قائمة المنتجات — هذا القسم للبنود العامة اللي مالهاش موديل محدد.`)}</div>
    <div class="grid2" style="grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:var(--sp-2);margin-top:var(--sp-2)">
      ${BOM_GENERIC_ITEM_KEYS.map(([key,label])=>`
        <div style="display:flex;align-items:center;gap:10px;border:1px solid var(--line);border-radius:var(--radius);padding:var(--sp-1) var(--sp-2)">
          <div class="bom-thumb" style="width:44px;height:44px;flex:0 0 44px">
            ${adminConfig.bomItemImages && adminConfig.bomItemImages[key] ? `<img src="${adminConfig.bomItemImages[key]}" alt="${label}" loading="lazy">` : `<div class="noimg" style="font-size:16px">📦</div>`}
          </div>
          <div style="flex:1;min-width:0">
            <div style="font-size:12px;font-weight:600">${label}</div>
            <label class="btn ghost small" style="cursor:pointer;font-size:11px;margin-top:4px;display:inline-block">📷 رفع صورة<input type="file" accept="image/*" data-bomimg="${key}" style="display:none"></label>
          </div>
        </div>`).join('')}
    </div>
  </div>
  </div>

  <div class="admsubsec ${currentAdminSubSection.products==='items'?'active':''}" data-admsub="items">
  <div class="card">
    <h3>🏷️ الأصناف والضمان</h3>
    <div class="notice-row">${infoIcon(`كل صنف له رمز دائم (INV / PNL / BAT ...) بيتولّد تلقائيًا من تصنيفه. الضمان بيتحدد لكل <b>ماركة داخل الفئة</b>.`)}</div>
    <div id="prodadm-root" style="margin-top:12px"></div>
  </div>
</div>
<div class="admsubsec ${currentAdminSubSection.products==='ready'?'active':''}" data-admsub="ready">
  <div class="card">
    <h3>منظومات أوف-جريد جاهزة <span class="tag">مراجعة كاملة + تغيير المعدات من قائمة المنتجات</span></h3>
    <div class="notice-row">${infoIcon(`لكل منظومة: عدّل الاسم/السعر/الحالة، وغيّر موديل الإنفرتر أو البطارية من نفس قائمة المنتجات الحقيقية، واضغط "🔄 إعادة حساب السعر" لتحديث السعر بناءً على أسعار الكتالوج الحالية وهوامش الربح في إعدادات الأوف-جريد بالأعلى. السعر المحسوب هو توريد خامات فقط (بدون تركيب أو شاسيه).`)}</div>
    <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:12px">
      <button class="btn" id="readysys-refresh-all">🔄 إعادة تسعير كل الباقات (حسب اللوح الافتراضي)</button>
      <span class="note">اللوح الافتراضي الحالي: <b>${(()=>{ const dp = (adminConfig.panels||[]).find(p=>`${p.brand}|${p.power}`===adminConfig.defaultPanelKey); return dp ? `${dp.brand} ${dp.power}W` : 'غير محدد'; })()}</b> — القدرة الكلية للباقة تُحفظ ويُقرَّب عدد الألواح لأعلى.</span>
    </div>
    <div id="readysys-refresh-preview" style="margin-top:10px"></div>
    ${adminConfig.readyOffgridSystems.map((s,i)=>{
      const invOptions = getReadyInverterModelOptions(adminConfig);
      const batOptions = getReadyBatteryModelOptions(adminConfig);
      return `
      <details style="margin-top:12px;border:1px solid var(--line);border-radius:10px;padding:10px 14px">
        <summary style="cursor:pointer;font-weight:700;display:flex;justify-content:space-between;align-items:center">
          <span>${s.name} — <span class="num">${fmt(s.priceSar)} ﷼</span></span>
          <span class="${s.status==='متوفر'?'tag':'unavail-chip'}">${s.status}</span>
        </summary>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px;margin-top:12px">
          <div><label>الاسم</label><input data-readysys="${i}" data-rf="name" value="${s.name}"></div>
          <div><label>الحالة</label>
            <select data-readysys="${i}" data-rf="status">
              <option value="متوفر" ${s.status==='متوفر'?'selected':''}>متوفر</option>
              <option value="غير متوفر" ${s.status==='غير متوفر'?'selected':''}>غير متوفر</option>
              <option value="اخفاء من العروض" ${s.status==='اخفاء من العروض'?'selected':''}>اخفاء من العروض</option>
            </select>
          </div>
          <div><label>عدد الألواح (${s.panelPowerW||'-'}W ${s.panelBrand||''})</label><input data-readysys="${i}" data-rf="panelCount" type="number" value="${s.panelCount}"></div>
          <div><label>موديل الإنفرتر</label>
            <select data-readysys="${i}" data-rf="inverterModel">
              <option value="" ${!s.inverterModel?'selected':''}>بدون إنفرتر (منظم شحن فقط)</option>
              ${invOptions.map(m=>`<option value="${m}" ${s.inverterModel===m?'selected':''}>${m}</option>`).join('')}
            </select>
          </div>
          <div><label>موديل البطارية</label>
            <select data-readysys="${i}" data-rf="batteryModel">
              ${batOptions.map(m=>`<option value="${m}" ${s.batteryModel===m?'selected':''}>${m}</option>`).join('')}
            </select>
          </div>
          <div><label>عدد البطاريات</label><input data-readysys="${i}" data-rf="batteryCount" type="number" min="1" value="${s.batteryCount}"></div>
          <div><label>السعر (﷼)</label><input data-readysys="${i}" data-rf="priceSar" type="number" value="${s.priceSar}"></div>
        </div>
        <div style="display:flex;gap:10px;align-items:center;margin-top:10px">
          ${s.image ? `<img src="${s.image}" alt="صورة المنظومة الجاهزة: ${s.name||''}" style="width:60px;height:60px;object-fit:cover;border-radius:8px;border:1px solid var(--line)">` : ''}
          <label class="btn ghost small" style="cursor:pointer">📷 ${s.image?'تغيير صورة المنظومة':'رفع صورة المنظومة (اختياري)'}<input type="file" accept="image/*" data-readysysimg="${i}" style="display:none"></label>
        </div>
        <div style="display:flex;gap:10px;align-items:center;margin-top:10px">
          <button class="btn ghost small" data-recompute-readysys="${i}">🔄 إعادة حساب السعر من الكتالوج</button>
          <span class="note" id="readysys-recompute-note-${i}"></span>
        </div>
        <div style="margin-top:10px">
          <label>الأجهزة اللي بتشغّلها (مرجعي، للعرض فقط)</label>
          <div class="note">
            ${s.acType && s.acType!=='لا يوجد' ? `تبريد: ${s.acType} — نهارًا ${s.acCountDay||0}×${s.acPowerDayW||0}W/${s.acHoursDay||0}س، ليلاً ${s.acCountNight||0}×${s.acPowerNightW||0}W/${s.acHoursNight||0}س<br>` : 'بدون تبريد<br>'}
            ${s.fridgeCount ? `ثلاجة ${s.fridgeHours||0}س<br>` : ''}
            ${s.lampCount ? `إضاءة ${s.lampCount}×${s.lampPowerW||0}W لمدة ${s.lampHours||0}س<br>` : ''}
            ${s.otherDevices ? `${s.otherDevices}<br>` : ''}
            كابلات: ${s.cables || '-'}
          </div>
        </div>
        ${s.notes ? `<div class="note" style="margin-top:6px">${s.notes}</div>` : ''}
      </details>`;
    }).join('')}
    <div class="notice-row" style="margin-top:8px">${infoIcon(`التعديلات هنا بتتحفظ مع باقي إعدادات الأدمن — لازم تضغط "💾 حفظ التعديلات" بالأسفل عشان تتفعّل فعليًا.`)}</div>
  </div>
  </div>
  </div>
</div>
</section>

<section class="admsec ${currentAdminSection==='portfolio'?'active':''}" data-admsec="portfolio">
  <div class="card no-print">
    <h3>البورتفوليو</h3>
    <div class="notice-row">${infoIcon(`المحتوى هنا بيظهر في تبويب "البورتفوليو" العام (بدون تسجيل دخول). عدّل زي ما تحب، وادّي "💾 حفظ التعديلات" تحت عشان ينزل على الموقع.`)}</div>

    <div style="border:1px solid var(--line);border-radius:10px;padding:10px;margin-top:10px">
      <h4 style="margin:0 0 8px">الواجهة الرئيسية</h4>
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:8px">
        ${adminConfig.portfolio?.hero?.image ? `<img src="${adminConfig.portfolio.hero.image}" alt="صورة واجهة البورتفوليو الرئيسية" style="width:90px;height:56px;object-fit:cover;border-radius:8px;border:1px solid var(--line)">` : ''}
        <label class="btn ghost small" style="cursor:pointer">📷 ${adminConfig.portfolio?.hero?.image?'تغيير صورة الواجهة':'رفع صورة الواجهة'}<input type="file" accept="image/*" id="pf_heroimg_file" style="display:none"></label>
      </div>
      <label>العنوان</label>
      <input id="pf_hero_title" value="${adminConfig.portfolio?.hero?.title||''}">
      <label>الوصف</label>
      <textarea id="pf_hero_desc" rows="2">${adminConfig.portfolio?.hero?.description||''}</textarea>
      <label>عنوان اللوحة الجانبية</label>
      <input id="pf_panel_title" value="${adminConfig.portfolio?.panelTitle||''}">
      <label>ملاحظة اللوحة الجانبية</label>
      <textarea id="pf_panel_note" rows="2">${adminConfig.portfolio?.panelNote||''}</textarea>
    </div>

    <div style="border:1px solid var(--line);border-radius:10px;padding:10px;margin-top:10px">
      <h4 style="margin:0 0 8px">الأرقام السريعة (KPIs)</h4>
      <table class="admtable">
        <thead><tr><th>القيمة</th><th>الوصف</th><th></th></tr></thead>
        <tbody>
          ${(adminConfig.portfolio?.kpis||[]).map((k,i)=>`<tr>
            <td><input data-pfkpi="${i}" data-f="v" value="${k.v||''}" ${k.auto?'disabled title="بيتحسب تلقائيًا من مشاريع النظام"':''}>${k.auto?'<div class="note">تلقائي من النظام</div>':''}</td>
            <td><input data-pfkpi="${i}" data-f="l" value="${k.l||''}"></td>
            <td class="op"><button class="btn danger small" data-delpfkpi="${i}">✕</button></td>
          </tr>`).join('')}
        </tbody>
      </table>
      <button class="btn ghost small" data-addpfkpi>+ إضافة رقم</button>
    </div>

    <div style="border:1px solid var(--line);border-radius:10px;padding:10px;margin-top:10px">
      <h4 style="margin:0 0 8px">رحلتنا الهندسية</h4>
      ${(adminConfig.portfolio?.timeline||[]).map((t,i)=>`
        <div style="border:1px solid var(--line);border-radius:8px;padding:8px;margin-bottom:8px">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px">
            <input data-pftl="${i}" data-f="label" value="${t.label||''}" placeholder="تسمية قصيرة (تظهر لو مفيش صورة)" style="max-width:200px">
            <button class="btn danger small" data-delpftl="${i}">🗑 حذف المرحلة</button>
          </div>
          <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px">
            ${t.image?`<img src="${t.image}" alt="صورة مرحلة التايم لاين: ${t.title||t.label||''}" style="width:50px;height:50px;object-fit:cover;border-radius:8px;border:1px solid var(--line)">`:''}
            <label class="btn ghost small" style="cursor:pointer">📷 ${t.image?'تغيير الصورة':'رفع صورة (اختياري)'}<input type="file" accept="image/*" data-pftlimg="${i}" style="display:none"></label>
            ${t.image?`<button class="btn ghost small" data-delpftlimg="${i}" type="button">✕ إزالة الصورة</button>`:''}
          </div>
          <input data-pftl="${i}" data-f="title" value="${t.title||''}" placeholder="العنوان" style="margin-bottom:6px">
          <textarea data-pftl="${i}" data-f="desc" rows="2" placeholder="الوصف">${t.desc||''}</textarea>
        </div>`).join('')}
      <button class="btn ghost small" data-addpftl>+ إضافة مرحلة</button>
    </div>

    <div style="border:1px solid var(--line);border-radius:10px;padding:10px;margin-top:10px">
      <h4 style="margin:0 0 8px">قدرات التنفيذ (خطوات)</h4>
      <table class="admtable">
        <thead><tr><th>الرقم</th><th>الوصف</th><th></th></tr></thead>
        <tbody>
          ${(adminConfig.portfolio?.capabilitySteps||[]).map((s,i)=>`<tr>
            <td><input data-pfcap="${i}" data-f="v" value="${s.v||''}"></td>
            <td><input data-pfcap="${i}" data-f="l" value="${s.l||''}"></td>
            <td class="op"><button class="btn danger small" data-delpfcap="${i}">✕</button></td>
          </tr>`).join('')}
        </tbody>
      </table>
      <button class="btn ghost small" data-addpfcap>+ إضافة خطوة</button>
    </div>

    <div style="border:1px solid var(--line);border-radius:10px;padding:10px;margin-top:10px">
      <h4 style="margin:0 0 8px">المشاريع المنفذة</h4>
      <label>عنوان القسم</label>
      <input id="pf_proj_title" value="${adminConfig.portfolio?.projectsTitle||''}">
      <label>وسم/تاريخ (يظهر جنب العنوان)</label>
      <input id="pf_proj_tag" value="${adminConfig.portfolio?.projectsTag||''}">
      ${(adminConfig.portfolio?.projects||[]).map((p,i)=>`
        <div style="border:1px solid var(--line);border-radius:8px;padding:8px;margin:10px 0">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
            <b>مشروع ${i+1}</b>
            <button class="btn danger small" data-delpfproj="${i}">🗑 حذف المشروع</button>
          </div>
          <label style="display:flex;gap:6px;align-items:center;margin:0 0 6px"><input type="checkbox" style="width:auto" data-pfpub="${i}" ${p.published!==false?'checked':''}> ظاهر للجمهور ${p.published===false?'<span class="tag warn">مسودة</span>':''}${!p.img?'<span class="note">(محتاج صورة عشان يظهر)</span>':''}</label>
          <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px">
            ${p.img?`<img src="${p.img}" alt="صورة مشروع البورتفوليو رقم ${i+1}" style="width:70px;height:70px;object-fit:cover;border-radius:8px;border:1px solid var(--line)">`:''}
            <label class="btn ghost small" style="cursor:pointer">📷 ${p.img?'تغيير الصورة':'رفع صورة المشروع'}<input type="file" accept="image/*" data-pfprojimg="${i}" style="display:none"></label>
          </div>
          <div class="row2">
            <div><label>القدرة (مثال: 60 HP)</label><input data-pfproj="${i}" data-f="hp" value="${p.hp||''}"></div>
            <div><label>المكان/التاريخ</label><input data-pfproj="${i}" data-f="place" value="${p.place||''}"></div>
          </div>
          <label>العنوان</label>
          <input data-pfproj="${i}" data-f="title" value="${p.title||''}">
          <label>الوصف</label>
          <textarea data-pfproj="${i}" data-f="desc" rows="2">${p.desc||''}</textarea>
          <label>وسوم (افصل بينها بفاصلة ,)</label>
          <input data-pfproj="${i}" data-f="tags" value="${(p.tags||[]).join(', ')}">
        </div>`).join('')}
      <button class="btn ghost small" data-addpfproj>+ إضافة مشروع</button>
      <h4 style="margin:14px 0 4px">مسودات من النظام</h4>
      <div class="note">مشاريع مكتملة لسه ملهاش كارت. "تجهيز كارت" بيعمل مسودة مخفية: ضيف الصورة وراجع التفاصيل، وعلّم "ظاهر للجمهور" واحفظ.</div>
      ${pfDraftsHtml()}
    </div>

    <div style="border:1px solid var(--line);border-radius:10px;padding:10px;margin-top:10px">
      <h4 style="margin:0 0 8px">حالات عائد الاستثمار</h4>
      <table class="admtable">
        <thead><tr><th>القيمة</th><th>الوصف</th><th></th></tr></thead>
        <tbody>
          ${(adminConfig.portfolio?.roiCases||[]).map((r,i)=>`<tr>
            <td><input data-pfroi="${i}" data-f="v" value="${r.v||''}"></td>
            <td><input data-pfroi="${i}" data-f="l" value="${r.l||''}"></td>
            <td class="op"><button class="btn danger small" data-delpfroi="${i}">✕</button></td>
          </tr>`).join('')}
        </tbody>
      </table>
      <button class="btn ghost small" data-addpfroi>+ إضافة حالة</button>
    </div>

    <div style="border:1px solid var(--line);border-radius:10px;padding:10px;margin-top:10px">
      <h4 style="margin:0 0 8px">شركاء وتقنيات</h4>
      ${(adminConfig.portfolio?.partners||[]).map((p,i)=>`
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px">
          ${p.img?`<img src="${p.img}" alt="شعار الشريك: ${p.name||''}" style="width:44px;height:44px;object-fit:contain;border-radius:8px;border:1px solid var(--line);background:#fff">`:''}
          <label class="btn ghost small" style="cursor:pointer">📷<input type="file" accept="image/*" data-pfpartnerimg="${i}" style="display:none"></label>
          <input data-pfpartner="${i}" data-f="name" value="${p.name||''}" placeholder="اسم الشريك" style="max-width:200px">
          <button class="btn danger small" data-delpfpartner="${i}">✕</button>
        </div>`).join('')}
      <button class="btn ghost small" data-addpfpartner>+ إضافة شريك</button>
    </div>
  </div>
</section>

<section class="admsec ${currentAdminSection==='leads'?'active':''}" data-admsec="leads">
  ${renderCustomersSection()}
</section>

<section class="admsec ${currentAdminSection==='company'?'active':''}" data-admsec="company">
${renderCompanySection()}
</section>

<section class="admsec ${currentAdminSection==='security'?'active':''}" data-admsec="security">
  <div class="card no-print">
    <h3>الحماية</h3>
    <label>اسم مستخدم الأدمن</label>
    <input type="text" id="adm_newuser" autocomplete="off" placeholder="حروف وأرقام بدون نقطتين (:)">
    <label>كلمة المرور (اكتب الحالية لو هتغيّر اسم المستخدم بس)</label>
    <input type="password" id="adm_newpass" placeholder="6 خانات على الأقل">
    <button class="btn ghost small" id="adm_changecred" style="margin-top:10px">تحديث بيانات الدخول</button>
    <button class="btn ghost small" id="adm_logout" style="margin-top:10px">🚪 تسجيل الخروج</button>
  </div>

  <div class="card no-print">
    <div style="display:flex;gap:10px;flex-wrap:wrap">
      <button class="btn" id="admSave">💾 حفظ التعديلات</button>
      <button class="btn ghost" id="admExport">⬇️ تصدير JSON</button>
      <button class="btn ghost" id="admImportBtn">⬆️ استيراد JSON</button>
      <input type="file" id="admImport" accept=".json" style="display:none">
    </div>
    <div class="notice-row" style="margin-top:12px">${infoIcon(`"حفظ التعديلات" يرفع الأسعار مباشرة للخادم — تنعكس فورًا على كل من يستخدم الأداة. "تصدير/استيراد JSON" لعمل نسخة احتياطية أو نقل الإعدادات.`)}</div>
</section>
  </div>
</div>
  `;
}


// الأرقام الافتراضية لدراسة الجدوى (pricing_config.data.feas)
function renderFeasAdminSection(){
  const F = adminConfig.feas;
  if(!F) return '';
  const fields = [
    ['psh','ساعات الذروة الشمسية PSH (ساعة/يوم)','0.1'],
    ['panelDegradationPct','تدهور كفاءة الألواح سنويًا (%)','0.05'],
    ['gridPrice','سعر كهرباء الشبكة (﷼/kWh)','0.01'],
    ['gridEscalationPct','تصاعد سعر الشبكة سنويًا (%)','0.5'],
    ['dieselPrice','سعر الديزل (﷼/لتر)','0.01'],
    ['dieselConsumptionPerKWh','استهلاك المولد (لتر/kWh)','0.01'],
    ['dieselEscalationPct','تصاعد سعر الديزل سنويًا (%)','0.5'],
    ['solarOMPctOfCapex','الصيانة السنوية (% من تكلفة المنظومة)','0.25'],
  ];
  return `<div class="admsubsec ${currentAdminSubSection.calcs==='feas'?'active':''}" data-admsub="feas">
  <div class="card">
    <h3>دراسة الجدوى <span class="tag">الأرقام الافتراضية</span></h3>
    <div class="assump">
      ${fields.map(([k,label,step])=>`<div><label>${label}</label><input type="number" min="0" step="${step}" data-feas="${k}" value="${F[k] ?? ''}"></div>`).join('')}
    </div>
    <div class="notice-row" style="margin-top:8px">${infoIcon('الأرقام دي بتظهر تلقائيًا في صفحة دراسة الجدوى بعد ما تدوس "💾 حفظ التعديلات".')}</div>
  </div>
  </div>`;
}
