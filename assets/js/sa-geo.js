/* المناطق الإدارية الـ13 (نظام المناطق 1992) ومدنها/محافظاتها + قائمة اختيار متسلسلة: منطقة ← مدينة ← تقسيم أصغر (اختياري)
   القيمة المخزنة في region/city/district هي نفس الاسم العربي. */
(function(w){
  'use strict';
  var split = function(s){ return s.split('،'); };
  var CITIES = {
    'منطقة الرياض': split('الرياض،الدرعية،الخرج،الدوادمي،المجمعة،القويعية،وادي الدواسر،السليل،الأفلاج،الزلفي،شقراء،حوطة بني تميم،عفيف،المزاحمية،ضرماء،رماح،ثادق،حريملاء،الحريق،الغاط،مرات،الدلم،الرين'),
    'منطقة مكة المكرمة': split('مكة المكرمة،جدة،الطائف،القنفذة،الليث،رابغ،الجموم،خليص،الكامل،الخرمة،رنية،تربة،المويه،ميسان،أضم،العرضيات،بحرة'),
    'منطقة المدينة المنورة': split('المدينة المنورة،ينبع،العلا،مهد الذهب،الحناكية،بدر،خيبر،العيص،وادي الفرع'),
    'منطقة القصيم': split('بريدة،عنيزة،الرس،المذنب،البكيرية،البدائع،الأسياح،النبهانية،عيون الجواء،رياض الخبراء،الشماسية،عقلة الصقور،ضرية،أبانات'),
    'المنطقة الشرقية': split('الدمام،الأحساء،حفر الباطن،الجبيل،القطيف،الخبر،الظهران،الخفجي،رأس تنورة،بقيق،النعيرية،قرية العليا،العديد،البيضاء'),
    'منطقة عسير': split('أبها،خميس مشيط،بيشة،النماص،محايل عسير،سراة عبيدة،تثليث،رجال ألمع،أحد رفيدة،ظهران الجنوب،بلقرن،المجاردة،بارق،تنومة،طريب،الحرجة،البرك،الأمواه'),
    'منطقة تبوك': split('تبوك،الوجه،ضباء،تيماء،أملج،حقل،البدع'),
    'منطقة حائل': split('حائل،بقعاء،الغزالة،الشنان،الحائط،السليمي،الشملي،موقق،سميراء'),
    'منطقة الحدود الشمالية': split('عرعر،رفحاء،طريف،العويقيلة'),
    'منطقة جازان': split('جازان،صبيا،أبو عريش،صامطة،الحرث،ضمد،الريث،بيش،فرسان،الدائر،أحد المسارحة،العيدابي،العارضة،الدرب،هروب،فيفا،الطوال'),
    'منطقة نجران': split('نجران،شرورة،حبونا،بدر الجنوب،يدمة،ثار،خباش'),
    'منطقة الباحة': split('الباحة،بلجرشي،المندق،المخواة،العقيق،قلوة،القرى،غامد الزناد،الحجرة،بني حسن'),
    'منطقة الجوف': split('سكاكا،القريات،دومة الجندل،طبرجل')
  };
  var SEED_DISTRICTS = { 'وادي الدواسر': ['الجوبا','الشمالية','طريق خميس'] };
  var OTHER = '__other__';
  var regionOf = function(city){ return Object.keys(CITIES).filter(function(r){ return CITIES[r].indexOf(city) >= 0; })[0] || ''; };

  function el(tag, attrs, text){ var e = document.createElement(tag); for(var k in attrs||{}) e.setAttribute(k, attrs[k]); if(text != null) e.textContent = text; return e; }
  function opt(value, label){ return el('option', {value:value}, label); }

  /* host: عنصر فاضي. opts: {value:{region,city,district}, districts: Promise<{city:[..]}>} — بيرجّع {get(), set(v)} */
  function picker(host, opts){
    opts = opts || {};
    var extra = {};
    host.classList.add('grid2');
    var mk = function(label){ var d = el('div'); d.appendChild(el('label', {}, label)); var s = el('select'); var i = el('input', {type:'text', maxlength:'60'}); i.style.display = 'none'; i.style.marginTop = '6px'; d.appendChild(s); d.appendChild(i); host.appendChild(d); return {s:s, i:i}; };
    var R = mk('المنطقة'), C = mk('المدينة / المحافظة'), D = mk('التقسيم الأصغر (اختياري)');
    var val = function(f){ return f.s.value === OTHER ? f.i.value.trim() : f.s.value; };
    function fill(f, items, current, otherLabel){
      f.s.textContent = ''; f.s.appendChild(opt('', '— اختر —'));
      items.forEach(function(x){ f.s.appendChild(opt(x, x)); });
      if(current && items.indexOf(current) < 0) f.s.appendChild(opt(current, current));
      if(otherLabel) f.s.appendChild(opt(OTHER, otherLabel));
      f.s.value = current || '';
      f.i.style.display = 'none'; f.i.value = '';
    }
    function fillCities(current){
      var r = R.s.value;
      if(r){ fill(C, CITIES[r] || [], current, 'مدينة/قرية تانية (اكتبها)'); return; }
      fill(C, [], current, 'مدينة/قرية تانية (اكتبها)');
      var other = C.s.lastChild;
      Object.keys(CITIES).forEach(function(k){ var g = el('optgroup', {label:k}); CITIES[k].forEach(function(x){ g.appendChild(opt(x, x)); }); C.s.insertBefore(g, other); });
      C.s.value = current || '';
    }
    function fillDistricts(current){
      var city = val(C), list = (SEED_DISTRICTS[city] || []).slice();
      (extra[city] || []).forEach(function(x){ if(list.indexOf(x) < 0) list.push(x); });
      fill(D, list, current, '➕ اسم جديد');
      D.s.disabled = !city;
    }
    function set(v){
      v = v || {};
      var region = v.region || regionOf(v.city);
      fill(R, Object.keys(CITIES), region);
      fillCities(v.city || '');
      fillDistricts(v.district || '');
    }
    var toggle = function(f){ f.i.style.display = f.s.value === OTHER ? '' : 'none'; if(f.s.value === OTHER) f.i.focus(); };
    R.s.onchange = function(){ var c = C.s.value; fillCities(regionOf(c) === R.s.value ? c : ''); fillDistricts(''); };
    C.s.onchange = function(){ toggle(C); var r = regionOf(C.s.value); if(r && r !== R.s.value){ var c = C.s.value; R.s.value = r; fillCities(c); } fillDistricts(''); };
    C.i.oninput = function(){ D.s.disabled = !val(C); };
    D.s.onchange = function(){ toggle(D); };
    set(opts.value);
    if(opts.districts) opts.districts.then(function(m){ extra = m || {}; if(D.s.value !== OTHER) fillDistricts(D.s.value); }).catch(function(){});
    return { get: function(){ return {region: R.s.value || null, city: val(C) || null, district: val(D) || null}; }, set: set };
  }
  w.HoloulGeo = { CITIES: CITIES, regionOf: regionOf, picker: picker };
  if(typeof module !== 'undefined') module.exports = w.HoloulGeo;
})(typeof window !== 'undefined' ? window : globalThis);
