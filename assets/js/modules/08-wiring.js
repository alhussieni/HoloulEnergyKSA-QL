/* =======================================================================
   8) WIRING
   ======================================================================= */
const app = document.getElementById('app');
// "دراسة الجدوى" and "منظومات جاهزة" no longer have their own top-level nav
// buttons — they're reached from inside "الحاسبة" and "قائمة المنتجات"
// respectively. This helper switches the view the same way clicking a
// nav.tabs button used to, for use by those nested links.
window.goToView = function(view){
  if(view === 'feas' && !currentQuote()){ alert('أدخل القدرة المطلوبة أولاً لعرض دراسة الجدوى.'); return; }
  currentView = view;
  document.querySelectorAll('nav.tabs button').forEach(b => b.classList.toggle('active', b.dataset.view === view));
  render();
  window.scrollTo({top:0, behavior:'smooth'});
};
let currentView = 'calc';
let deepLinkReadySystemId = null;
{
  const p = new URLSearchParams(window.location.search).get('readysystem');
  if(p && /^\d+$/.test(p)){ deepLinkReadySystemId = +p; currentView = 'ready-detail'; }
}
{
  const pp = new URLSearchParams(window.location.search).get('product');
  if(pp && /^\d+:\d+$/.test(pp)){
    const [ci,ri] = pp.split(':').map(Number);
    selectedProduct = {catIdx:ci, rowIdx:ri};
    productsNav = 'detail';
    currentView = 'products';
  }
}

/* ---- روابط الهيدر الموحّد (hash) — بتتقرأ بدون حساسية لحالة الحروف:
       #Calc=SolarPump | #Calc=OffGrid | #Calc=OnGrid | #Feasibility | #Products | #Portfolio | #admin ---- */
function parseHashRoute(){
  const h = String(window.location.hash || '').replace(/^#/, '').trim().toLowerCase();
  if(!h) return null;
  if(h === 'admin') return {view:'admin'};
  if(h === 'products') return {view:'products'};
  if(h === 'portfolio') return {view:'portfolio'};
  if(h === 'feasibility') return {view:'feas'};
  const m = h.match(/^calc=(solarpump|offgrid|ongrid)$/);
  if(m) return {view:'calc', sys:{solarpump:'irrigation', offgrid:'offgrid', ongrid:'ongrid'}[m[1]]};
  return null;
}
{
  const r = parseHashRoute();
  if(r && !deepLinkReadySystemId){
    if(r.sys) state.calcSystem = r.sys;
    // دراسة الجدوى بتحتاج حسبة اتعملت قبلها — في أول تحميل مفيش، فبنفتح الحاسبة
    currentView = (r.view === 'feas') ? 'calc' : r.view;
  }
}

/* ---- rep login gate — every rep has their own username/password, verified
   server-side. Session is kept in sessionStorage (gone once the tab closes)
   unless "remember me" was checked, in which case it's kept in localStorage
   with a 14-day expiry so it survives closing the browser entirely. ---- */
const REP_REMEMBER_KEY = 'holoul_rep_remember_v1';
const ADMIN_REMEMBER_KEY = 'holoul_admin_remember_v1';

// --- Cross-app admin single sign-on -----------------------------------
// The calculator (this page) and the CRM (crm.html) are two separate pages
// on the same site, each with its own login screen — but they both verify
// admin tokens against the SAME server-side session (compute-quote /
// crm-api / invoice-api all check the same admin_secret.session_version),
// so a token issued by logging into one is already valid on the other.
// This just shares that ONE token between them via localStorage (same
// origin, so both pages can read/write it) so logging into either one logs
// the admin into both, without touching the separate "remember me on this
// device for two weeks" feature above (ADMIN_REMEMBER_KEY), which keeps
// working exactly as it did.
const ADMIN_SSO_KEY = 'holoul_admin_sso_v1';
function decodeAdminTokenExp(token){
  try{
    let s = token.split('.')[0].replace(/-/g,'+').replace(/_/g,'/');
    while(s.length % 4) s += '=';
    return JSON.parse(atob(s)).exp || null; // unix seconds, set by the server to match the token's real TTL
  }catch(e){ return null; }
}
// الدخول الموحّد: توكن الأدمن بيتقرا ويتحدّث من الجلسة الموحّدة (HoloulAuth) — مفيش تخزين منفصل.
function shareAdminSession(token){ try{ HoloulAuth.setToken('admin', token); applyNavByAccess(); }catch(e){} }
function readSharedAdminSession(){ try{ return HoloulAuth.token('admin'); }catch(e){ return null; } }
function clearSharedAdminSession(){ try{ HoloulAuth.dropToken('admin'); applyNavByAccess(); }catch(e){} }

let repAuthed = false, repUsername = null, repTokenMem = null, repDisplayName = null, repPermissions = {};
try{
  // دخول موحّد: لو الحساب ليه توكن مندوب بنستخدمه (نفس مسار المندوب القديم بالظبط)
  const _hs = HoloulAuth.read();
  if(_hs && HoloulAuth.token('rep')){
    repUsername = HoloulAuth.username('rep'); repTokenMem = HoloulAuth.token('rep'); repDisplayName = _hs.user.displayName;
    repPermissions = (_hs.permissions && _hs.permissions.rep) || {}; repAuthed = true;
  }
}catch(e){}

let guestMode = false, guestRegistered = false;

function renderRepLogin(){
  // مفيش نموذج دخول هنا — الدخول من صفحة login.html الموحّدة فقط
  if(HoloulAuth.read()){
    return `<div class="card" style="max-width:380px;margin:60px auto;text-align:center">
      <h3>الحاسبة غير متاحة لحسابك</h3>
      <div class="note" style="margin-bottom:14px">حسابك مالوش صلاحية على حاسبة عروض الأسعار.</div>
      <a class="btn" href="home.html" style="display:block;text-decoration:none">الصفحة الرئيسية</a>
    </div>`;
  }
  return `<div class="card" style="max-width:380px;margin:60px auto;text-align:center">
    <h3>حاسبة عروض الأسعار</h3>
    <div class="note" style="margin-bottom:14px">سجّل دخولك لاستخدام الحاسبة.</div>
    <a class="btn" href="login.html?next=index.html" style="display:block;text-decoration:none">تسجيل الدخول</a>
    <div style="text-align:center;margin-top:16px;padding-top:14px;border-top:1px solid var(--line)">
      <button class="btn ghost small" id="guestModeBtn" type="button">أنا عميل — التسعير مباشرة بدون مندوب</button>
    </div>
  </div>`;
}

function renderGuestRegister(){
  return `<div class="card" style="max-width:360px;margin:60px auto">
    <h3>بيانات التواصل</h3>
    <div class="note" style="margin-bottom:10px">من فضلك سجّل اسمك ورقم جوالك عشان نقدر نتواصل معك بخصوص العرض.</div>
    <label>الاسم *</label>
    <input type="text" id="guest_name">
    <label>رقم الجوال / واتساب *</label>
    <input type="text" id="guest_phone" placeholder="05xxxxxxxx">
    <button class="btn" id="guest_register_btn" style="margin-top:14px;width:100%">متابعة للتسعير</button>
  </div>`;
}

/* ---- admin login gate — password verified server-side (see adminPasswordGate) ---- */
let adminAuthed = false;

let adminLoadFailed = false;
let adminLoadErr = '';
function renderAdminLogin(){
  if(HoloulAuth.token('admin')){ // الأدمن مسجّل — بيتحمّل في الخلفية
    return `<div class="card" style="max-width:360px;margin:40px auto;text-align:center"><div class="note">${adminLoadFailed ? 'تعذّر تحميل لوحة التحكم دلوقتي — حدّث الصفحة وحاول تاني.' : 'جارٍ تحميل لوحة التحكم…'}${adminLoadFailed && adminLoadErr ? `<div dir="ltr" style="margin-top:8px;font-size:11px;color:#63736F;word-break:break-word">${String(adminLoadErr).replace(/[<>&]/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;'}[c]))}</div>` : ''}</div></div>`;
  }
  return `<div class="card" style="max-width:360px;margin:40px auto;text-align:center">
    <h3>لوحة التحكم</h3>
    <div class="note" style="margin-bottom:14px">الصفحة دي لحسابات الأدمن فقط.</div>
    <a class="btn" href="login.html?next=index.html%23admin" style="display:block;text-decoration:none">تسجيل الدخول</a>
  </div>`;
}

// ---- Staggered entrance for product cards -------------------------------
// Plays only when the page "signature" changes (category/page/sort/per-page/view),
// NOT on every render() (cart toggle, etc.). Items below the fold animate as they
// scroll into view; delay is per-batch index, capped so long lists never wait.
let _stgSig = '', _stgIO = null;
let _searchRenderT = null;
function staggerIn(container, sig, step = 50, cap = 8){
  if(!container || sig === _stgSig) return;
  _stgSig = sig;
  if(_stgIO){ _stgIO.disconnect(); _stgIO = null; }
  if(!('IntersectionObserver' in window) ||
     (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches)) return;

  const items = [...container.children].filter(el => el.classList.contains('pcard2'));
  if(!items.length) return;
  items.forEach(el => el.classList.add('stg-pending'));

  _stgIO = new IntersectionObserver(entries => {
    entries.filter(e => e.isIntersecting).forEach((e, i) => {
      const el = e.target;
      el.style.setProperty('--d', Math.min(i, cap) * step + 'ms');
      el.classList.replace('stg-pending', 'stg-in');
      el.addEventListener('animationend', () => {
        el.classList.remove('stg-in');
        el.style.removeProperty('--d');
      }, { once: true });
      _stgIO.unobserve(el);
    });
  }, { threshold: .1, rootMargin: '0px 0px -40px 0px' });

  items.forEach(el => _stgIO.observe(el));
}

function render(){
  const _facetScroll = (document.querySelector('.facet-panel') || {}).scrollTop || 0; // نحافظ على مكان السكرول جوه لوحة التصفية بعد كل إعادة رسم
  syncHeaderRoute();
  syncFabs();
  if(!repAuthed && !guestMode && currentView!=='admin' && currentView!=='products' && currentView!=='portfolio' && currentView!=='ready' && currentView!=='ready-detail' && currentView!=='irrigation-quick'){ app.innerHTML = renderRepLogin(); wire(); return; }
  if(guestMode && !guestRegistered && currentView!=='admin' && currentView!=='products' && currentView!=='portfolio' && currentView!=='ready' && currentView!=='ready-detail' && currentView!=='irrigation-quick'){ app.innerHTML = renderGuestRegister(); wire(); return; }
  if(currentView==='calc') app.innerHTML = renderCalc();
  else if(currentView==='feas') app.innerHTML = renderFeas();
  else if(currentView==='ready') app.innerHTML = renderReadySystems();
  else if(currentView==='ready-detail') app.innerHTML = renderReadySystemDetail(deepLinkReadySystemId);
  else if(currentView==='products') app.innerHTML = renderProducts();
  else if(currentView==='irrigation-quick') app.innerHTML = renderIrrigationQuick();
  else if(currentView==='portfolio') app.innerHTML = renderPortfolio();
  else if(currentView==='admin' && !adminAuthed) app.innerHTML = renderAdminLogin();
  else app.innerHTML = renderAdmin();
  wire();
  { // bottom sheet التصفية (موبايل): قفل سكرول الصفحة + استرجاع سكرول اللوحة
    const _open = typeof facetSheetOpen !== 'undefined' && facetSheetOpen && !!document.querySelector('.catalog-shell.facets-open');
    document.documentElement.classList.toggle('facets-lock', _open);
    if(_open){ const fp = document.querySelector('.facet-panel'); if(fp) fp.scrollTop = _facetScroll; }
    // موبايل: شريط الفئات أفقي، فنوصّل الفئة الحالية لمنتصفه (بس لو الشريط ظاهر في الشاشة، عشان الصفحة ما تقفزش)
    const _nav = document.querySelector('.catalog-nav'), _act = _nav && _nav.querySelector('.catalog-nav-btn.active');
    if(_act && _nav.scrollWidth > _nav.clientWidth){
      const r = _nav.getBoundingClientRect();
      if(r.bottom > 0 && r.top < window.innerHeight) _act.scrollIntoView({ inline:'center', block:'nearest' });
    }
  }
  if(currentView === 'products'){
    staggerIn(
      document.querySelector('.pcard2-grid'),
      ['p', selectedCategoryIdx, productsCurrentPage, productSort, productsPerPage, productViewMode].join('|'),
      productsPerPage === Infinity ? 35 : 50
    );
  } else if(currentView === 'ready'){
    staggerIn(document.querySelector('.pcard2-grid'), ['r', readyViewMode].join('|'));
  }
}

function wire(){
  if(!repAuthed && !guestMode && currentView!=='admin' && currentView!=='products' && currentView!=='portfolio' && currentView!=='ready' && currentView!=='ready-detail' && currentView!=='irrigation-quick'){
    const _gb = document.getElementById('guestModeBtn'); if(_gb) _gb.onclick = ()=>{
      guestMode = true;
      render();
    };
    return;
  }
  if(guestMode && !guestRegistered && currentView!=='admin' && currentView!=='products' && currentView!=='portfolio' && currentView!=='ready' && currentView!=='ready-detail' && currentView!=='irrigation-quick'){
    document.getElementById('guest_register_btn').onclick = ()=>{
      const name = document.getElementById('guest_name').value.trim();
      const phone = document.getElementById('guest_phone').value.trim();
      if(!name || !phone){ alert('من فضلك اكتب اسمك ورقم جوالك'); return; }
      state.client = name; state.clientPhone = phone;
      guestRegistered = true;
      showRepBadge();
      refresh();
    };
    return;
  }
  if(currentView==='admin' && !adminAuthed){

    return;
  }
  if(currentView==='ready'){
    const retryBtn = document.getElementById('retryReadyBtn');
    if(retryBtn) retryBtn.onclick = ()=>{ readySystemsError=null; render(); };
    document.querySelectorAll('[data-readyviewmode]').forEach(b=>b.onclick=()=>{
      readyViewMode = b.dataset.readyviewmode;
      try{ localStorage.setItem('holoul_ready_view', readyViewMode); }catch(e){}
      render();
    });
    const backToProductsBtn = document.getElementById('backToProductsFromReadyBtn');
    if(backToProductsBtn) backToProductsBtn.onclick = ()=>{ window.goToView('products'); };
    document.querySelectorAll('[data-readydetail]').forEach(b=>b.onclick=()=>{
      openReadySystemDetail(+b.dataset.readydetail);
    });
    document.querySelectorAll('[data-readyquote]').forEach(b=>b.onclick=()=>{
      const id = +b.dataset.readyquote;
      const s = (cachedReadySystems||[]).find(x=>x.id===id);
      if(!s) return;
      const msg = `مرحبًا، أرغب في طلب عرض سعر للمنظومة التالية:\n${s.name} — ${fmt(s.priceSar)} ﷼\n\n${companyBrand()} — ${companyShort()}`;
      window.open('https://wa.me/'+companyWaNumber()+'?text='+encodeURIComponent(msg), '_blank');
    });
    return;
  }
  if(currentView==='irrigation-quick'){
    const backBtn = document.getElementById('iqBackToProductsBtn');
    if(backBtn) backBtn.onclick = ()=>{ window.goToView('products'); };
    const hpSel = document.getElementById('iqHpSelect');
    if(hpSel) hpSel.onchange = e=>{ iqHp = +e.target.value; iqQuote=null; refreshIrrigationQuick(); };
    const retryBtn = document.getElementById('iqRetryBtn');
    if(retryBtn) retryBtn.onclick = ()=>{ iqError=null; refreshIrrigationQuick(); };
    const waBtn = document.getElementById('iqWhatsappBtn');
    if(waBtn) waBtn.onclick = ()=>{
      if(!iqQuote) return;
      const msg = `مرحبًا، أرغب في عرض سعر لمحطة تشغيل موتور/غاطس ري بالطاقة الشمسية:\nقدرة الموتور/الغاطس: ${iqHp} حصان\nنوع العرض: توريد خامات فقط\nالسعر التقديري: ${fmt(iqQuote.supplyOnlyTotal)} ﷼ (شامل الضريبة)\n\n${companyBrand()} — ${companyShort()}`;
      window.open('https://wa.me/'+companyWaNumber()+'?text='+encodeURIComponent(msg), '_blank');
    };
    return;
  }
  if(currentView==='products'){
    const retryBtn = document.getElementById('retryProductsBtn');
    if(retryBtn) retryBtn.onclick = ()=>{ productCatalogError=null; render(); };
    document.querySelectorAll('[data-opencat]').forEach(el=>el.onclick=()=>{
      selectedCategoryIdx = +el.dataset.opencat;
      productsNav = 'category';
      resetCategoryFilters();
      render();
    });
    const sidebarAllCatsBtn = document.getElementById('sidebarAllCatsBtn');
    if(sidebarAllCatsBtn) sidebarAllCatsBtn.onclick = ()=>{ productsNav='categories'; selectedCategoryIdx=null; selectedProduct=null; resetCategoryFilters(); render(); };
    const backCatsBtn = document.getElementById('backToCategoriesBtn');
    if(backCatsBtn) backCatsBtn.onclick = ()=>{ productsNav='categories'; selectedCategoryIdx=null; resetCategoryFilters(); render(); };
    document.querySelectorAll('[data-viewmode]').forEach(b=>b.onclick=()=>{
      productViewMode = b.dataset.viewmode;
      try{ localStorage.setItem('holoul_product_view', productViewMode); }catch(e){}
      render();
    });
    document.querySelectorAll('[data-catviewmode]').forEach(b=>b.onclick=()=>{
      categoriesViewMode = b.dataset.catviewmode;
      try{ localStorage.setItem('holoul_categories_view', categoriesViewMode); }catch(e){}
      render();
    });
    const backCatBtn = document.getElementById('backToCategoryBtn');
    if(backCatBtn) backCatBtn.onclick = ()=>{ productsNav='category'; selectedProduct=null; render(); };
    const crumbAllCats = document.getElementById('crumbAllCats');
    if(crumbAllCats) crumbAllCats.onclick = ()=>{ productsNav='categories'; selectedCategoryIdx=null; selectedProduct=null; render(); };
    document.querySelectorAll('[data-viewproduct]').forEach(b=>b.onclick=()=>{
      const [ci,ri] = b.dataset.viewproduct.split(':').map(Number);
      selectedProduct = {catIdx:ci, rowIdx:ri};
      productsNav = 'detail';
      detailTab = 'description';
      render();
    });
    document.querySelectorAll('[data-detailtab]').forEach(b=>b.onclick=()=>{
      detailTab = b.dataset.detailtab;
      render();
    });
    document.querySelectorAll('[data-similar]').forEach(b=>b.onclick=()=>{
      const [ci,ri] = b.dataset.similar.split(':').map(Number);
      selectedProduct = {catIdx:ci, rowIdx:ri};
      detailTab = 'description';
      render();
      window.scrollTo({top:0, behavior:'smooth'});
    });
    const searchInput = document.getElementById('productSearch');
    if(searchInput){
      searchInput.oninput = e=>{
        categorySearchQuery = e.target.value;   // keep state in sync on every keystroke
        productsCurrentPage = 1;
        clearTimeout(_searchRenderT);           // but re-render only once typing pauses
        _searchRenderT = setTimeout(render, 180);
      };
      searchInput.focus();
      const slen = searchInput.value.length;
      searchInput.setSelectionRange(slen, slen);
    }
    const sortSelect = document.getElementById('productSortSelect');
    if(sortSelect) sortSelect.onchange = e=>{ productSort = e.target.value; productsCurrentPage = 1; render(); };
    const perPageSelect = document.getElementById('productsPerPageSelect');
    if(perPageSelect) perPageSelect.onchange = e=>{
      productsPerPage = e.target.value==='all' ? Infinity : +e.target.value;
      productsCurrentPage = 1;
      render();
    };
    document.querySelectorAll('[data-brandfacet]').forEach(cb=>cb.onchange=e=>{
      const v = cb.dataset.brandfacet;
      if(e.target.checked) productBrandFilter.add(v); else productBrandFilter.delete(v);
      productsCurrentPage = 1;
      render();
    });
    document.querySelectorAll('[data-specfacet]').forEach(cb=>cb.onchange=e=>{
      const v = cb.dataset.specfacet;
      if(e.target.checked) productSpecFilter.add(v); else productSpecFilter.delete(v);
      productsCurrentPage = 1;
      render();
    });
    document.querySelectorAll('[data-clearchip]').forEach(chip=>chip.onclick=()=>{
      const kind = chip.dataset.clearchip, val = chip.dataset.chipvalue;
      if(kind==='search') categorySearchQuery = '';
      else if(kind==='brand') productBrandFilter.delete(val);
      else if(kind==='spec') productSpecFilter.delete(val);
      productsCurrentPage = 1;
      render();
    });
    ['clearCategoryFiltersBtn','clearCategoryFiltersBtn2'].forEach(id=>{
      const el = document.getElementById(id);
      if(el) el.onclick = ()=>{ resetCategoryFilters(); hideUnavailableProducts=false; render(); };
    });
    document.querySelectorAll('[data-pgpage]').forEach(b=>b.onclick=()=>{
      productsCurrentPage = +b.dataset.pgpage;
      render();
      window.scrollTo({top:0, behavior:'smooth'});
    });
    const pgPrevBtn = document.getElementById('pgPrevBtn');
    if(pgPrevBtn) pgPrevBtn.onclick = ()=>{ productsCurrentPage = Math.max(1, productsCurrentPage-1); render(); window.scrollTo({top:0, behavior:'smooth'}); };
    const pgNextBtn = document.getElementById('pgNextBtn');
    if(pgNextBtn) pgNextBtn.onclick = ()=>{ productsCurrentPage = productsCurrentPage+1; render(); window.scrollTo({top:0, behavior:'smooth'}); };
    document.querySelectorAll('[data-requestquote]').forEach(b=>b.onclick=()=>{
      const [ci,ri] = b.dataset.requestquote.split(':').map(Number);
      const cat = buildCatalogWithPanels(cachedProductCatalog || [])[ci];
      const row = cat && cat.rows[ri];
      if(!row) return;
      const msg = `مرحبًا، أرغب في طلب عرض سعر للمنتج التالي:\n${row[0]} (${cat.category})\n\n${companyBrand()} — ${companyShort()}`;
      window.open('https://wa.me/'+companyWaNumber()+'?text='+encodeURIComponent(msg), '_blank');
    });
    document.querySelectorAll('[data-carttoggle]').forEach(cb=>cb.onchange=()=>{
      const [ci,ri] = cb.dataset.carttoggle.split(':').map(Number);
      const cat = buildCatalogWithPanels(cachedProductCatalog || [])[ci];
      if(!cat) return;
      cartToggle(cat, ci, ri);
      render();
    });
    const cartBarToggleBtn = document.getElementById('cartBarToggleBtn');
    if(cartBarToggleBtn) cartBarToggleBtn.onclick = ()=>{ cartPanelOpen = !cartPanelOpen; render(); };
    const cartPanelCloseBtn = document.getElementById('cartPanelCloseBtn');
    if(cartPanelCloseBtn) cartPanelCloseBtn.onclick = ()=>{ cartPanelOpen = false; render(); };
    document.querySelectorAll('[data-cartremove]').forEach(b=>b.onclick=()=>{
      productCart.splice(+b.dataset.cartremove, 1);
      if(!productCart.length) cartPanelOpen = false;
      render();
    });
    document.querySelectorAll('[data-cartqtyinc]').forEach(b=>b.onclick=()=>{
      const idx = +b.dataset.cartqtyinc;
      if(productCart[idx]) cartSetQty(idx, (productCart[idx].qty||1) + 1);
      render();
    });
    document.querySelectorAll('[data-cartqtydec]').forEach(b=>b.onclick=()=>{
      const idx = +b.dataset.cartqtydec;
      if(productCart[idx]) cartSetQty(idx, (productCart[idx].qty||1) - 1);
      render();
    });
    document.querySelectorAll('[data-cartqtyinput]').forEach(inp=>inp.onchange=()=>{
      const idx = +inp.dataset.cartqtyinput;
      cartSetQty(idx, inp.value);
      render();
    });
    const cartClearBtn = document.getElementById('cartClearBtn');
    if(cartClearBtn) cartClearBtn.onclick = ()=>{ productCart = []; cartPanelOpen = false; cartResetQuoteMeta(); render(); };
    const cartPrepareQuoteBtn = document.getElementById('cartPrepareQuoteBtn');
    if(cartPrepareQuoteBtn) cartPrepareQuoteBtn.onclick = ()=>{
      if(!repAuthed){ alert('تجهيز عرض سعر رسمي متاح للمناديب المسجّلين دخولهم فقط.'); return; }
      cartQuoteView = true; cartPanelOpen = false;
      render();
      window.scrollTo({top:0, behavior:'smooth'});
    };
    const cartQuoteBackBtn = document.getElementById('cartQuoteBackBtn');
    if(cartQuoteBackBtn) cartQuoteBackBtn.onclick = ()=>{ cartQuoteView = false; render(); };
    const cartQuoteClientName = document.getElementById('cartQuoteClientName');
    if(cartQuoteClientName) cartQuoteClientName.oninput = e=>{ cartClientName = e.target.value; refreshCartRefLines(); };
    const cartQuoteClientPhone = document.getElementById('cartQuoteClientPhone');
    if(cartQuoteClientPhone) cartQuoteClientPhone.oninput = e=>{ cartClientPhone = e.target.value; refreshCartRefLines(); cartDebouncedLookupPrev(); };
    document.querySelectorAll('[data-cxon]').forEach(c=>c.onchange = ()=>{ cartExtrasSel[c.dataset.cxon].on = c.checked; render(); });
    document.querySelectorAll('[data-cxqty]').forEach(i=>i.onchange = ()=>{ cartExtrasSel[i.dataset.cxqty].qty = (i.value === '' ? null : Math.max(0, +i.value || 0)); render(); });
    document.querySelectorAll('[data-cxprice]').forEach(i=>i.onchange = ()=>{ cartExtrasSel[i.dataset.cxprice].price = (i.value === '' ? null : Math.max(0, +i.value || 0)); render(); });
    const cxRetry = document.getElementById('cartExtrasRetryBtn');
    if(cxRetry) cxRetry.onclick = ()=>{ cartExtrasError = ''; cartExtrasCfg = null; render(); };
    const cartUnlockDiscountBtn = document.getElementById('cartUnlockDiscountBtn');
    if(cartUnlockDiscountBtn) cartUnlockDiscountBtn.onclick = ()=>adminPasswordGate(async()=>{ discountUnlocked = true; await loadCartAdminInfo(); render(); });
    const applyCartSpecial = async ()=>{
      const el = document.getElementById('cartSpecialAmtInput'); if(!el) return;
      let v = +el.value || 0;
      const info = await loadCartAdminInfo();
      if(v > 0){
        if(!info){ alert('تعذّر التحقق من حد التكلفة — حاول مرة أخرى.'); return; }
        const max = info.limits.maxDiscount;
        if(v > max){ v = max; alert('الخصم اتخفّض للحد المسموح (' + fmt(max) + ' ر.س) عشان السعر ما ينزلش تحت التكلفة.'); }
      }
      cartSpecialAmt = v; await loadCartAdminInfo(); render();
    };
    if(currentView==='products' && cartQuoteView) wireAdminInfo(async()=>{ await loadCartAdminInfo(); render(); });
    const cartSpecialAmtBtn = document.getElementById('cartSpecialAmtBtn');
    if(cartSpecialAmtBtn) cartSpecialAmtBtn.onclick = applyCartSpecial;
    const cartDiscNote = document.getElementById('cartDiscNoteInput');
    if(cartDiscNote) cartDiscNote.onchange = ()=>{ cartDiscountNote = cartDiscNote.value.trim(); render(); };
    const cartSpecialAmtInput = document.getElementById('cartSpecialAmtInput');
    if(cartSpecialAmtInput) cartSpecialAmtInput.onkeydown = e=>{ if(e.key === 'Enter') applyCartSpecial(); };
    const cartModeDetailedBtn = document.getElementById('cartModeDetailedBtn');
    if(cartModeDetailedBtn) cartModeDetailedBtn.onclick = ()=>{ cartDisplayMode = 'detailed'; render(); };
    const cartModeSummaryBtn = document.getElementById('cartModeSummaryBtn');
    if(cartModeSummaryBtn) cartModeSummaryBtn.onclick = ()=>{ cartDisplayMode = 'summary'; render(); };
    if(document.getElementById('cartPrevBox')){
      bindCartPrevBox();
      if(!cartPrevMatches.length && String(cartClientPhone||'').replace(/\D/g,'').length>=5) cartLookupPrev();
    }
    const cartRequestQuoteBtn = document.getElementById('cartRequestQuoteBtn');
    if(cartRequestQuoteBtn) cartRequestQuoteBtn.onclick = ()=>{
      const { subtotal, vat, total } = cartTotals();
      const lines = productCart.map((c,i)=>`${i+1}. ${c.name} (${c.category}) — الكمية: ${c.qty} × ${c.price} ﷼ = ${(c.price*c.qty).toLocaleString('en-US')} ﷼`).join('\n');
      const msg = `مرحبًا، أرغب في طلب عرض سعر للمنتجات التالية:\n\n${lines}\n\nالإجمالي بدون ضريبة: ${subtotal.toLocaleString('en-US',{maximumFractionDigits:2})} ﷼\nضريبة القيمة المضافة (15%): ${vat.toLocaleString('en-US',{maximumFractionDigits:2})} ﷼\nالإجمالي شامل الضريبة: ${total.toLocaleString('en-US',{maximumFractionDigits:2})} ﷼\n\n${companyBrand()} — ${companyShort()}`;
      window.open('https://wa.me/'+companyWaNumber()+'?text='+encodeURIComponent(msg), '_blank');
    };
    const globalSearchInput = document.getElementById('productGlobalSearch');
    if(globalSearchInput){
      globalSearchInput.oninput = e=>{ productsGlobalSearch = e.target.value; render(); };
      globalSearchInput.focus();
      const len = globalSearchInput.value.length;
      globalSearchInput.setSelectionRange(len, len);
    }
    const hideUnavailToggle = document.getElementById('hideUnavailableToggle');
    if(hideUnavailToggle) hideUnavailToggle.onchange = e=>{ hideUnavailableProducts = e.target.checked; render(); };
    // موبايل: فتح/قفل لوحة التصفية (bottom sheet)
    document.querySelectorAll('[data-openfacets]').forEach(b=>b.onclick=()=>{ facetSheetOpen = true; render(); });
    document.querySelectorAll('[data-closefacets]').forEach(b=>b.onclick=()=>{ facetSheetOpen = false; render(); });
    // مشاركة المنتج: أيقونة (قائمة المشاركة الأصلية على الجوال، أو نسخ الرابط على الكمبيوتر) + زر واتساب
    const shareInfo = (el)=>{
      const d = el.dataset;
      const url = `${window.location.origin}${window.location.pathname}?product=${d.shareproduct}`;
      const title = [d.sharebrand, d.sharename].filter(Boolean).join(' ');
      const text = title + (d.shareprice ? ` — ${d.shareprice} ﷼ (بدون ضريبة)` : '');
      return { url, title, text };
    };
    const shareBtn = document.getElementById('shareProductLinkBtn');
    if(shareBtn) shareBtn.onclick = async ()=>{
      const { url, title, text } = shareInfo(shareBtn);
      if(navigator.share && window.matchMedia && window.matchMedia('(pointer:coarse)').matches){
        try{ await navigator.share({ title, text, url }); return; }catch(e){ if(e && e.name==='AbortError') return; }
      }
      try{ await navigator.clipboard.writeText(url); shareBtn.dataset.ico = shareBtn.dataset.ico || shareBtn.innerHTML; shareBtn.textContent = '✓'; shareBtn.title = 'تم نسخ الرابط'; }
      catch(e){ window.prompt('انسخ رابط المنتج:', url); }
      setTimeout(()=>{ if(shareBtn.dataset.ico) shareBtn.innerHTML = shareBtn.dataset.ico; shareBtn.title = 'مشاركة المنتج'; }, 2000);
    };
    const waBtn = document.getElementById('shareWhatsappBtn');
    if(waBtn) waBtn.onclick = ()=>{
      const { url, text } = shareInfo(waBtn);
      window.open('https://wa.me/?text=' + encodeURIComponent(text + '\n' + url), '_blank', 'noopener');
    };
    return;
  }
  if(currentView==='portfolio'){
    const retryPfBtn = document.getElementById('retryPortfolioBtn');
    if(retryPfBtn) retryPfBtn.onclick = ()=>{ portfolioError=null; render(); };
    return;
  }
  if(currentView==='calc'){
    document.querySelectorAll('[data-calcsys]').forEach(b=>b.onclick=()=>{
      state.calcSystem = b.dataset.calcsys;
      if(state.calcSystem==='offgrid' && !cachedOffgridQuote && !offgridLoading) refreshOffgrid();
      if(state.calcSystem==='ongrid' && !cachedOngridQuote && !ongridLoading) refreshOngrid();
      render();
    });
  }
  if(currentView==='calc' && state.calcSystem==='offgrid'){
    wireOffgridCalc();
    return;
  }
  if(currentView==='calc' && state.calcSystem==='ongrid'){
    wireOngridCalc();
    return;
  }
  if(currentView==='calc' && !currentQuote() && !document.getElementById('in_hp')){
    const retryBtn = document.getElementById('retryLoad');
    if(retryBtn) retryBtn.onclick = ()=>refresh();
    return;
  }
  if(currentView==='calc'){
    document.getElementById('in_client').oninput = e=>{state.client=e.target.value; const el=document.getElementById('bannerName'); if(el) el.textContent=state.client||'—'; debouncedUpdatePrevLeadBox();};
    document.getElementById('in_phone').oninput = e=>{state.clientPhone=e.target.value; const el=document.getElementById('bannerPhone'); if(el) el.textContent=state.clientPhone||'—'; debouncedUpdatePrevLeadBox();};
    updatePrevLeadBox();
    const confirmHp = ()=>{ const v = +document.getElementById('in_hp').value; state.hp = v > 0 ? v : null; scheduleRefresh(); };
    document.getElementById('hp_confirm').onclick = confirmHp;
    document.getElementById('in_hp').onkeydown = e=>{ if(e.key==='Enter') confirmHp(); };
    document.getElementById('in_panel').onchange = e=>{state.panelIdx=+e.target.value; scheduleRefresh();};
    const cmpBtn = document.getElementById('cmp_open'); if(cmpBtn) cmpBtn.onclick = ()=>openPanelCompare();
    const redo = document.getElementById('upsizeRedo'); if(redo) redo.onclick = ()=>{ setUpsizeDecision(true); scheduleRefresh(0); };
    const confirmAdv = ()=>{
      state.panelsPerStringAdjust = +document.getElementById('in_pps').value || 0;
      state.stringsAdjust = +document.getElementById('in_str').value || 0;
      state.inverterPowerIncrease = +document.getElementById('in_invinc').value || 0;
      scheduleRefresh();
    };
    document.getElementById('adv_confirm').onclick = confirmAdv;
    ['in_pps','in_str','in_invinc'].forEach(id=>{
      document.getElementById(id).onkeydown = e=>{ if(e.key==='Enter') confirmAdv(); };
    });
    const discSel = document.getElementById('in_discount');
    if(discSel) discSel.onchange = e=>{ state.discountOverrideIdx=+e.target.value; clearDiscountOverride(); scheduleRefresh(); };
    const confirmSpecialDiscount = ()=>{
      const el = document.getElementById('in_specialdiscount');
      if(!el) return;
      const pctEl = document.getElementById('in_specialpct');
      const mode = el.dataset.src;
      if(!mode) return;   // ما اتعدلش حاجة
      const raw = (mode === 'pct' ? pctEl : el).value;
      if(raw === ''){ clearDiscountOverride(); scheduleRefresh(); return; }
      let v = +raw || 0;
      const max = maxTotalDiscountOf(adminFinancials);
      if(max && v > max[mode]){ alert(`أقصى إجمالي خصم متاح ${max.amt.toLocaleString('en-US')} ﷼ (${max.pct}%) — أقل ربح ${MIN_MARGIN_PCT}%.`); v = max[mode]; }
      clearDiscountOverride();
      state.totalDiscount = { mode, v };
      scheduleRefresh();
    };
    const discNote = document.getElementById('in_discnote');
    if(discNote) discNote.onchange = ()=>{ state.discountNote = discNote.value.trim(); scheduleRefresh(); };
    const specBtn = document.getElementById('specialdiscount_confirm');
    if(specBtn) specBtn.onclick = confirmSpecialDiscount;
    const specInput = document.getElementById('in_specialdiscount');
    if(specInput) specInput.onkeydown = e=>{ if(e.key==='Enter') confirmSpecialDiscount(); };
    const pctInput = document.getElementById('in_specialpct');
    if(pctInput) pctInput.onkeydown = specInput.onkeydown;
    if(specInput) specInput.oninput = ()=>syncDiscountFields('amt');
    if(pctInput) pctInput.oninput = ()=>syncDiscountFields('pct');
    const unlockBtn = document.getElementById('unlockDiscount');
    if(unlockBtn) unlockBtn.onclick = ()=>adminPasswordGate(()=>{ discountUnlocked=true; scheduleRefresh(); });
    document.querySelectorAll('[data-tgl]').forEach(c=>c.onchange=()=>{state.toggles[c.dataset.tgl]=c.checked; scheduleRefresh();});
    document.querySelectorAll('[data-preset]').forEach(b=>b.onclick=()=>{
      if(b.dataset.preset==='materials'){
        state.toggles = {panel:true, inverter:true, ip65:false, combiner:true, cables:true, mc4:true,
                          structure:false, concrete:false, earth:false, reactor:false, civilworks:false, elecworks:false, supply:false};
      } else {
        state.toggles = {panel:true, inverter:true, ip65:true, combiner:true, cables:true, mc4:true,
                          structure:true, concrete:true, earth:false, reactor:false, civilworks:true, elecworks:true, supply:true};
      }
      scheduleRefresh();
    });
    wireAdminInfo(()=>scheduleRefresh());
  }
  if(currentView==='feas'){
    const map = {f_psh:'psh',f_deg:'panelDegradationPct',f_gridp:'gridPrice',f_gride:'gridEscalationPct',
                 f_dp:'dieselPrice',f_dc:'dieselConsumptionPerKWh',f_de:'dieselEscalationPct',f_om:'solarOMPctOfCapex'};
    Object.keys(map).forEach(id=>{
      const el=document.getElementById(id);
      if(el) el.oninput = ()=>{ feasOverrides[map[id]] = +el.value; render(); };
    });
  }
  if(currentView==='admin'){
    function admSyncNav(openSec){
      admNavExpanded = openSec;
      document.querySelectorAll('.admin-nav-btn').forEach(b=>{
        b.classList.toggle('active', b.dataset.admsec===currentAdminSection);
        if(b.hasAttribute('aria-expanded')) b.setAttribute('aria-expanded', String(b.dataset.admsec===openSec));
      });
      document.querySelectorAll('.admin-subnav').forEach(n=>n.classList.toggle('open', n.dataset.subfor===openSec));
      const path = document.getElementById('admNavCurrent'); if(path) path.textContent = admNavPath();
    }
    function admCloseMobileNav(){
      admNavMobileOpen = false;
      const side = document.querySelector('.admin-sidebar'); if(side) side.classList.remove('open');
      const tg = document.getElementById('admNavToggle'); if(tg) tg.setAttribute('aria-expanded','false');
    }
    function goToAdminSection(id, noScroll){
      if(id === 'leads'){ window.location.href = 'crm.html'; return; }
      currentAdminSection = id;
      admSyncNav(id);
      document.querySelectorAll('.admsec').forEach(s=>s.classList.toggle('active', s.dataset.admsec===id));
      const t = document.getElementById('admTopbarTitle'); if(t) t.textContent = admSectionTitle(id) || id;
      if(id === 'company') loadCompanyAdmin();
      if(!noScroll){ const main = document.querySelector('.admin-main'); if(main) main.scrollIntoView({behavior:'smooth', block:'start'}); }
    }
    const admNavToggle = document.getElementById('admNavToggle');
    if(admNavToggle) admNavToggle.onclick = ()=>{
      const open = document.querySelector('.admin-sidebar').classList.toggle('open');
      admNavMobileOpen = open;
      admNavToggle.setAttribute('aria-expanded', String(open));
    };
    document.querySelectorAll('.admin-nav-btn').forEach(b=>{ b.onclick = ()=>{
      const id = b.dataset.admsec;
      if(!admSubItems(id).length){ admCloseMobileNav(); goToAdminSection(id); return; }
      // قسم له صفحات فرعية: يفتح/يقفل قايمته، وعلى الموبايل تفضل القايمة مفتوحة لحد ما يختار صفحة
      const isOpen = b.getAttribute('aria-expanded') === 'true';
      if(id !== currentAdminSection) goToAdminSection(id, true);
      else admSyncNav(isOpen ? null : id);
    }; });
    document.querySelectorAll('[data-admsec-jump]').forEach(b=>{ b.onclick = ()=>{ if(b.dataset.admsubJump){ currentAdminSubSection[b.dataset.admsecJump] = b.dataset.admsubJump; render(); } goToAdminSection(b.dataset.admsecJump); }; });
    document.querySelectorAll('.admsub-nav-btn').forEach(b=>{
      b.onclick = ()=>{
        const parent = b.dataset.admsubparent, sub = b.dataset.admsub;
        currentAdminSubSection[parent] = sub;
        if(parent === 'products' && sub === 'items' && typeof prodAdmMount === 'function') prodAdmMount();
        document.querySelectorAll(`.admsub-nav-btn[data-admsubparent="${parent}"]`).forEach(x=>x.classList.toggle('active', x.dataset.admsub===sub));
        document.querySelectorAll(`.admsec[data-admsec="${parent}"] .admsubsec`).forEach(x=>x.classList.toggle('active', x.dataset.admsub===sub));
        admCloseMobileNav();
        goToAdminSection(parent);
      };
    });
    wireCompanySection();
    if(typeof prodAdmMount === 'function') prodAdmMount();
    const admLogoutSide = document.getElementById('adm_logout_side');
    if(admLogoutSide) admLogoutSide.onclick = ()=>document.getElementById('adm_logout').click();
    const admSaveTop = document.getElementById('admSaveTop');
    if(admSaveTop) admSaveTop.onclick = ()=>document.getElementById('admSave').click();

    // --- الخصومات (discounts) section ---
    const discCategoryEl = document.getElementById('disc_category');
    if(discCategoryEl){
      discCategoryEl.onchange = ()=>{
        discountFormState.category = discCategoryEl.value;
        discountFormState.brand = '';
        discountFormState.editKey = null;
        render();
      };
      document.getElementById('disc_brand').onchange = (e)=>{ discountFormState.brand = e.target.value; };
      const cancelBtn = document.getElementById('disc_cancel_edit');
      if(cancelBtn) cancelBtn.onclick = ()=>{
        discountFormState = { category: discCategoryEl.value, brand:'', supplierDiscountPct:0, sellDiscountPct:0, promoDiscountPct:0, promoActive:false, editKey:null };
        render();
      };
      document.getElementById('disc_save_btn').onclick = ()=>{
        const category = document.getElementById('disc_category').value;
        const brand = document.getElementById('disc_brand').value;
        const supplierDiscountPct = +document.getElementById('disc_supplier').value || 0;
        const sellDiscountPct = +document.getElementById('disc_sell').value || 0;
        const promoDiscountPct = +document.getElementById('disc_promo').value || 0;
        const promoActive = document.getElementById('disc_promo_active').checked;
        if(!category || !brand){ alert('اختار الفئة والماركة أولًا'); return; }
        if(sellDiscountPct > supplierDiscountPct){
          alert('خصم البيع لازم يكون أقل من أو يساوي خصم المورد (عشان الشركة متبيعش بخسارة)'); return;
        }
        adminConfig.discounts = adminConfig.discounts || [];
        const existingIdx = adminConfig.discounts.findIndex(d=>d.category===category && d.brand===brand);
        const row = { category, brand, supplierDiscountPct, sellDiscountPct, promoDiscountPct, promoActive };
        if(existingIdx > -1) adminConfig.discounts[existingIdx] = row; else adminConfig.discounts.push(row);
        discountFormState = { category, brand:'', supplierDiscountPct:0, sellDiscountPct:0, promoDiscountPct:0, promoActive:false, editKey:null };
        callEngine('update-config', { adminToken: adminTokenMem, config: adminConfig }).then(()=>{
          alert('تم حفظ الخصم ✔'); render();
        }).catch(err=>alert('تعذر الحفظ: '+err.message));
      };
      document.querySelectorAll('[data-disc-edit]').forEach(b=>b.onclick=()=>{
        const d = adminConfig.discounts[+b.dataset.discEdit];
        if(!d) return;
        discountFormState = { category: d.category, brand: d.brand, supplierDiscountPct: d.supplierDiscountPct||0, sellDiscountPct: d.sellDiscountPct||0, promoDiscountPct: d.promoDiscountPct||0, promoActive: !!d.promoActive, editKey: d.category+'|'+d.brand };
        render();
      });
      document.querySelectorAll('[data-disc-del]').forEach(b=>b.onclick=()=>{
        const idx = +b.dataset.discDel;
        const d = adminConfig.discounts[idx]; if(!d) return;
        if(!confirm(`متأكد من حذف خصم (${d.category} / ${d.brand})؟`)) return;
        adminConfig.discounts.splice(idx,1);
        callEngine('update-config', { adminToken: adminTokenMem, config: adminConfig }).then(()=>{ render(); }).catch(err=>alert('تعذر الحذف: '+err.message));
      });
      document.querySelectorAll('[data-disc-clearpromo]').forEach(b=>b.onclick=()=>{
        const idx = +b.dataset.discClearpromo;
        const d = adminConfig.discounts[idx]; if(!d) return;
        d.promoActive = false;
        callEngine('update-config', { adminToken: adminTokenMem, config: adminConfig }).then(()=>{ render(); }).catch(err=>alert('تعذر الحفظ: '+err.message));
      });
    }

    pfHarvest = harvestAdminInputs; // لمسودات البورتفوليو لما تخلص تحميل
    function harvestAdminInputs(){
      document.querySelectorAll('[data-p]').forEach(inp=>{
        const i=+inp.dataset.p, f=inp.dataset.f;
        adminConfig.panels[i][f] = (f==='brand') ? inp.value : +inp.value;
      });
      document.querySelectorAll('[data-pvis]').forEach(inp=>{
        adminConfig.panels[+inp.dataset.pvis].visible = inp.checked;
      });
      const defPanelRadio = document.querySelector('[data-defpanel]:checked');
      if(defPanelRadio){
        const p = adminConfig.panels[+defPanelRadio.dataset.defpanel];
        if(p) adminConfig.defaultPanelKey = `${p.brand}|${p.power}`;
      }
      delete adminConfig.inverters;
      delete adminConfig.inverterBrands;
      delete adminConfig.defaultInverterBrand;
      document.querySelectorAll('[data-pcat]').forEach(inp=>{
        adminConfig.productCatalog[+inp.dataset.pcat].category = inp.value;
      });
      document.querySelectorAll('[data-pinfo]').forEach(inp=>{
        adminConfig.productCatalog[+inp.dataset.pinfo].categoryInfo = inp.value;
      });
      document.querySelectorAll('[data-pcol]').forEach(inp=>{
        const [ci,coli] = inp.dataset.pcol.split(':').map(Number);
        adminConfig.productCatalog[ci].columns[coli] = inp.value;
      });
      document.querySelectorAll('[data-pcell]').forEach(inp=>{
        const [ci,ri,coli] = inp.dataset.pcell.split(':').map(Number);
        adminConfig.productCatalog[ci].rows[ri][coli] = inp.value;
      });
      catSyncInclPrices(); // السعر شامل الضريبة = السعر قبل الضريبة × (1 + نسبة الضريبة) — دايمًا محسوب، مش مُدخل
      document.querySelectorAll('[data-pavail]').forEach(inp=>{
        const [ci,ri] = inp.dataset.pavail.split(':').map(Number);
        const cat = adminConfig.productCatalog[ci];
        cat.productDetails = cat.productDetails || {};
        cat.productDetails[ri] = { ...(cat.productDetails[ri]||{}), available: inp.checked };
      });
      document.querySelectorAll('[data-d]').forEach(inp=>{
        const i=+inp.dataset.d, f=inp.dataset.f;
        adminConfig.discountTiers[i][f] = (f==='label') ? inp.value : +inp.value;
      });
      if(adminConfig.portfolio){
        const pf = adminConfig.portfolio;
        const heroTitleEl = document.getElementById('pf_hero_title');
        if(heroTitleEl){
          pf.hero = pf.hero || {};
          pf.hero.title = heroTitleEl.value;
          pf.hero.description = document.getElementById('pf_hero_desc').value;
          pf.panelTitle = document.getElementById('pf_panel_title').value;
          pf.panelNote = document.getElementById('pf_panel_note').value;
          pf.projectsTitle = document.getElementById('pf_proj_title').value;
          pf.projectsTag = document.getElementById('pf_proj_tag').value;
        }
        document.querySelectorAll('[data-pfkpi]').forEach(inp=>{
          const i=+inp.dataset.pfkpi; pf.kpis[i][inp.dataset.f] = inp.value;
        });
        document.querySelectorAll('[data-pftl]').forEach(inp=>{
          const i=+inp.dataset.pftl; pf.timeline[i][inp.dataset.f] = inp.value;
        });
        document.querySelectorAll('[data-pfcap]').forEach(inp=>{
          const i=+inp.dataset.pfcap; pf.capabilitySteps[i][inp.dataset.f] = inp.value;
        });
        document.querySelectorAll('[data-pfproj]').forEach(inp=>{
          const i=+inp.dataset.pfproj, f=inp.dataset.f;
          pf.projects[i][f] = (f==='tags') ? inp.value.split(',').map(s=>s.trim()).filter(Boolean) : inp.value;
        });
        document.querySelectorAll('[data-pfpub]').forEach(c=>{ pf.projects[+c.dataset.pfpub].published = c.checked; });
        document.querySelectorAll('[data-pfroi]').forEach(inp=>{
          const i=+inp.dataset.pfroi; pf.roiCases[i][inp.dataset.f] = inp.value;
        });
        document.querySelectorAll('[data-pfpartner]').forEach(inp=>{
          const i=+inp.dataset.pfpartner; pf.partners[i][inp.dataset.f] = inp.value;
        });
      }
      const num = id => { const el=document.getElementById(id); return el ? +el.value : undefined; };
      const setIfNum = (key,id) => { const v=num(id); if(v!==undefined && !isNaN(v)) adminConfig[key]=v; };
      setIfNum('hpCapacityRatio','a_hpratio');
      setIfNum('vat','a_vat');
      setIfNum('panelMarginPerWatt','a_panelmargin');
      setIfNum('cableHighMultiplier','a_cablehigh');
      setIfNum('cableLowMultiplier','a_cablelow');
      setIfNum('cableMarkup','a_cablemarkup');
      setIfNum('flexTubePerUnit','a_flex');
      setIfNum('combinerHeadroom','a_combheadroom');
      setIfNum('combinerMinSpareStrings','a_combspare');
      setIfNum('structurePriceFixed','a_stfix');
      setIfNum('structurePriceRotational','a_strot');
      setIfNum('concretePerUnit','a_conc');
      setIfNum('earthingPerUnit','a_earth');
      setIfNum('steelPanelPerHP','a_steel');
      setIfNum('mechInstallPerPanel','a_mechinst');
      setIfNum('elecInstallPerPanel','a_elecinst');
      setIfNum('transportPerTrip','a_trans');
      setIfNum('transportMinimum','a_transmin');
      setIfNum('defaultDiscountIdx','a_defdisc');
      const numOG = id => { const el=document.getElementById(id); return el ? +el.value : undefined; };
      const setOG = (key,id) => { const v=numOG(id); if(v!==undefined && !isNaN(v)) adminConfig.offgrid[key]=v; };
      setOG('sunHours','a_og_sun'); setOG('systemEfficiency','a_og_eff'); setOG('batteryDoD','a_og_dod');
      setOG('defaultAutonomyDays','a_og_autonomy');
      setOG('structurePerPanelCost','a_og_strcost'); setOG('structurePerPanelSell','a_og_strsell');
      setOG('cablingFixedCost','a_og_cabcost'); setOG('cablingFixedSell','a_og_cabsell');
      setOG('installPerKwCost','a_og_instcost'); setOG('installPerKwSell','a_og_instsell');
      // التركيب المدني/الكهربائي/النقل لعروض السلة
      { const cxs = adminConfig.offgrid.cartExtras = adminConfig.offgrid.cartExtras || {};
        ['civil','elec','transport'].forEach(k=>{
          const pEl = document.getElementById('a_cx_'+k+'_price'); if(!pEl) return; // الكارت مش مرسوم
          const c = cxs[k] = cxs[k] || {};
          const pv = +pEl.value; if(!isNaN(pv)) c.price = Math.max(0, pv);
          c.mode = document.getElementById('a_cx_'+k+'_mode').value === 'fixed' ? 'fixed' : 'variable';
          c.repEdit = document.getElementById('a_cx_'+k+'_edit').value === '1';
          const uEl = document.getElementById('a_cx_'+k+'_unit'); if(uEl) c.unit = (uEl.value === 'kw' ? 'kw' : 'panel');
        });
        if(cxs.transport){
          cxs.transport.unit = 'trip';
          const mEl = document.getElementById('a_cx_transport_min'); if(mEl && !isNaN(+mEl.value)) cxs.transport.minimum = Math.max(0, +mEl.value);
          const kEl = document.getElementById('a_cx_transport_kwpertrip'); if(kEl && +kEl.value > 0) cxs.transport.kwPerTrip = +kEl.value;
        }
      }
      if(!adminConfig.offgrid.appliancePresets || !adminConfig.offgrid.appliancePresets.length){
        adminConfig.offgrid.appliancePresets = OFFGRID_APPLIANCE_PRESETS.map(p=>({...p}));
      }
      document.querySelectorAll('[data-oga]').forEach(inp=>{
        const i=+inp.dataset.oga, f=inp.dataset.af;
        adminConfig.offgrid.appliancePresets[i][f] = (f==='name') ? inp.value : (+inp.value||0);
      });
      const setNG = (key,id) => { const v=numOG(id); if(v!==undefined && !isNaN(v)) adminConfig.ongrid[key]=v; };
      setNG('sunHours','a_ng_sun'); setNG('performanceRatio','a_ng_pr'); setNG('tariffRate','a_ng_tariff');
      setNG('inverterMarkupPct','a_ng_invmarkup');
      setNG('structurePerPanelCost','a_ng_strcost'); setNG('structurePerPanelSell','a_ng_strsell');
      setNG('cablingFixedCost','a_ng_cabcost'); setNG('cablingFixedSell','a_ng_cabsell');
      setNG('netMeteringFeeCost','a_ng_netcost'); setNG('netMeteringFeeSell','a_ng_netsell');
      setNG('installPerKwCost','a_ng_instcost'); setNG('installPerKwSell','a_ng_instsell');
      document.querySelectorAll('[data-readysys]').forEach(inp=>{
        const i=+inp.dataset.readysys, f=inp.dataset.rf;
        const sys = adminConfig.readyOffgridSystems[i];
        if(!sys) return;
        if(f==='priceSar' || f==='panelCount' || f==='batteryCount') sys[f] = +inp.value || 0;
        else if(f==='inverterModel') sys[f] = inp.value || null;
        else sys[f] = inp.value;
      });
      // دراسة الجدوى: الخانة الفاضية أو السالبة بتسيب القيمة القديمة
      document.querySelectorAll('[data-feas]').forEach(inp=>{
        const v = +inp.value;
        if(adminConfig.feas && inp.value.trim()!=='' && isFinite(v) && v>=0) adminConfig.feas[inp.dataset.feas] = v;
      });
      const webhookEl = document.getElementById('a_webhook');
      if(webhookEl) adminConfig.leadsWebhookUrl = webhookEl.value.trim();
    }

    document.querySelectorAll('[data-recompute-readysys]').forEach(btn=>{
      btn.onclick = async ()=>{
        const i = +btn.dataset.recomputeReadysys;
        harvestAdminInputs();
        const sys = adminConfig.readyOffgridSystems[i];
        const noteEl = document.getElementById(`readysys-recompute-note-${i}`);
        btn.disabled = true; if(noteEl) noteEl.textContent = 'جارِ الحساب...';
        try{
          const res = await callEngine('recompute-ready-system-price', {
            adminToken: adminTokenMem,
            input: { panelCount: sys.panelCount, panelIdx: readyDefaultPanelIdx() >= 0 ? readyDefaultPanelIdx() : undefined, inverterModel: sys.inverterModel, batteryModel: sys.batteryModel, batteryCount: sys.batteryCount },
          });
          if(res.error){ if(noteEl) noteEl.textContent = 'خطأ: '+res.error; }
          else{
            sys.priceSar = res.priceSar;
            const dpIdx = readyDefaultPanelIdx();
            if(dpIdx >= 0){
              const dp = adminConfig.panels[dpIdx];
              sys.panelBrand = dp.brand; sys.panelPowerW = +dp.power;
              sys.designPowerW = (+sys.panelCount||0) * (+dp.power);
              sys.pricedAt = new Date().toISOString();
            }
            const priceInput = document.querySelector(`input[data-readysys="${i}"][data-rf="priceSar"]`);
            if(priceInput) priceInput.value = res.priceSar;
            if(noteEl) noteEl.textContent = `تم — السعر الجديد ${fmt(res.priceSar)} ﷼ (لسه لازم تضغط "حفظ التعديلات" عشان يتفعّل)`;
          }
        }catch(e){ if(noteEl) noteEl.textContent = 'تعذر الاتصال بالخادم'; }
        btn.disabled = false;
      };
    });

    function readyDefaultPanelIdx(){
      return (adminConfig.panels||[]).findIndex(p=>`${p.brand}|${p.power}`===adminConfig.defaultPanelKey);
    }
    function readyModelAvailability(catIncludes, model){
      if(!model) return 'ok';
      const cat = (adminConfig.productCatalog||[]).find(c=>(c.category||'').includes(catIncludes));
      if(!cat) return 'missing';
      const idx = cat.rows.findIndex(r=>r[0]===model);
      if(idx < 0) return 'missing';
      const d = cat.productDetails && cat.productDetails[String(idx)];
      return (d && d.available === false) ? 'unavailable' : 'ok';
    }
    function escHtml(x){ return String(x==null?'':x).replace(/[&<>"]/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])); }

    const refreshAllBtn = document.getElementById('readysys-refresh-all');
    if(refreshAllBtn){
      refreshAllBtn.onclick = async ()=>{
        harvestAdminInputs();
        const box = document.getElementById('readysys-refresh-preview');
        const panelIdx = readyDefaultPanelIdx();
        if(panelIdx < 0){ box.innerHTML = '<div class="note">حدد اللوح الافتراضي أولًا من جدول الألواح (الأسعار والهوامش).</div>'; return; }
        const panel = adminConfig.panels[panelIdx];
        const panelKey = adminConfig.defaultPanelKey;
        refreshAllBtn.disabled = true;
        box.innerHTML = '<div class="note">جارِ إعادة التسعير بنفس محرك الحاسبة...</div>';
        const disc = (adminConfig.discounts||[]).find(x=>x.category==='الألواح الشمسية' && x.brand===panel.brand);
        const costPerW = (+panel.priceW||0) * (1 - ((disc && Number(disc.supplierDiscountPct)) || 0)/100);
        const rows = [];
        for(const [i, s] of adminConfig.readyOffgridSystems.entries()){
          const designW = Number(s.designPowerW) || ((+s.panelCount||0) * (+s.panelPowerW||0));
          const newCount = Math.max(1, Math.ceil(designW / Number(panel.power)));
          const newW = newCount * Number(panel.power);
          const row = { i, name:s.name, oldPrice:+s.priceSar||0, oldCount:+s.panelCount||0, oldW:(+s.panelCount||0)*(+s.panelPowerW||0),
                        newCount, newW, designW, warnings:[], error:null, newPrice:null };
          const powerDeltaPct = designW > 0 ? Math.round((newW - designW) / designW * 1000) / 10 : 0;
          if(panel.visible === false) row.warnings.push('اللوح الافتراضي مخفي');
          if(powerDeltaPct > 10) row.warnings.push('القدرة تزيد '+powerDeltaPct+'% عن التصميم — راجع عدد الألواح');
          const invA = readyModelAvailability('انفرتر', s.inverterModel);
          const batA = readyModelAvailability('بطاريات ليثيوم', s.batteryModel);
          if(invA === 'missing') row.error = 'الإنفرتر "'+s.inverterModel+'" غير موجود في الكتالوج';
          if(batA === 'missing') row.error = 'البطارية "'+s.batteryModel+'" غير موجودة في الكتالوج';
          if(invA === 'unavailable') row.warnings.push('الإنفرتر معلّم غير متاح في الكتالوج');
          if(batA === 'unavailable') row.warnings.push('البطارية معلّمة غير متاحة في الكتالوج');
          if(!row.error){
            try{
              const res = await callEngine('recompute-ready-system-price', {
                adminToken: adminTokenMem,
                input: { panelCount:newCount, panelIdx, inverterModel:s.inverterModel||null, batteryModel:s.batteryModel, batteryCount:s.batteryCount },
              });
              if(res.error){ row.error = res.error; }
              else{
                row.newPrice = res.priceSar;
                // Guard: make sure the server really priced the SELECTED panel (not its own offgrid default).
                const expectedCost = Math.round(newCount * Number(panel.power) * costPerW);
                if(!res.breakdown || typeof res.breakdown.panelCost !== 'number' || Math.abs(res.breakdown.panelCost - expectedCost) > 1){
                  row.error = 'تعذر التحقق من أن الخادم سعّر اللوح المختار (تكلفة الألواح '+(res.breakdown ? res.breakdown.panelCost : 'غير متاحة')+' بدل '+expectedCost+') — لن يُطبَّق';
                  row.newPrice = null;
                }
              }
            }catch(e){ row.error = (e && e.message) || 'تعذر الاتصال بالخادم'; }
          }
          rows.push(row);
        }
        refreshAllBtn.disabled = false;
        const okRows = rows.filter(r=>!r.error && r.newPrice!=null);
        const trs = rows.map(r=>{
          const delta = r.newPrice!=null ? r.newPrice - r.oldPrice : null;
          const note = (r.error ? '<span style="color:#B0432C">'+escHtml(r.error)+'</span>' : '') + (r.warnings.length ? '<br><span style="color:#84630A">'+r.warnings.map(escHtml).join('<br>')+'</span>' : '');
          return '<tr><td>'+escHtml(r.name)+'</td>'
            +'<td class="num">'+r.oldCount+' → '+r.newCount+'</td>'
            +'<td class="num">'+fmt(r.oldW)+' → '+fmt(r.newW)+' W</td>'
            +'<td class="num">'+fmt(r.oldPrice)+'</td>'
            +'<td class="num">'+(r.newPrice!=null?fmt(r.newPrice):'-')+'</td>'
            +'<td class="num" style="color:'+(delta>0?'#B0432C':'#0B7A66')+'">'+(delta!=null?(delta>0?'+':'')+fmt(delta):'-')+'</td>'
            +'<td>'+note+'</td></tr>';
        }).join('');
        box.innerHTML = '<div style="overflow-x:auto"><table class="tbl" style="width:100%"><thead><tr><th>الباقة</th><th>عدد الألواح</th><th>القدرة</th><th>السعر الحالي ﷼</th><th>السعر الجديد ﷼</th><th>الفرق</th><th>ملاحظات</th></tr></thead><tbody>'+trs+'</tbody></table></div>'
          +'<div class="note" style="margin-top:6px">اللوح: <b>'+escHtml(panel.brand)+' '+escHtml(panel.power)+'W</b> — '+okRows.length+' من '+rows.length+' باقة جاهزة للتطبيق. التطبيق هنا على النموذج فقط؛ لازم تضغط "💾 حفظ التعديلات" عشان يتفعّل.</div>'
          +'<div style="display:flex;gap:10px;margin-top:8px"><button class="btn" id="readysys-refresh-apply" '+(okRows.length?'':'disabled')+'>✅ تطبيق على النموذج</button><button class="btn ghost" id="readysys-refresh-cancel">إلغاء</button></div>';
        document.getElementById('readysys-refresh-cancel').onclick = ()=>{ box.innerHTML = ''; };
        document.getElementById('readysys-refresh-apply').onclick = ()=>{
          const stamp = new Date().toISOString();
          okRows.forEach(r=>{
            const s = adminConfig.readyOffgridSystems[r.i];
            s.designPowerW = r.designW;
            s.panelBrand = panel.brand; s.panelPowerW = +panel.power; s.panelCount = r.newCount;
            s.priceSar = r.newPrice; s.pricedAt = stamp; s.pricedBasis = { panelKey };
          });
          render();
          const b2 = document.getElementById('readysys-refresh-preview');
          if(b2) b2.innerHTML = '<div class="note" style="color:#0B7A66">تم تطبيق '+okRows.length+' باقة على النموذج — اضغط "💾 حفظ التعديلات" بالأسفل عشان تتفعّل.</div>';
        };
      };
    }

    document.querySelectorAll('[data-deloga]').forEach(b=>b.onclick=()=>{
      harvestAdminInputs();
      adminConfig.offgrid.appliancePresets.splice(+b.dataset.deloga,1);
      render();
    });
    const addApplPresetBtn = document.getElementById('addApplPresetBtn');
    if(addApplPresetBtn) addApplPresetBtn.onclick = ()=>{
      harvestAdminInputs();
      adminConfig.offgrid.appliancePresets.push({name:'جهاز جديد', watts:100, dayHours:2, nightHours:2, surgeMultiplier:1});
      render();
    };

    document.getElementById('admSave').onclick = async ()=>{
      harvestAdminInputs();
      try{
        await callEngine('update-config', { adminToken: adminTokenMem, config: adminConfig });
        alert('تم حفظ التعديلات ✔');
        await refreshQuote();
      }catch(e){ alert('تعذر الحفظ: '+e.message); }
      render();
    };
    if(currentAdminSection==='leads' && !cachedCustomers && !customersLoading && !customersError) loadCustomers();
    const custSearch = document.getElementById('customerSearch');
    if(custSearch) custSearch.oninput = e=>{ customerSearchQuery = e.target.value; render(); };
    const custRetry = document.getElementById('customersRetryBtn');
    if(custRetry) custRetry.onclick = ()=>loadCustomers(true);
    const custBack = document.getElementById('custBackBtn');
    if(custBack) custBack.onclick = ()=>{ customerDetail=null; render(); };
    document.querySelectorAll('[data-custid-open]').forEach(b=>b.onclick=(e)=>{ e.stopPropagation(); openCustomerDetail(+b.dataset.custidOpen); });
    document.querySelectorAll('.customer-row').forEach(row=>row.onclick=()=>openCustomerDetail(+row.dataset.custid));
    if(!overviewStats && !overviewStatsLoading && !overviewStatsError) loadOverviewStats();
    document.getElementById('adm_changecred').onclick = async ()=>{
      const np=document.getElementById('adm_newpass').value;
      const nu=(document.getElementById('adm_newuser')||{value:''}).value.trim();
      if(!np){ alert('اكتب كلمة المرور (الحالية أو الجديدة) أولاً'); return; }
      if(nu.includes(':')){ alert('اسم المستخدم ما ينفعش يحتوي على النقطتين (:)'); return; }
      if(!nu && !confirm('من غير اسم مستخدم هيرجع الدخول بكلمة المرور فقط. تكمّل؟')) return;
      try{
        const data = await callEngine('change-admin-password', { adminToken: adminTokenMem, newPassword: adminCred(nu, np) });
        adminTokenMem = data.token; // server rotates the session; old tokens elsewhere are now invalid
        if(localStorage.getItem(ADMIN_REMEMBER_KEY)) localStorage.setItem(ADMIN_REMEMBER_KEY, JSON.stringify({token: adminTokenMem, expiresAt: Date.now() + 14*24*3600*1000}));
        shareAdminSession(adminTokenMem); // keep crm.html's copy of the session in sync with the rotated token
        alert('تم تحديث كلمة المرور ✔');
      }catch(e){ alert('تعذر التحديث: '+e.message); }
      render();
    };
    document.getElementById('adm_logout').onclick = ()=>{ HoloulAuth.logout(); };
    /* ===== الألواح الشمسية: إضافة/تعديل من نافذة منبثقة (الجدول للعرض فقط) ===== */
    const pmOverlay = document.getElementById('panelModalOverlay');
    let pmEditIdx = null;   // null = لوح جديد، رقم = index اللوح في adminConfig.panels (مش ترتيب العرض)
    const PM_FIELDS = [
      ['brand','البراند','text'], ['power','القدرة (W)','number','1'], ['vimp','Vimp (فولت)','number','0.01'], ['voc','Voc (فولت)','number','0.01'],
      ['iimp','Iimp (أمبير)','number','0.01'], ['isc','Isc (أمبير)','number','0.01'], ['priceW','السعر $/W (بدون ضريبة)','number','0.001'],
      ['model','الموديل (اختياري — مثال: GRH78DW)','text'],
      ['maxPanelsPerString','أقصى عدد ألواح في السلسلة (اختياري — فاضي = حسب الجهد فقط، مثال: 16 بسبب الشاسيه)','number','1']
    ];
    const PM_OPTIONAL = ['maxPanelsPerString'];
    /* بيانات فنية اختيارية للمقارنة بين الألواح (من الداتا شيت): كفاءة % / معامل حرارة Pmax %/°م (سالب) / تدهور سنوي % / تدهور السنة الأولى % */
    const PM_TECH = [['effPct','الكفاءة % (مثال: 23.5)','0.1'], ['tempCoefPmax','معامل حرارة Pmax %/°م (مثال: -0.29)','0.001'],
                     ['annualDegPct','التدهور السنوي % (مثال: 0.4)','0.01'], ['firstYearDegPct','تدهور السنة الأولى % (مثال: 1)','0.01']];   // حقول رقمية مسموح تفضل فاضية
    const PM_WARRANTY_KEYS = ['ضمان المنتج','ضمان الأداء الخطي'];   // بتتدخل من حقلي السنوات مش من خانة المواصفات
    function pmSpecsToText(specs){
      return Object.entries(specs||{}).filter(([k])=>!PM_WARRANTY_KEYS.includes(k)).map(([k,val])=>`${k}: ${val}`).join('\n');
    }
    function pmYears(txt){ const m = String(txt==null?'':txt).match(/[\d.]+/); return m ? m[0] : ''; }
    function pmOpen(idx){
      pmEditIdx = idx;
      const p = idx==null ? {brand:'',power:'',vimp:'',voc:'',iimp:'',isc:'',priceW:'',model:'',visible:true} : adminConfig.panels[idx];
      const isDef = idx!=null && `${p.brand}|${p.power}`===(adminConfig.defaultPanelKey||'');
      document.getElementById('pm_title').textContent = idx==null ? 'إضافة لوح جديد' : `تعديل لوح — ${p.brand} ${p.power}W`;
      document.getElementById('pm_fields').innerHTML = PM_FIELDS.map(([k,l,t,st])=>`<div class="modal-field"><label>${l}</label><input id="pm_${k}" type="${t}" ${st?`step="${st}" min="0"`:''} value="${pnlEsc(p[k])}"></div>`).join('')
        + `<div style="margin:8px 0 2px;font-weight:700;font-size:13px">صفحة المنتج (تظهر للعميل في صفحة المنتجات)</div>`
        + `<div class="modal-field"><label>وصف اللوح</label><textarea id="pm_description" rows="3" style="width:100%" placeholder="لوح ... ثنائي الزجاج، تقنية ...، بكفاءة ...%">${pnlEsc(p.description||'')}</textarea></div>`
        + `<div class="modal-field"><label>مواصفات اللوح (كل مواصفة في سطر بصيغة: الاسم: القيمة)</label><textarea id="pm_specs" rows="7" style="width:100%;font-size:12.5px" placeholder="الوزن: 32.2 كجم&#10;الأبعاد: 2382×1134×30 مم&#10;عدد الخلايا: 144 (6×24)&#10;الكفاءة (STC): 24.4%">${pnlEsc(pmSpecsToText(p.specs))}</textarea></div>`
        + `<div class="modal-field"><label>ضمان المنتج (سنوات)</label><input id="pm_warrProduct" type="number" min="0" step="1" value="${pnlEsc(pmYears((p.specs||{})['ضمان المنتج']))}"></div>`
        + `<div class="modal-field"><label>ضمان الأداء الخطي (سنوات)</label><input id="pm_warrPerf" type="number" min="0" step="1" value="${pnlEsc(pmYears((p.specs||{})['ضمان الأداء الخطي']))}"></div>`
        + `<div class="modal-field"><label>صورة اللوح (رابط أو ارفع صورة)</label>
             <input id="pm_image" type="url" placeholder="https://... أو ارفع صورة بالزر تحت" value="${pnlEsc(p.image||'')}">
             <div style="display:flex;align-items:center;gap:8px;margin-top:6px;flex-wrap:wrap">
               <input id="pm_imageFile" type="file" accept="image/png,image/jpeg,image/webp" style="max-width:100%">
               <span id="pm_imageMsg" style="font-size:12px;color:var(--muted)"></span>
             </div></div>`
        + `<div style="margin:8px 0 2px;font-weight:700;font-size:13px">بيانات فنية للمقارنة (اختيارية — من الداتا شيت)</div>` + PM_TECH.map(([k,l,st])=>`<div class="modal-field"><label>${l}</label><input id="pm_${k}" type="number" step="${st}" value="${pnlEsc(p[k]==null?'':p[k])}"></div>`).join('')
        + `<div class="modal-field"><label>الداتا شيت (رابط أو ملف PDF)</label>
             <input id="pm_datasheetUrl" type="url" placeholder="https://... أو ارفع ملف PDF بالزر تحت" value="${pnlEsc(p.datasheetUrl||'')}">
             <div style="display:flex;align-items:center;gap:8px;margin-top:6px;flex-wrap:wrap">
               <input id="pm_datasheetFile" type="file" accept="application/pdf,.pdf" style="max-width:100%">
               <span id="pm_datasheetMsg" style="font-size:12px;color:var(--muted)"></span>
             </div></div>`
        + `<label style="display:flex;align-items:center;gap:8px;margin:6px 0"><input type="checkbox" id="pm_visible" style="width:auto" ${p.visible!==false?'checked':''}><span>ظاهر للعميل</span></label>`
        + `<label style="display:flex;align-items:center;gap:8px;margin:6px 0"><input type="checkbox" id="pm_default" style="width:auto" ${isDef?'checked':''}><span>اللوح الافتراضي في الحاسبة</span></label>`;
      const er = document.getElementById('pm_error'); er.style.display='none'; er.textContent='';
      /* رفع PDF للداتا شيت → دالة upload-datasheet (أدمن فقط) → الرابط يتحط في الحقل، والحفظ بيتم بزر «حفظ اللوح» */
      const dsFile = document.getElementById('pm_datasheetFile'), dsMsg = document.getElementById('pm_datasheetMsg');
      dsFile.onchange = async ()=>{
        const f = dsFile.files[0]; if(!f) return;
        if(!/\.pdf$/i.test(f.name) && f.type !== 'application/pdf'){ dsMsg.style.color='#B0432C'; dsMsg.textContent='لازم يكون ملف PDF'; dsFile.value=''; return; }
        if(f.size > 10*1024*1024){ dsMsg.style.color='#B0432C'; dsMsg.textContent='الحجم أكبر من 10MB'; dsFile.value=''; return; }
        dsMsg.style.color='var(--muted)'; dsMsg.textContent='جارِ الرفع...';
        try{
          const pdfBase64 = await new Promise((res,rej)=>{ const r=new FileReader(); r.onload=()=>res(String(r.result).split(',').pop()); r.onerror=rej; r.readAsDataURL(f); });
          const resp = await fetch(SUPABASE_URL + '/functions/v1/upload-datasheet', {
            method:'POST',
            headers:{ 'Content-Type':'application/json', 'Authorization':'Bearer '+SUPABASE_ANON_KEY, 'apikey':SUPABASE_ANON_KEY },
            body: JSON.stringify({ adminToken: adminTokenMem, pdfBase64, filename: f.name })
          });
          let d = {}; try{ d = await resp.json(); }catch(_){}
          if(!resp.ok || !d.url) throw new Error(d.error || 'فشل الرفع');
          document.getElementById('pm_datasheetUrl').value = d.url;
          dsMsg.style.color='#0B7A66'; dsMsg.textContent='تم الرفع ✔ — اضغط «حفظ اللوح» لتثبيته';
        }catch(e){ dsMsg.style.color='#B0432C'; dsMsg.textContent='تعذر الرفع: '+(e.message||e); }
        dsFile.value='';
      };
      const imgFile = document.getElementById('pm_imageFile'), imgMsg = document.getElementById('pm_imageMsg');
      imgFile.onchange = async ()=>{
        const f = imgFile.files[0]; if(!f) return;
        if(!/^image\/(png|jpe?g|webp)$/i.test(f.type)){ imgMsg.style.color='#B0432C'; imgMsg.textContent='الصيغ المسموحة: PNG / JPG / WEBP'; imgFile.value=''; return; }
        if(f.size > 5*1024*1024){ imgMsg.style.color='#B0432C'; imgMsg.textContent='الحجم أكبر من 5MB'; imgFile.value=''; return; }
        imgMsg.style.color='var(--muted)'; imgMsg.textContent='جارِ الرفع...';
        try{
          const imageBase64 = await new Promise((res,rej)=>{ const r=new FileReader(); r.onload=()=>res(r.result); r.onerror=rej; r.readAsDataURL(f); });
          const d = await callEngine('upload-product-image', { adminToken: adminTokenMem, imageBase64, filename: f.name });
          if(!d || !d.url) throw new Error('فشل الرفع');
          document.getElementById('pm_image').value = d.url;
          imgMsg.style.color='#0B7A66'; imgMsg.textContent='تم الرفع ✔ — اضغط «حفظ اللوح» لتثبيته';
        }catch(e){ imgMsg.style.color='#B0432C'; imgMsg.textContent='تعذر الرفع: '+(e.message||e); }
        imgFile.value='';
      };
      pmOverlay.style.display = 'flex';
      setTimeout(()=>{ const f=document.getElementById('pm_brand'); if(f) f.focus(); }, 50);
    }
    const pmClose = ()=>{ pmOverlay.style.display='none'; pmEditIdx=null; };
    document.getElementById('addPanel').onclick = ()=>pmOpen(null);
    /* تسجيل الحد الأقصى لعدد الألواح في السلسلة لكل الألواح مرة واحدة */
    const bulkBtn = document.getElementById('bulkMaxPpsApply');
    if(bulkBtn) bulkBtn.onclick = async ()=>{
      const raw = document.getElementById('bulkMaxPps').value.trim();
      const val = raw==='' ? 0 : +raw;
      if(raw!=='' && (!isFinite(val) || val<1 || Math.floor(val)!==val)) return alert('اكتب رقم صحيح (1 أو أكثر)، أو سيبه فاضي لإلغاء الحد');
      const n = (adminConfig.panels||[]).length; if(!n) return;
      if(!confirm(val ? `تسجيل أقصى ${val} لوح في السلسلة لكل الألواح (${n} لوح)؟` : `إلغاء حد عدد الألواح في السلسلة من كل الألواح (${n} لوح)؟`)) return;
      harvestAdminInputs();
      adminConfig.panels.forEach(p=>{ if(val) p.maxPanelsPerString = val; else delete p.maxPanelsPerString; });
      bulkBtn.disabled = true;
      try{
        await callEngine('update-config', { adminToken: adminTokenMem, config: adminConfig });
        alert('تم الحفظ ✔');
        try{ await refreshQuote(); }catch(_){}
      }catch(e){ alert('تعذر الحفظ: '+e.message); }
      bulkBtn.disabled = false;
      render();
    };
    document.querySelectorAll('[data-editpanel]').forEach(b=>b.onclick=()=>pmOpen(+b.dataset.editpanel));
    document.getElementById('pm_cancel').onclick = pmClose;
    pmOverlay.onclick = e=>{ if(e.target===pmOverlay) pmClose(); };
    document.getElementById('pm_save').onclick = async ()=>{
      const er = document.getElementById('pm_error');
      const showErr = m=>{ er.textContent=m; er.style.display='block'; };
      const v = k=>document.getElementById('pm_'+k).value.trim();
      const brand = v('brand');
      if(!brand) return showErr('اكتب اسم البراند');
      const n = {};
      for(const [k,l,t] of PM_FIELDS){ if(t!=='number') continue;
        const x = v(k);
        if(PM_OPTIONAL.includes(k)){
          if(x==='') continue;
          if(!isFinite(+x) || +x<1 || Math.floor(+x)!==+x) return showErr('أقصى عدد ألواح في السلسلة: اكتب رقم صحيح (1 أو أكثر) أو سيبه فاضي');
          n[k] = +x; continue;
        }
        if(x==='' || !isFinite(+x)) return showErr(`${l}: اكتب رقم صحيح`);
        n[k] = +x; if(k!=='priceW' && n[k]<=0) return showErr(`${l}: لازم يكون أكبر من صفر`); if(k==='priceW' && n[k]<0) return showErr(`${l}: مينفعش يكون سالب`);
      }
      const key = `${brand}|${n.power}`;
      if(adminConfig.panels.some((p,i)=>i!==pmEditIdx && `${p.brand}|${p.power}`===key)) return showErr('اللوح ده موجود بالفعل (نفس البراند والقدرة)');
      const dsUrl = v('datasheetUrl');
      if(dsUrl && !/^https?:\/\//i.test(dsUrl)) return showErr('رابط الداتا شيت لازم يبدأ بـ https://');
      if(pmEditIdx==null && !dsUrl) return showErr('الداتا شيت إلزامية عند إضافة لوح جديد (ارفع ملف PDF أو اكتب الرابط)');
      const imgUrl = v('image');
      if(imgUrl && !/^https?:\/\//i.test(imgUrl)) return showErr('رابط الصورة لازم يبدأ بـ https://');
      const description = document.getElementById('pm_description').value.trim();
      const specs = {};
      for(const line of document.getElementById('pm_specs').value.split('\n')){
        const t = line.trim(); if(!t) continue;
        const i = t.search(/[:：]/);
        if(i<=0 || !t.slice(i+1).trim()) return showErr('كل مواصفة لازم تكون بصيغة «الاسم: القيمة» — السطر: '+t.slice(0,40));
        const k = t.slice(0,i).trim();
        if(PM_WARRANTY_KEYS.includes(k)) return showErr('الضمان بيتكتب في خانتي الضمان (سنوات) مش في المواصفات');
        specs[k] = t.slice(i+1).trim();
      }
      for(const [id,key,l] of [['warrProduct','ضمان المنتج','ضمان المنتج'],['warrPerf','ضمان الأداء الخطي','ضمان الأداء الخطي']]){
        const x = v(id); if(x==='') continue;
        if(!isFinite(+x) || +x<=0 || +x>50) return showErr(l+': اكتب عدد سنوات صحيح');
        specs[key] = (+x)+' سنة';
      }
      const tech = {}, techEmpty = [];
      for(const [k,l] of PM_TECH){
        const x = v(k);
        if(x===''){ techEmpty.push(k); continue; }
        if(!isFinite(+x)) return showErr('رقم غير صالح في: '+l);
        if(k==='effPct' && (+x<=0 || +x>100)) return showErr('الكفاءة لازم تكون بين 0 و 100');
        if(k==='tempCoefPmax' && +x>0) return showErr('معامل حرارة Pmax بيكون سالب (مثال: -0.29)');
        if((k==='annualDegPct' || k==='firstYearDegPct') && (+x<0 || +x>10)) return showErr('نسبة التدهور لازم تكون بين 0 و 10');
        tech[k] = +x;
      }
      const wantDefault = document.getElementById('pm_default').checked;
      let oldKey = null;
      if(pmEditIdx!=null){
        const o = adminConfig.panels[pmEditIdx]; oldKey = `${o.brand}|${o.power}`;
        if(o.brand!==brand && (adminConfig.discounts||[]).some(d=>d.category==='الألواح الشمسية' && d.brand===o.brand) &&
           !confirm(`تغيير البراند من "${o.brand}" إلى "${brand}" هيفصل الخصومات المسجلة على "${o.brand}" في صفحة الخصومات. تكمل؟`)) return;
      }
      harvestAdminInputs();
      const rec = { brand, power:n.power, vimp:n.vimp, voc:n.voc, iimp:n.iimp, isc:n.isc, priceW:n.priceW, model:v('model'), datasheetUrl:dsUrl, visible:document.getElementById('pm_visible').checked };
      if(n.maxPanelsPerString) rec.maxPanelsPerString = n.maxPanelsPerString;
      Object.assign(rec, tech);
      if(description) rec.description = description;
      if(Object.keys(specs).length) rec.specs = specs;
      if(imgUrl) rec.image = imgUrl;
      if(pmEditIdx==null) adminConfig.panels.push(rec);
      else{
        Object.assign(adminConfig.panels[pmEditIdx], rec);   // بيحافظ على باقي بيانات اللوح (داتا شيت/صورة...)
        if(!n.maxPanelsPerString) delete adminConfig.panels[pmEditIdx].maxPanelsPerString;   // فاضي = شيل الحد
        techEmpty.forEach(k=>{ delete adminConfig.panels[pmEditIdx][k]; });   // فاضي = شيل القيمة
        if(!description) delete adminConfig.panels[pmEditIdx].description;
        if(!Object.keys(specs).length) delete adminConfig.panels[pmEditIdx].specs;
        if(!imgUrl) delete adminConfig.panels[pmEditIdx].image;
      }
      if(wantDefault) adminConfig.defaultPanelKey = key;
      else if(oldKey && adminConfig.defaultPanelKey===oldKey) adminConfig.defaultPanelKey = key;   // لو كان هو الافتراضي واتغيّر اسمه
      const btn = document.getElementById('pm_save'); btn.disabled = true;
      try{
        await callEngine('update-config', { adminToken: adminTokenMem, config: adminConfig });
        pmClose(); alert('تم حفظ اللوح ✔');
        try{ await refreshQuote(); }catch(_){}
      }catch(e){ btn.disabled=false; return showErr('تعذر الحفظ: '+e.message); }
      render();
    };
    document.querySelectorAll('[data-delpanel]').forEach(b=>b.onclick=async ()=>{
      const p = adminConfig.panels[+b.dataset.delpanel]; if(!p) return;
      if(!confirm(`حذف اللوح "${p.brand} ${p.power}W" نهائيًا؟`)) return;
      harvestAdminInputs();
      adminConfig.panels.splice(+b.dataset.delpanel,1);
      if(adminConfig.defaultPanelKey===`${p.brand}|${p.power}`) adminConfig.defaultPanelKey = '';
      try{ await callEngine('update-config', { adminToken: adminTokenMem, config: adminConfig }); alert('تم حذف اللوح ✔'); try{ await refreshQuote(); }catch(_){} }
      catch(e){ alert('تعذر الحذف: '+e.message); }
      render();
    });
    /* ===== الألواح الشمسية: فلاتر + عائلات + سويتش الإظهار (الدوال pfRenderPanels / pfApply في 07) ===== */
    (function pfInit(){
      const root = document.getElementById('pfRoot'); if(!root) return;
      root.onclick = e=>{
        const t = e.target.closest('[data-pfstatus],[data-pfbrand],[data-pftoggle],#pf_clear,#pf_expand,#pf_collapse');
        if(!t || !root.contains(t)) return;
        if(t.dataset.pfstatus) pfUi.status = t.dataset.pfstatus;
        else if(t.dataset.pfbrand){ const k = t.dataset.pfbrand; if(pfUi.brands.has(k)) pfUi.brands.delete(k); else pfUi.brands.add(k); }
        else if(t.dataset.pftoggle){ const k = t.dataset.pftoggle; if(pfUi.collapsed.has(k)) pfUi.collapsed.delete(k); else pfUi.collapsed.add(k); pfSaveCollapsed(); }
        else if(t.id==='pf_clear'){ pfUi.status='all'; pfUi.brands.clear(); pfUi.min=''; pfUi.max=''; const a=document.getElementById('pf_min'), b=document.getElementById('pf_max'); if(a) a.value=''; if(b) b.value=''; }
        else if(t.id==='pf_expand'){ pfUi.collapsed.clear(); pfSaveCollapsed(); }
        else if(t.id==='pf_collapse'){ root.querySelectorAll('.pf-group').forEach(g=>pfUi.collapsed.add(g.dataset.pfgroup)); pfSaveCollapsed(); }
        pfApply();
      };
      root.oninput = e=>{
        if(e.target.id==='pf_min'){ pfUi.min = e.target.value; pfApply(); }
        else if(e.target.id==='pf_max'){ pfUi.max = e.target.value; pfApply(); }
      };
      root.onchange = async e=>{
        const sw = e.target.closest && e.target.closest('[data-pfvis]'); if(!sw) return;
        const p = adminConfig.panels[+sw.dataset.pfvis]; if(!p){ sw.checked = !sw.checked; return; }
        const want = sw.checked, prev = p.visible, tr = sw.closest('tr');
        sw.disabled = true;
        try{
          harvestAdminInputs();
          p.visible = want;
          await callEngine('update-config', { adminToken: adminTokenMem, config: adminConfig });
          tr.dataset.vis = want ? '1' : '0';
          pfApply();
          try{ await refreshQuote(); }catch(_){}
          if(want && !(Number(p.priceW)>0)) alert('تم إظهار اللوح، لكنه لن يظهر للعميل قبل تحديد سعر أكبر من صفر.');
        }catch(err){
          p.visible = prev; sw.checked = prev!==false;
          alert('تعذر الحفظ: ' + (err && err.message ? err.message : err));
        }
        sw.disabled = false;
      };
      pfApply();
    })();
    const splitBtn = document.getElementById('splitAccessoriesBtn');
    if(splitBtn) splitBtn.onclick = ()=>{
      harvestAdminInputs();
      const idx = adminConfig.productCatalog.findIndex(c=>c.category.includes('إكسسوارات'));
      if(idx<0) return;
      const src = adminConfig.productCatalog[idx];
      const groups = [
        { name:'الريأكتور (Reactor)', test: n => /reactor/i.test(n) },
        { name:'صناديق التجميع (Combiner Box)', test: n => /combiner/i.test(n) },
        { name:'الكابلات والوصلات (MC4)', test: n => /mc4/i.test(n) },
        { name:'قواطع وفيوزات DC', test: n => /mccb|fuse|holder/i.test(n) },
      ];
      const newCats = groups.map(g => ({ category: g.name, categoryInfo:'', categoryImage:'', columns:[...src.columns], rows:[], productDetails:{} }));
      const leftoverRows = [];
      src.rows.forEach((row,ri)=>{
        const detail = (src.productDetails||{})[ri];
        const gi = groups.findIndex(g=>g.test(row[0]));
        if(gi>=0){
          const target = newCats[gi];
          target.rows.push(row);
          if(detail) target.productDetails[target.rows.length-1] = detail;
        } else {
          leftoverRows.push({row, detail});
        }
      });
      adminConfig.productCatalog.splice(idx, 1, ...newCats.filter(c=>c.rows.length));
      if(leftoverRows.length){
        const leftoverCat = { category: src.category, categoryInfo: src.categoryInfo||'', categoryImage: src.categoryImage||'', columns:[...src.columns], rows:[], productDetails:{} };
        leftoverRows.forEach(({row,detail})=>{
          leftoverCat.rows.push(row);
          if(detail) leftoverCat.productDetails[leftoverCat.rows.length-1] = detail;
        });
        adminConfig.productCatalog.push(leftoverCat);
      }
      render();
      alert('تم التقسيم — راجع الفئات الجديدة واضغط "حفظ التعديلات" لتثبيتها.');
    };
    document.getElementById('addProductCategory').onclick = ()=>{
      harvestAdminInputs();
      adminConfig.productCatalog.push({category:'فئة جديدة', columns:['الصنف','السعر'], rows:[]});
      render();
    };
    document.querySelectorAll('[data-delcat]').forEach(b=>b.onclick=()=>{
      harvestAdminInputs();
      adminConfig.productCatalog.splice(+b.dataset.delcat,1); render();
    });
    document.querySelectorAll('[data-addrow]').forEach(b=>b.onclick=()=>{
      harvestAdminInputs();
      openAddProductModal(+b.dataset.addrow);
    });
    // تحديث "السعر شامل الضريبة" لحظيًا وقت كتابة السعر قبل الضريبة، أو لو نسبة الضريبة اتغيّرت
    if(!window.__catVatLiveWired){
      window.__catVatLiveWired = true;
      document.addEventListener('input', (e)=>{
        const el = e.target; if(!el || !el.dataset) return;
        try{
          if(el.dataset.pcell){
            const [ci,ri,coli] = el.dataset.pcell.split(':').map(Number);
            const cat = adminConfig.productCatalog[ci]; const pc = catPriceCols(cat);
            if(pc && coli === pc.price){
              const o = document.querySelector(`[data-pvatcell="${ci}:${ri}"]`);
              if(o) o.value = catInclPrice(el.value, catVatRate());
            }
          } else if(el.id === 'a_vat'){
            const vr = catVatRate();
            document.querySelectorAll('[data-pvatcell]').forEach(o=>{
              const [ci,ri] = o.dataset.pvatcell.split(':').map(Number);
              const cat = adminConfig.productCatalog[ci]; const pc = catPriceCols(cat); if(!pc) return;
              const pIn = document.querySelector(`[data-pcell="${ci}:${ri}:${pc.price}"]`);
              o.value = catInclPrice(pIn ? pIn.value : cat.rows[ri][pc.price], vr);
            });
          }
        }catch(err){}
      });
    }
    document.querySelectorAll('[data-addcol]').forEach(b=>b.onclick=()=>{
      harvestAdminInputs();
      const cat = adminConfig.productCatalog[+b.dataset.addcol];
      cat.columns.push('عمود جديد');
      cat.rows.forEach(r=>r.push(''));
      render();
    });
    document.querySelectorAll('[data-delrow]').forEach(b=>b.onclick=()=>{
      harvestAdminInputs();
      const [ci,ri] = b.dataset.delrow.split(':').map(Number);
      adminConfig.productCatalog[ci].rows.splice(ri,1);
      render();
    });

    // ---- portfolio: add/delete rows for each editable list ----
    if(adminConfig.portfolio){
      const pf = adminConfig.portfolio;
      const addPfBtn = document.querySelector('[data-addpfkpi]');
      if(addPfBtn) addPfBtn.onclick = ()=>{ harvestAdminInputs(); pf.kpis.push({v:'',l:''}); render(); };
      document.querySelectorAll('[data-delpfkpi]').forEach(b=>b.onclick=()=>{ harvestAdminInputs(); pf.kpis.splice(+b.dataset.delpfkpi,1); render(); });

      const addTlBtn = document.querySelector('[data-addpftl]');
      if(addTlBtn) addTlBtn.onclick = ()=>{ harvestAdminInputs(); pf.timeline.push({label:'',title:'',desc:'',image:null}); render(); };
      document.querySelectorAll('[data-delpftl]').forEach(b=>b.onclick=()=>{ harvestAdminInputs(); pf.timeline.splice(+b.dataset.delpftl,1); render(); });
      document.querySelectorAll('[data-delpftlimg]').forEach(b=>b.onclick=()=>{ harvestAdminInputs(); pf.timeline[+b.dataset.delpftlimg].image = null; render(); });

      const addCapBtn = document.querySelector('[data-addpfcap]');
      if(addCapBtn) addCapBtn.onclick = ()=>{ harvestAdminInputs(); pf.capabilitySteps.push({v:'',l:''}); render(); };
      document.querySelectorAll('[data-delpfcap]').forEach(b=>b.onclick=()=>{ harvestAdminInputs(); pf.capabilitySteps.splice(+b.dataset.delpfcap,1); render(); });

      const addProjBtn = document.querySelector('[data-addpfproj]');
      if(addProjBtn) addProjBtn.onclick = ()=>{ harvestAdminInputs(); pf.projects.push({hp:'',img:'',title:'',place:'',desc:'',tags:[]}); render(); };
      document.querySelectorAll('[data-delpfproj]').forEach(b=>b.onclick=()=>{ harvestAdminInputs(); pf.projects.splice(+b.dataset.delpfproj,1); render(); });

      document.querySelectorAll('[data-pfdraft]').forEach(b=>b.onclick=()=>{
        const p = (pfCandidates||[]).find(x=>x.id===+b.dataset.pfdraft); if(!p) return;
        harvestAdminInputs();
        (pf.projects = pf.projects||[]).push({ projectId:p.id, published:false, img:'', hp: p.hp ? p.hp+' HP' : '',
          title:'منظومة ري زراعي بالطاقة الشمسية', place: [p.city, p.date.slice(0,4)].filter(Boolean).join(' - '), desc:'', tags:[] });
        render();
      });
      document.querySelectorAll('[data-pfdismiss]').forEach(b=>b.onclick=()=>{ harvestAdminInputs(); (pf.dismissed = pf.dismissed||[]).push(+b.dataset.pfdismiss); render(); });

      const addRoiBtn = document.querySelector('[data-addpfroi]');
      if(addRoiBtn) addRoiBtn.onclick = ()=>{ harvestAdminInputs(); pf.roiCases.push({v:'',l:''}); render(); };
      document.querySelectorAll('[data-delpfroi]').forEach(b=>b.onclick=()=>{ harvestAdminInputs(); pf.roiCases.splice(+b.dataset.delpfroi,1); render(); });

      const addPartnerBtn = document.querySelector('[data-addpfpartner]');
      if(addPartnerBtn) addPartnerBtn.onclick = ()=>{ harvestAdminInputs(); pf.partners.push({name:'',img:''}); render(); };
      document.querySelectorAll('[data-delpfpartner]').forEach(b=>b.onclick=()=>{ harvestAdminInputs(); pf.partners.splice(+b.dataset.delpfpartner,1); render(); });
    }

    function readFileAsBase64(file){
      return new Promise((resolve,reject)=>{
        const reader = new FileReader();
        reader.onload = ()=>resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
    }
    async function uploadImage(file){
      const imageBase64 = await readFileAsBase64(file);
      const data = await callEngine('upload-product-image', { adminToken: adminTokenMem, imageBase64, filename: file.name });
      return data.url;
    }
    document.querySelectorAll('[data-catimg]').forEach(inp=>inp.onchange = async ()=>{
      const file = inp.files[0]; if(!file) return;
      harvestAdminInputs();
      try{
        const url = await uploadImage(file);
        adminConfig.productCatalog[+inp.dataset.catimg].categoryImage = url;
        render();
      }catch(e){ alert('تعذر رفع الصورة: '+e.message); }
    });
    // --- سجل الماركات وشعاراتها ---
    document.querySelectorAll('[data-brandview]').forEach(b=>b.onclick = ()=>{
      brandsView = b.dataset.brandview === 'list' ? 'list' : 'cards';
      try{ localStorage.setItem('adm_brands_view', brandsView); }catch(e){}
      render();
    });
    function brandUpsertLogo(name, logo){
      adminConfig.brands = adminConfig.brands || [];
      const k = brandKey(name);
      const ex = adminConfig.brands.find(b=>brandKey(b && b.name)===k);
      if(ex) ex.logo = logo; else adminConfig.brands.push({ name: String(name).trim(), logo });
    }
    async function brandPersist(){
      harvestAdminInputs();
      await callEngine('update-config', { adminToken: adminTokenMem, config: adminConfig });
    }
    document.querySelectorAll('[data-brandlogo]').forEach(inp=>inp.onchange = async ()=>{
      const file = inp.files[0]; if(!file) return;
      try{
        const url = await uploadImage(file);
        brandUpsertLogo(inp.dataset.brandlogo, url);
        await brandPersist(); render();
      }catch(e){ alert('تعذر رفع الشعار: ' + e.message); }
    });
    document.querySelectorAll('[data-brandlogoclear]').forEach(b=>b.onclick = async ()=>{
      if(!confirm(`إزالة شعار ${b.dataset.brandlogoclear}؟`)) return;
      try{ brandUpsertLogo(b.dataset.brandlogoclear, ''); await brandPersist(); render(); }
      catch(e){ alert('تعذر الحفظ: ' + e.message); }
    });
    document.querySelectorAll('[data-branddel]').forEach(b=>b.onclick = async ()=>{
      const k = brandKey(b.dataset.branddel);
      if(!confirm(`حذف ${b.dataset.branddel} من سجل الماركات؟`)) return;
      try{ adminConfig.brands = (adminConfig.brands||[]).filter(x=>brandKey(x && x.name)!==k); await brandPersist(); render(); }
      catch(e){ alert('تعذر الحذف: ' + e.message); }
    });
    const brandNewLogoEl = document.getElementById('brandNewLogo');
    if(brandNewLogoEl) brandNewLogoEl.onchange = ()=>{
      const f = document.getElementById('brandNewFile'); if(f) f.textContent = brandNewLogoEl.files[0] ? brandNewLogoEl.files[0].name : '';
    };
    const brandAddBtn = document.getElementById('brandAddBtn');
    if(brandAddBtn) brandAddBtn.onclick = async ()=>{
      const name = (document.getElementById('brandNewName').value || '').trim();
      if(!name){ alert('اكتب اسم الماركة أولًا'); return; }
      brandAddBtn.disabled = true;
      try{
        const file = brandNewLogoEl && brandNewLogoEl.files[0];
        const url = file ? await uploadImage(file) : '';
        brandUpsertLogo(name, url);
        await brandPersist(); render();
      }catch(e){ alert('تعذر إضافة الماركة: ' + e.message); brandAddBtn.disabled = false; }
    };
    document.querySelectorAll('[data-readysysimg]').forEach(inp=>inp.onchange = async ()=>{
      const file = inp.files[0]; if(!file) return;
      harvestAdminInputs();
      try{
        const url = await uploadImage(file);
        adminConfig.readyOffgridSystems[+inp.dataset.readysysimg].image = url;
        render();
      }catch(e){ alert('تعذر رفع الصورة: '+e.message); }
    });
    document.querySelectorAll('[data-bomimg]').forEach(inp=>inp.onchange = async ()=>{
      const file = inp.files[0]; if(!file) return;
      harvestAdminInputs();
      try{
        const url = await uploadImage(file);
        adminConfig.bomItemImages = adminConfig.bomItemImages || {};
        adminConfig.bomItemImages[inp.dataset.bomimg] = url;
        render();
      }catch(e){ alert('تعذر رفع الصورة: '+e.message); }
    });

    // ---- portfolio image uploads (hero / timeline / project / partner logo) ----
    const pfHeroImgInp = document.getElementById('pf_heroimg_file');
    if(pfHeroImgInp) pfHeroImgInp.onchange = async ()=>{
      const file = pfHeroImgInp.files[0]; if(!file) return;
      harvestAdminInputs();
      try{
        const url = await uploadImage(file);
        adminConfig.portfolio.hero = adminConfig.portfolio.hero || {};
        adminConfig.portfolio.hero.image = url;
        render();
      }catch(e){ alert('تعذر رفع الصورة: '+e.message); }
    };
    document.querySelectorAll('[data-pftlimg]').forEach(inp=>inp.onchange = async ()=>{
      const file = inp.files[0]; if(!file) return;
      harvestAdminInputs();
      try{
        const url = await uploadImage(file);
        adminConfig.portfolio.timeline[+inp.dataset.pftlimg].image = url;
        render();
      }catch(e){ alert('تعذر رفع الصورة: '+e.message); }
    });
    document.querySelectorAll('[data-pfprojimg]').forEach(inp=>inp.onchange = async ()=>{
      const file = inp.files[0]; if(!file) return;
      harvestAdminInputs();
      try{
        const url = await uploadImage(file);
        adminConfig.portfolio.projects[+inp.dataset.pfprojimg].img = url;
        render();
      }catch(e){ alert('تعذر رفع الصورة: '+e.message); }
    });
    document.querySelectorAll('[data-pfpartnerimg]').forEach(inp=>inp.onchange = async ()=>{
      const file = inp.files[0]; if(!file) return;
      harvestAdminInputs();
      try{
        const url = await uploadImage(file);
        adminConfig.portfolio.partners[+inp.dataset.pfpartnerimg].img = url;
        render();
      }catch(e){ alert('تعذر رفع الصورة: '+e.message); }
    });

    document.querySelectorAll('[data-editdetail]').forEach(b=>b.onclick=()=>{
      const [ci,ri] = b.dataset.editdetail.split(':').map(Number);
      const cat = adminConfig.productCatalog[ci];
      const detail = (cat.productDetails && cat.productDetails[ri]) || {};
      document.getElementById('pde_target').value = `${ci}:${ri}`;
      document.getElementById('pde_description').value = detail.description || '';
      document.getElementById('pde_specs').value = Object.entries(detail.specs||{}).map(([k,v])=>`${k}: ${v}`).join('\n');
      document.getElementById('pde_available').checked = detail.available !== false;
      document.getElementById('pde_brand').value = detail.brand || '';
      document.getElementById('pde_maxsolarkw').value = (detail.maxSolarKw != null && detail.maxSolarKw !== '') ? detail.maxSolarKw : '';
      const preview = document.getElementById('pde_imgpreview');
      delete preview.dataset.uploadedUrl;
      if(detail.image){ preview.src = detail.image; preview.style.display='inline-block'; } else { preview.style.display='none'; preview.src=''; }
      document.getElementById('productDetailEditor').style.display = 'block';
      const editorEl = document.getElementById('productDetailEditor');
      if(editorEl.scrollIntoView){ try{ editorEl.scrollIntoView({behavior:'smooth', block:'center'}); }catch(e){} }
    });
    document.getElementById('pde_imgfile').onchange = async (e)=>{
      const file = e.target.files[0]; if(!file) return;
      try{
        const url = await uploadImage(file);
        const preview = document.getElementById('pde_imgpreview');
        preview.src = url; preview.style.display='inline-block';
        preview.dataset.uploadedUrl = url;
      }catch(err){ alert('تعذر رفع الصورة: '+err.message); }
    };
    document.getElementById('pde_apply').onclick = ()=>{
      harvestAdminInputs();
      const [ci,ri] = document.getElementById('pde_target').value.split(':').map(Number);
      const cat = adminConfig.productCatalog[ci];
      cat.productDetails = cat.productDetails || {};
      const specs = {};
      document.getElementById('pde_specs').value.split('\n').forEach(line=>{
        const idx = line.indexOf(':');
        if(idx>0){ specs[line.slice(0,idx).trim()] = line.slice(idx+1).trim(); }
      });
      const preview = document.getElementById('pde_imgpreview');
      const maxSolarKwRaw = document.getElementById('pde_maxsolarkw').value;
      cat.productDetails[ri] = {
        image: preview.dataset.uploadedUrl || (preview.style.display!=='none' ? preview.src : (cat.productDetails[ri]||{}).image) || '',
        description: document.getElementById('pde_description').value,
        available: document.getElementById('pde_available').checked,
        brand: document.getElementById('pde_brand').value.trim(),
        maxSolarKw: maxSolarKwRaw === '' ? null : (+maxSolarKwRaw || 0),
        specs
      };
      document.getElementById('productDetailEditor').style.display = 'none';
      render();
    };
    document.getElementById('pde_cancel').onclick = ()=>{
      document.getElementById('productDetailEditor').style.display = 'none';
    };

    const apmOverlay = document.getElementById('addProductModalOverlay');
    if(apmOverlay){
      document.getElementById('apm_cancel').onclick = ()=>{ apmOverlay.style.display='none'; };
      document.getElementById('apm_save').onclick = ()=>{
        const catIdx = +apmOverlay.dataset.cat;
        const cat = adminConfig.productCatalog[catIdx];
        let hasError = false;
        const values = cat.columns.map((col,i)=>{
          const input = document.querySelector(`[data-apmfield="${i}"]`);
          const errEl = document.querySelector(`[data-apmerr="${i}"]`);
          errEl.style.display = 'none';
          const val = input.value.trim();
          if(i===0 && !val){ errEl.textContent = 'هذا الحقل مطلوب'; errEl.style.display = 'block'; hasError = true; }
          if(/سعر/.test(col) && val && isNaN(+val)){ errEl.textContent = 'لازم يكون رقم'; errEl.style.display = 'block'; hasError = true; }
          return val;
        });
        if(hasError){
          document.getElementById('apm_error').textContent = 'راجع الحقول المظلّلة بالأحمر';
          document.getElementById('apm_error').style.display = 'block';
          return;
        }
        { const pc = catPriceCols(cat); if(pc) values[pc.incl] = catInclPrice(values[pc.price], catVatRate()); }
        cat.rows.push(values);
        apmOverlay.style.display = 'none';
        render();
      };
    }
    document.getElementById('pde_useForOthers').onclick = ()=>{
      const preview = document.getElementById('pde_imgpreview');
      const imgUrl = preview.dataset.uploadedUrl || (preview.style.display!=='none' ? preview.src : '');
      if(!imgUrl){ alert('ارفع صورة أولاً قبل ما تشاركها مع موديلات تانية'); return; }
      const [ci,ri] = document.getElementById('pde_target').value.split(':').map(Number);
      const cat = adminConfig.productCatalog[ci];
      const list = document.getElementById('sharedImagePickerList');
      list.innerHTML = cat.rows.map((row,i)=>i===ri?'':`
        <label style="display:flex;align-items:center;gap:8px;padding:4px 0">
          <input type="checkbox" data-sip-row="${i}" style="width:auto">
          <span>${row[0]}</span>
        </label>`).join('');
      document.getElementById('sharedImagePicker').dataset.cat = ci;
      document.getElementById('sharedImagePicker').dataset.img = imgUrl;
      document.getElementById('sharedImagePicker').dataset.sourceRow = ri;
      document.getElementById('sharedImagePicker').style.display = 'block';
    };
    document.getElementById('sip_apply').onclick = ()=>{
      const picker = document.getElementById('sharedImagePicker');
      const ci = +picker.dataset.cat;
      const imgUrl = picker.dataset.img;
      const sourceRow = +picker.dataset.sourceRow;
      const cat = adminConfig.productCatalog[ci];
      cat.productDetails = cat.productDetails || {};
      // the model you started from always gets the image too
      cat.productDetails[sourceRow] = { ...(cat.productDetails[sourceRow]||{}), image: imgUrl };
      let count = 1;
      picker.querySelectorAll('[data-sip-row]:checked').forEach(cb=>{
        const ri = +cb.dataset.sipRow;
        cat.productDetails[ri] = { ...(cat.productDetails[ri]||{}), image: imgUrl };
        count++;
      });
      picker.style.display = 'none';
      document.getElementById('productDetailEditor').style.display = 'none';
      alert(`تم تطبيق الصورة على ${count} موديل. اضغط "حفظ التعديلات" لتثبيتها.`);
      render();
    };
    document.getElementById('sip_cancel').onclick = ()=>{
      document.getElementById('sharedImagePicker').style.display = 'none';
    };
    document.getElementById('admExport').onclick = ()=>{
      const blob = new Blob([JSON.stringify(adminConfig,null,2)],{type:'application/json'});
      const a=document.createElement('a'); a.href=URL.createObjectURL(blob); a.download='holoul-pricing-data.json'; a.click();
    };
    document.getElementById('admImportBtn').onclick = ()=>document.getElementById('admImport').click();
    document.getElementById('admImport').onchange = e=>{
      const file=e.target.files[0]; if(!file) return;
      const reader=new FileReader();
      reader.onload = ()=>{
        try{ adminConfig = normalizeAdminConfig(JSON.parse(reader.result)); render(); alert('تم الاستيراد — اضغط "حفظ التعديلات" لتثبيته على الخادم ✔'); }
        catch(err){ alert('ملف غير صالح'); }
      };
      reader.readAsText(file);
    };
  }
}

function wireOffgridCalc(){
  const retryBtn = document.getElementById('retryLoadOffgrid');
  if(retryBtn){ retryBtn.onclick = ()=>refreshOffgrid(); return; }
  const o = state.offgrid;
  const clientEl = document.getElementById('og_client');
  if(clientEl) clientEl.oninput = e=>{ state.client=e.target.value; const b=document.getElementById('bannerName'); if(b) b.textContent=state.client||'—'; };
  const phoneEl = document.getElementById('og_phone');
  if(phoneEl) phoneEl.oninput = e=>{ state.clientPhone=e.target.value; const b=document.getElementById('bannerPhone'); if(b) b.textContent=state.clientPhone||'—'; };
  // Load profile (method, appliances, direct kWh) editing never calls the
  // pricing engine directly anymore — every edit here only mutates local
  // state and marks offgridLoadsConfirmed=false. The engine (which re-sizes
  // the inverter/battery/panels and rebuilds the BOM+price) only runs when
  // the person presses "تأكيد ملف الأحمال", via markLoadsDirty()/local
  // helpers below. This avoids re-running the whole quote on every keystroke.
  function markLoadsDirty(){
    offgridLoadsConfirmed = false;
    const banner = document.getElementById('og_loads_dirty_banner');
    if(banner) banner.style.display = '';
  }
  function updateLiveTotal(){
    const totalEl = document.getElementById('og_live_total');
    if(totalEl) totalEl.innerHTML = `إجمالي الاستهلاك اليومي (حسب المُدخل الآن): <b>${fmt1(computeLocalDailyKwh(o.appliances))}</b> كيلوواط/ساعة`;
  }
  document.querySelectorAll('[data-ogmethod]').forEach(b=>b.onclick=()=>{ o.method=b.dataset.ogmethod; markLoadsDirty(); render(); });
  const dayEl = document.getElementById('og_daykwh');
  const nightEl = document.getElementById('og_nightkwh');
  const updSplit = ()=>{
    o.dailyKwh = (+o.dayKwh||0) + (+o.nightKwh||0);
    const t = document.getElementById('og_split_total');
    if(t) t.innerHTML = `الإجمالي اليومي: <b>${fmt1(o.dailyKwh)}</b> كيلوواط/ساعة`;
    markLoadsDirty();
  };
  if(dayEl) dayEl.oninput = e=>{ if(o.nightKwh==null) o.nightKwh=(+o.dailyKwh||0)/2; o.dayKwh = +e.target.value || 0; updSplit(); };
  if(nightEl) nightEl.oninput = e=>{ if(o.dayKwh==null) o.dayKwh=(+o.dailyKwh||0)/2; o.nightKwh = +e.target.value || 0; updSplit(); };
  const autoEl = document.getElementById('og_autonomy');
  const confirmAutonomy = ()=>{
    const v = autoEl.value.trim();
    o.autonomyDays = v === '' ? 0 : Math.max(0, +v || 0);
    autoEl.value = o.autonomyDays;
    scheduleRefreshOffgrid(0);
  };
  if(autoEl){
    autoEl.onkeydown = e=>{ if(e.key === 'Enter'){ e.preventDefault(); confirmAutonomy(); } };
  }
  const autoConfirmBtn = document.getElementById('ogAutonomyConfirm');
  if(autoConfirmBtn) autoConfirmBtn.onclick = confirmAutonomy;
  const confirmLoadsBtn = document.getElementById('ogConfirmLoads');
  if(confirmLoadsBtn) confirmLoadsBtn.onclick = ()=>{ scheduleRefreshOffgrid(0); };
  const panelEl = document.getElementById('og_panel');
  if(panelEl) panelEl.onchange = e=>{ o.panelIdx = +e.target.value; scheduleRefreshOffgrid(); };
  const invBrandEl = document.getElementById('og_inverter_brand');
  if(invBrandEl) invBrandEl.onchange = e=>{
    o.inverterBrand = e.target.value || '';
    // a brand filter change can orphan the currently-picked exact inverter model
    if(o.inverterModel && !cachedInverterModelOptions.some(m=>m.model===o.inverterModel && (!o.inverterBrand || m.brand===o.inverterBrand))){
      o.inverterModel = null;
    }
    scheduleRefreshOffgrid(0);
  };
  const invModelEl = document.getElementById('og_inverter_model');
  if(invModelEl) invModelEl.onchange = e=>{ o.inverterModel = e.target.value || null; scheduleRefreshOffgrid(0); };
  const battVoltEl = document.getElementById('og_battery_voltage');
  if(battVoltEl) battVoltEl.onchange = e=>{
    o.batteryVoltage = +e.target.value;
    // the previously-picked exact size(Ah) model may not exist at the new voltage class — drop back to "auto" rather than silently keep an invalid/mismatched model selected
    if(o.batteryModel && !cachedBatteryModelOptions.some(m=>m.model===o.batteryModel && m.stdVoltage==o.batteryVoltage && (!o.batteryBrand || m.brand===o.batteryBrand))){
      o.batteryModel = null;
    }
    scheduleRefreshOffgrid(0);
  };
  const battBrandEl = document.getElementById('og_battery_brand');
  if(battBrandEl) battBrandEl.onchange = e=>{
    o.batteryBrand = e.target.value || '';
    // same idea — a brand filter change can orphan the currently-picked exact model
    if(o.batteryModel && !cachedBatteryModelOptions.some(m=>m.model===o.batteryModel && m.stdVoltage==o.batteryVoltage && (!o.batteryBrand || m.brand===o.batteryBrand))){
      o.batteryModel = null;
    }
    scheduleRefreshOffgrid(0);
  };
  const battModelEl = document.getElementById('og_battery_model');
  if(battModelEl) battModelEl.onchange = e=>{ o.batteryModel = e.target.value || null; scheduleRefreshOffgrid(0); };
  document.querySelectorAll('[data-ogapp]').forEach(inp=>{
    inp.oninput = ()=>{
      const i = +inp.dataset.ogapp, f = inp.dataset.af;
      o.appliances[i][f] = (f==='name') ? inp.value : (+inp.value||0);
      markLoadsDirty();
      updateLiveTotal();
    };
  });
  document.querySelectorAll('[data-ogdelapp]').forEach(b=>b.onclick=()=>{
    o.appliances.splice(+b.dataset.ogdelapp,1); markLoadsDirty(); render();
  });
  const addBtn = document.getElementById('ogAddAppliance');
  if(addBtn) addBtn.onclick = ()=>{ o.appliances.push({name:'جهاز جديد',watts:100,dayHours:2,nightHours:2,qty:1}); markLoadsDirty(); render(); };
  const addPresetBtn = document.getElementById('ogAddPresetAppliance');
  if(addPresetBtn) addPresetBtn.onclick = ()=>{
    const sel = document.getElementById('ogAppliancePreset');
    const preset = activeAppliancePresets()[+sel.value];
    if(!preset) return;
    o.appliances.push({name:preset.name, watts:preset.watts, dayHours:preset.dayHours, nightHours:preset.nightHours, qty:1, surgeMultiplier:preset.surgeMultiplier});
    markLoadsDirty(); render();
  };
  wireAdminInfo(()=>scheduleRefreshOffgrid(0));
  // Manual BOM-quantity overrides (panel/inverter/battery/structure) — lets
  // the rep/engineer raise or lower a calculated quantity based on their
  // technical read of the site, without touching the underlying inputs.
  if(!o.qtyOverrides) o.qtyOverrides = { panel:null, inverter:null, battery:null, structure:null };
  document.querySelectorAll('[data-qtyoverride]').forEach(inp=>{
    inp.onchange = ()=>{
      const key = inp.dataset.qtyoverride;
      const val = +inp.value;
      o.qtyOverrides[key] = (inp.value !== '' && isFinite(val) && val > 0) ? Math.round(val) : null;
      scheduleRefreshOffgrid(0);
    };
  });
  document.querySelectorAll('[data-qtyreset]').forEach(b=>{
    b.onclick = ()=>{
      o.qtyOverrides[b.dataset.qtyreset] = null;
      scheduleRefreshOffgrid(0);
    };
  });
  // Supply-only vs supply+install, and per-item on/off toggles for the off-grid BOM
  if(!o.toggles) o.toggles = { panel:true, inverter:true, battery:true, structure:true, cabling:true, install:true };
  document.querySelectorAll('[data-ogtgl]').forEach(c=>{
    c.onchange = ()=>{ o.toggles[c.dataset.ogtgl] = c.checked; scheduleRefreshOffgrid(0); };
  });
  document.querySelectorAll('[data-ogpreset]').forEach(b=>{
    b.onclick = ()=>{
      o.toggles = (b.dataset.ogpreset === 'materials')
        ? { panel:true, inverter:true, battery:true, structure:false, cabling:false, install:false }
        : { panel:true, inverter:true, battery:true, structure:true, cabling:true, install:true };
      scheduleRefreshOffgrid(0);
    };
  });
}

function wireOngridCalc(){
  const retryBtn = document.getElementById('retryLoadOngrid');
  if(retryBtn){ retryBtn.onclick = ()=>refreshOngrid(); return; }
  const n = state.ongrid;
  const clientEl = document.getElementById('ng_client');
  if(clientEl) clientEl.oninput = e=>{ state.client=e.target.value; const b=document.getElementById('bannerName'); if(b) b.textContent=state.client||'—'; };
  const phoneEl = document.getElementById('ng_phone');
  if(phoneEl) phoneEl.oninput = e=>{ state.clientPhone=e.target.value; const b=document.getElementById('bannerPhone'); if(b) b.textContent=state.clientPhone||'—'; };
  document.querySelectorAll('[data-ngmethod]').forEach(b=>b.onclick=()=>{ n.method=b.dataset.ngmethod; scheduleRefreshOngrid(0); });
  const billEl = document.getElementById('ng_bill');
  if(billEl) billEl.oninput = e=>{ n.billSar = +e.target.value || 0; scheduleRefreshOngrid(); };
  const kwhEl = document.getElementById('ng_kwh');
  if(kwhEl) kwhEl.oninput = e=>{ n.monthlyKwh = +e.target.value || 0; scheduleRefreshOngrid(); };
  const kwEl = document.getElementById('ng_kw');
  if(kwEl) kwEl.oninput = e=>{ n.systemKw = +e.target.value || 0; scheduleRefreshOngrid(); };
  const panelEl = document.getElementById('ng_panel');
  if(panelEl) panelEl.onchange = e=>{ n.panelIdx = +e.target.value; scheduleRefreshOngrid(); };
  wireAdminInfo(()=>scheduleRefreshOngrid(0));
}

/* تنقّل الهيدر الموحّد داخل نفس الصفحة: تغيّر الـ hash بيفتح الشاشة المطلوبة من غير إعادة تحميل */
function applyHashRoute(r){
  let view = r.view;
  if(view === 'feas' && !currentQuote()){ view = 'calc'; r = {view:'calc', sys: state.calcSystem}; }
  if(r.sys){
    state.calcSystem = r.sys;
    if(r.sys==='offgrid' && !cachedOffgridQuote && !offgridLoading) refreshOffgrid();
    if(r.sys==='ongrid' && !cachedOngridQuote && !ongridLoading) refreshOngrid();
  }
  if(view==='products'){ cachedProductCatalog = null; productCatalogError = null; selectedProduct = null; productsNav = 'categories'; selectedCategoryIdx = null; }
  if(view==='portfolio'){ cachedPortfolio = null; portfolioError = null; }
  currentView = view;
  render();
  window.scrollTo({top:0, behavior:'smooth'});
}
window.addEventListener('hashchange', ()=>{ const r = parseHashRoute(); if(r) applyHashRoute(r); });

/* يخلّي العنصر النشط في الهيدر والـ hash في العنوان مطابقين للشاشة الحالية (بيتنادى من render) */
// زرّا «عرض سعر» و«واتساب» العائمين: للزائر فقط في صفحات المنتجات وعروض الأسعار
function syncFabs(){
  const bar = document.querySelector('.fab-bar'); if(!bar) return;
  let staff = repAuthed || adminAuthed;
  try{ staff = staff || !!HoloulAuth.read(); }catch(e){}
  const pages = ['calc','feas','ready','ready-detail','products','irrigation-quick'];
  bar.style.display = (!staff && pages.includes(currentView)) ? '' : 'none';
}
function syncHeaderRoute(){
  let key = null, hash = null;
  if(currentView==='calc'){
    const t = {irrigation:['calc:solarpump','#Calc=SolarPump'], offgrid:['calc:offgrid','#Calc=OffGrid'], ongrid:['calc:ongrid','#Calc=OnGrid']}[state.calcSystem] || ['calc:solarpump','#Calc=SolarPump'];
    key = t[0]; hash = t[1];
  }
  else if(currentView==='feas'){ key='feas'; hash='#Feasibility'; }
  else if(currentView==='products'){ key='products'; hash='#Products'; }
  else if(currentView==='portfolio'){ key='portfolio'; hash='#Portfolio'; }
  else if(currentView==='admin'){ key='admin'; hash='#admin'; }
  try{ if(window.HLHeader) HLHeader.setActive(key); }catch(e){}
  try{
    const cur = String(window.location.hash||'');
    if(hash){ if(cur.toLowerCase() !== hash.toLowerCase()) history.replaceState(null, '', window.location.pathname + window.location.search + hash); }
    else if(cur){ history.replaceState(null, '', window.location.pathname + window.location.search); }
  }catch(e){}
}

document.querySelectorAll('nav.tabs button').forEach(btn=>{
  btn.onclick = ()=>{
    document.querySelectorAll('nav.tabs button').forEach(b=>b.classList.remove('active'));
    btn.classList.add('active');
    currentView = btn.dataset.view;
    if(currentView==='ready'){ cachedReadySystems = null; readySystemsError = null; }
    if(currentView==='products'){ cachedProductCatalog = null; productCatalogError = null; selectedProduct = null; productsNav = 'categories'; selectedCategoryIdx = null; }
    if(currentView==='portfolio'){ cachedPortfolio = null; portfolioError = null; }
    render();
  };
});

/* إخفاء/إظهار عناصر الواجهة حسب الصلاحية (التنفيذ الفعلي في السيرفر — ده للعرض فقط) */
function applyNavByAccess(){
  try{
    const adminBtn = document.querySelector('nav.tabs [data-view="admin"]');
    if(adminBtn) adminBtn.style.display = HoloulAuth.token('admin') ? '' : 'none';
    if(window.HLHeader) HLHeader.refresh();
  }catch(e){}
}
function showRepBadge(){
  applyNavByAccess();
  const badge = document.getElementById('repNameBadge');
  const logoutBtn = document.getElementById('repLogoutBtn');
  const productsBtn = document.getElementById('productsNavBtn');
  // products tab is public — visible to everyone regardless of login state
  if(repAuthed && repDisplayName){
    badge.textContent = '👤 ' + repDisplayName;
    badge.style.display = 'inline';
    logoutBtn.style.display = 'inline-block';
  } else if(guestMode){
    badge.textContent = '🖥️ تسعير مباشر (بدون مندوب)';
    badge.style.display = 'inline';
    logoutBtn.style.display = 'inline-block';
  } else {
    badge.style.display = 'none';
    logoutBtn.style.display = 'none';
  }
}
document.getElementById('repLogoutBtn').onclick = ()=>{
  if(HoloulAuth.read()){ HoloulAuth.logout(); return; }
  repAuthed = false; repUsername = null; repTokenMem = null; repDisplayName = null; repPermissions = {};
  guestMode = false; guestRegistered = false;
  sessionStorage.removeItem('holoul_rep_session');
  localStorage.removeItem(REP_REMEMBER_KEY);
  state.client = ''; state.clientPhone = '';
  showRepBadge();
  render();
};
showRepBadge();

async function refresh(){
  quoteLoading = true;
  render();
  await refreshQuote();
  quoteLoading = false;
  render();
  maybeAskUpsize();
}
let refreshTimer = null;
/* معلومات الأدمن الإضافية: فك القفل بالباسورد → طيّ/فتح بدون باسورد → قفل بيرجّع طلب الباسورد */
function setAdminInfoCollapsed(v){
  adminInfoCollapsed = v;
  const body = document.getElementById('adminInfoBody'), caret = document.getElementById('adminInfoCaret');
  if(body) body.style.display = v ? 'none' : '';
  if(caret) caret.textContent = v ? '◀' : '▼';
}
function wireAdminInfo(onUnlocked){
  const head = document.getElementById('adminInfoTrigger');
  if(head){
    if(!adminInfoUnlocked) head.onclick = ()=>adminPasswordGate(()=>{ adminInfoUnlocked=true; adminInfoCollapsed=false; onUnlocked(); });
    else head.onclick = ()=>setAdminInfoCollapsed(!adminInfoCollapsed);
  }
  const col = document.getElementById('collapseAdminInfo');
  if(col) col.onclick = ()=>{ setAdminInfoCollapsed(true); if(head) head.scrollIntoView({block:'nearest', behavior:'smooth'}); };
  const lock = document.getElementById('lockAdminInfo');
  if(lock) lock.onclick = ()=>{ adminInfoUnlocked=false; adminInfoCollapsed=false; render(); };
}

function scheduleRefresh(delay = 220){
  if(refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = setTimeout(()=>{
    refreshTimer = null;
    refresh();
  }, delay);
}

async function refreshOffgrid(){
  offgridLoading = true;
  render();
  await refreshOffgridQuote();
  offgridLoading = false;
  render();
}
let refreshOffgridTimer = null;
function scheduleRefreshOffgrid(delay = 220){
  if(refreshOffgridTimer) clearTimeout(refreshOffgridTimer);
  refreshOffgridTimer = setTimeout(()=>{ refreshOffgridTimer = null; refreshOffgrid(); }, delay);
}

async function refreshOngrid(){
  ongridLoading = true;
  render();
  await refreshOngridQuote();
  ongridLoading = false;
  render();
}
let refreshOngridTimer = null;
function scheduleRefreshOngrid(delay = 220){
  if(refreshOngridTimer) clearTimeout(refreshOngridTimer);
  refreshOngridTimer = setTimeout(()=>{ refreshOngridTimer = null; refreshOngrid(); }, delay);
}

/* ===== عرض سعر جديد من الـ CRM (نافذة مدمجة iframe أو تبويب كامل) =====
   الـ CRM بيكتب مفتاح مؤقت (دقيقتين) فيه اسم/جوال العميل + جلسة اللي فاتح (أدمن أو مندوب).
   الجوال بيتقفل لأن ربط العرض بالعميل بيتم بالجوال. */
const CRM_NEWQUOTE_KEY = 'holoul_crm_newquote_v1';
let embedLockPhone = false, embedLockName = false, embedAdminToken = null;
function applyCrmNewQuoteHandoff(){
  let h = null;
  try{
    h = JSON.parse(localStorage.getItem(CRM_NEWQUOTE_KEY)||'null');
    localStorage.removeItem(CRM_NEWQUOTE_KEY);
  }catch(e){ h = null; }
  if(!h || !h.ts || Date.now() - h.ts > 2*60*1000) return false;
  state.client = h.name || '';
  state.clientPhone = h.phone || '';
  embedLockPhone = !!h.phone;
  embedLockName = h.kind === 'cart' && !!h.name;
  if(h.role === 'admin' && h.token){
    embedAdminToken = h.token;
    repUsername = 'admin'; repTokenMem = null; repDisplayName = 'الأدمن'; repAuthed = true;
  } else if(h.token){
    repUsername = h.username || h.displayName || 'rep'; repTokenMem = h.token; repDisplayName = h.displayName || ''; repAuthed = true;
  }
  try{
    history.replaceState(null, '', location.pathname + location.search);
    if(/[?&]embed=1/.test(location.search)) document.documentElement.classList.add('embed-mode');
    const lock = ()=>{
      if(!embedLockPhone) return;
      ['in_phone','og_phone','ng_phone','cartQuoteClientPhone'].forEach(id=>{
        const el = document.getElementById(id);
        if(el){ el.readOnly = true; el.title = 'رقم العميل مقفول — العرض بيتربط بالعميل برقمه'; el.style.background = '#F6F8F7'; }
      });
      // اسم العميل في عرض السلة: مقفول لو جاي من الـ CRM (الحفظ بيحدّث اسم العميل في القاعدة)
      if(embedLockName){
        const nm = document.getElementById('cartQuoteClientName');
        if(nm){ nm.readOnly = true; nm.title = 'اسم العميل مقفول — جاي من الـ CRM'; nm.style.background = '#F6F8F7'; }
      }
    };
    const w0 = wire; wire = function(){ w0(); lock(); };
  }catch(e){}
  // سلة منتجات: افتح قائمة المنتجات (مش حاسبة الضخ) وجهّز بيانات العميل لصفحة عرض السلة
  if(h.kind === 'cart'){
    cartClientName = h.name || '';
    cartClientPhone = h.phone || '';
    productsNav = 'categories';
    currentView = 'products';
    document.querySelectorAll('nav.tabs button').forEach(b => b.classList.toggle('active', b.dataset.view === 'products'));
    // تعديل عرض سلة محفوظ (زر "تعديل (مراجعة جديدة)" في الـ CRM): حمّل بنوده وخصمه بعد ما الكتالوج يجهز
    if(h.editQuote && h.editQuote.snapshot && Array.isArray(h.editQuote.snapshot.items)){
      const eq = h.editQuote;
      let tries = 0;
      const t0 = setInterval(()=>{
        tries++;
        const ready = (typeof cachedProductCatalog !== 'undefined' && cachedProductCatalog && cachedProductCatalog.length);
        if(!ready && tries < 40) return;
        clearInterval(t0);
        try{
          cartLoadPrev({ snapshot: eq.snapshot, client_name: eq.client_name, final_total: eq.final_total });
          const b = document.createElement('div');
          b.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:99999;background:#0B7A66;color:#fff;padding:9px 14px;text-align:center;font:600 13.5px Cairo,sans-serif;direction:rtl;cursor:pointer;';
          b.textContent = '✏️ تم تحميل عرض ' + (eq.ref_code || '') + ' للتعديل — أي طباعة أو حفظ بعد التعديل هيتسجل كمراجعة جديدة (اضغط لإخفاء)';
          b.onclick = ()=>b.remove();
          document.body.appendChild(b);
          setTimeout(()=>b.remove(), 12000);
        }catch(e){ console.warn('cart edit load failed', e); }
      }, 200);
    }
  }
  showRepBadge();
  return true;
}
let crmNewQuoteMode = false;
try{ crmNewQuoteMode = applyCrmNewQuoteHandoff(); }catch(e){}
// دخول موحّد: الأدمن بيستخدم الحاسبة بتوكن الأدمن (نفس مسار الـ CRM — العروض بتتسجّل باسم الأدمن)
if(!crmNewQuoteMode && !repAuthed){
  try{
    const _at = HoloulAuth.token('admin');
    if(_at){ embedAdminToken = _at; repUsername = 'admin'; repTokenMem = null; repDisplayName = 'الأدمن'; repAuthed = true; showRepBadge(); }
  }catch(e){}
}
// خيار إضافي: لو الحاسبة اتفتحت من زر "تعديل (مراجعة جديدة)" في الـ CRM، حمّل العرض قبل أول حساب
if(!crmNewQuoteMode){ try{ applyCrmEditHandoff(); }catch(e){} }
refresh();

// If the admin previously checked "remember me", silently restore that
// session in the background (needs a round-trip to re-fetch adminConfig,
// so it can't happen synchronously like the rep restore above does).
(async function restoreRememberedAdminSession(){
  let saved;
  try{ saved = JSON.parse(localStorage.getItem(ADMIN_REMEMBER_KEY)||'null'); }catch(e){ saved = null; }
  let fromRememberMe = true;
  if(!saved || !saved.token || saved.expiresAt <= Date.now()){
    if(saved) localStorage.removeItem(ADMIN_REMEMBER_KEY);
    // No "remember me on this device" session here — but the admin may have
    // just logged in over on crm.html; pick that session up instead so they
    // don't have to type the password again on this page too.
    const shared = readSharedAdminSession();
    if(!shared) return;
    saved = { token: shared }; fromRememberMe = false;
  }
  try{
    adminTokenMem = saved.token;
    const data = await callEngine('admin-config', { adminToken: adminTokenMem });
    adminConfig = normalizeAdminConfig(data.config); adminAuthed = true;
    if(!fromRememberMe) shareAdminSession(adminTokenMem); // refresh our copy's exp tracking either way
    render();
  }catch(e){
    adminTokenMem = null; adminAuthed = false;
    if(fromRememberMe) localStorage.removeItem(ADMIN_REMEMBER_KEY); // token expired/invalidated server-side — stop retrying
    // السيرفر هو الحكم: لو التوكن مرفوض فعلًا بيتمسح، لو بس عطل مؤقت (شبكة/500) الجلسة بتفضل زي ما هي
    adminLoadFailed = true;
    adminLoadErr = (e && (e.stack ? String(e.message||e)+' @ '+String(e.stack).split('\n').slice(1,3).join(' | ').trim() : (e.message||e))) || String(e);
    console.error('[admin-load]', e);
    HoloulAuth.refresh().then(()=>{ try{ applyNavByAccess(); render(); }catch(_){} });
  }
})();


// Esc بيقفل لوحة التصفية (موبايل)
document.addEventListener('keydown', e=>{ if(e.key==='Escape' && typeof facetSheetOpen !== 'undefined' && facetSheetOpen){ facetSheetOpen = false; render(); } });
