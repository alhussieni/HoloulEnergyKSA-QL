/* إشعار المتصل (أندرويد) — واجهة لأي مندوب/أدمن مسجّل دخول: إنشاء مفتاح لهاتفه، عرض أجهزته، إلغاؤها، وتجربة الرقم.
   لا يلمس بقية النظام: يضيف زرًا بجانب «خروج» ويفتح نافذة. المفتاح يظهر مرة واحدة في الذاكرة فقط (لا localStorage). */
(function (w) {
  'use strict';
  var d = w.document;
  if (!d || w.__hlCallerUi) return;
  w.__hlCallerUi = true;

  var FN = 'https://xhgwvszdatqlvlgqiikj.supabase.co/functions/v1/caller-lookup';
  var ANON = 'sb_publishable_4qWmgl6fWMpoU6F_o__ykg_Z0Xy_aJY';

  function tok() { var A = w.HoloulAuth; if (!A || !A.token) return null; return A.token('admin') || A.token('rep') || null; }
  function api(body) {
    return fetch(FN, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + ANON, 'apikey': ANON },
      body: JSON.stringify(body)
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok || j.error) throw new Error(j.error || 'تعذّر الاتصال بالسيرفر');
        return j;
      });
    });
  }
  function el(tag, props, kids) {
    var e = d.createElement(tag);
    Object.keys(props || {}).forEach(function (k) {
      if (k === 'style') e.style.cssText = props[k]; else if (k === 'text') e.textContent = props[k]; else e[k] = props[k];
    });
    (kids || []).forEach(function (c) { if (c) e.appendChild(c); });
    return e;
  }
  function copy(text, btn) {
    var done = function () { var o = btn.textContent; btn.textContent = 'تم النسخ ✓'; setTimeout(function () { btn.textContent = o; }, 1500); };
    if (w.navigator.clipboard && w.navigator.clipboard.writeText) { w.navigator.clipboard.writeText(text).then(done, fallback); } else fallback();
    function fallback() {
      var t = el('textarea', { value: text, style: 'position:fixed;opacity:0' }); d.body.appendChild(t); t.select();
      try { d.execCommand('copy'); done(); } catch (e) { /* المستخدم ينسخ يدويًا */ } t.remove();
    }
  }
  var BTN = 'border:0;border-radius:8px;padding:7px 12px;cursor:pointer;font:600 13px Cairo,system-ui,sans-serif;background:#155E85;color:#fff';
  var BTN2 = 'border:1px solid #9bb;border-radius:8px;padding:5px 10px;cursor:pointer;font:600 12px Cairo,system-ui,sans-serif;background:#fff;color:#122436';
  var INP = 'width:100%;box-sizing:border-box;border:1px solid #9bb;border-radius:8px;padding:8px;font:13px Cairo,system-ui,sans-serif;direction:ltr;text-align:left';

  var panel = null;
  function close() { if (panel) { panel.remove(); panel = null; } }

  function open() {
    close();
    var isAndroid = /Android/i.test(w.navigator.userAgent || '');
    panel = el('div', { dir: 'rtl', style: 'position:fixed;inset:0;z-index:100001;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;padding:12px;font-family:Cairo,system-ui,sans-serif' });
    var box = el('div', { style: 'background:#fff;color:#122436;border-radius:14px;max-width:620px;width:100%;max-height:90vh;overflow:auto;padding:16px;line-height:1.7' });
    panel.appendChild(box);
    panel.addEventListener('click', function (e) { if (e.target === panel) close(); });

    box.appendChild(el('h3', { text: '📞 إشعار المتصل (أندرويد)', style: 'margin:0 0 6px' }));
    box.appendChild(el('p', { style: 'margin:0 0 10px;font-size:13px', text: 'لما يتصل بك عميل مسجّل، يظهر على هاتفك إشعار ببياناته وآخر عرض سعر وقيمته. يلزم هاتف أندرويد وتطبيق MacroDroid (أو Tasker). الآيفون غير مدعوم.' }));
    if (!isAndroid) box.appendChild(el('p', { style: 'margin:0 0 10px;font-size:12px;color:#B0432C', text: 'أنت تفتح الصفحة من جهاز غير أندرويد — يمكنك إنشاء المفتاح هنا ونقله للهاتف، والأفضل إنشاؤه من هاتفك مباشرة.' }));

    var listBox = el('div'), newBox = el('div'), msg = el('div', { style: 'font-size:13px;margin:6px 0;color:#B0432C' });
    var labelIn = el('input', { type: 'text', placeholder: 'اسم الجهاز (مثال: جوالي سامسونج)', maxLength: 40, style: INP.replace('direction:ltr;text-align:left', 'direction:rtl;text-align:right') });
    var addBtn = el('button', { type: 'button', text: 'إنشاء مفتاح جديد', style: BTN + ';margin-top:6px' });

    function loadList() {
      listBox.textContent = 'جاري التحميل…';
      api({ action: 'list-keys', token: tok() }).then(function (r) {
        listBox.textContent = '';
        listBox.appendChild(el('div', { style: 'font-weight:700;margin:8px 0 4px', text: r.is_admin ? 'كل الأجهزة المفعّلة' : 'أجهزتك المفعّلة' }));
        if (!r.keys.length) listBox.appendChild(el('div', { style: 'font-size:13px;color:#63736F', text: 'لا توجد أجهزة بعد.' }));
        r.keys.forEach(function (k) {
          var used = k.last_used_at ? new Date(k.last_used_at).toLocaleString('ar-EG') : 'لم يُستخدم بعد';
          var row = el('div', { style: 'display:flex;gap:8px;align-items:center;justify-content:space-between;border-bottom:1px solid #DEE7E4;padding:6px 0;font-size:13px' });
          row.appendChild(el('span', { text: k.label + (r.is_admin ? ' — ' + k.actor : '') + ' · آخر استخدام: ' + used }));
          var rb = el('button', { type: 'button', text: 'إلغاء', style: BTN2 });
          rb.onclick = function () {
            if (!w.confirm('إلغاء هذا الجهاز؟ سيتوقف الإشعار عليه فورًا.')) return;
            api({ action: 'revoke-key', token: tok(), id: k.id }).then(loadList, function (e) { msg.textContent = e.message; });
          };
          row.appendChild(rb); listBox.appendChild(row);
        });
      }, function (e) { listBox.textContent = ''; msg.textContent = e.message; });
    }

    addBtn.onclick = function () {
      msg.textContent = ''; addBtn.disabled = true;
      api({ action: 'issue-key', token: tok(), label: labelIn.value }).then(function (r) {
        addBtn.disabled = false; labelIn.value = ''; showKey(r.key); loadList();
      }, function (e) { addBtn.disabled = false; msg.textContent = e.message; });
    };

    function showKey(key) {
      newBox.textContent = '';
      var bodyTpl = '{"key":"' + key + '","phone":"[call_number]","format":"text"}';
      var card = el('div', { style: 'border:2px solid #155E85;border-radius:10px;padding:10px;margin:10px 0;background:#F2F8FB' });
      card.appendChild(el('div', { style: 'font-weight:700;color:#B0432C', text: '⚠ احفظ هذه البيانات الآن — المفتاح لن يظهر مرة أخرى' }));
      function field(title, value) {
        var row = el('div', { style: 'margin-top:8px' });
        row.appendChild(el('div', { style: 'font-size:12px;color:#63736F', text: title }));
        var inp = el('input', { type: 'text', value: value, readOnly: true, style: INP });
        var cb = el('button', { type: 'button', text: 'نسخ', style: BTN2 + ';margin-top:4px' });
        cb.onclick = function () { copy(value, cb); };
        row.appendChild(inp); row.appendChild(cb); return row;
      }
      card.appendChild(field('الرابط (URL)', FN));
      card.appendChild(field('نص الإرسال (Body) — يُلصق كما هو في MacroDroid', bodyTpl));

      var steps = el('ol', { style: 'font-size:13px;margin:10px 0 0;padding-inline-start:20px' });
      ['ثبّت MacroDroid من Google Play وامنحه الصلاحيات (حالة الهاتف، سجل المكالمات، الإشعارات) واستثنِه من توفير البطارية.',
        'ماكرو جديد ← Trigger: Call ← Incoming Call ← Any Number.',
        'Action: HTTP Request ← POST، الصق الرابط أعلاه، Content-Type: application/json، والصق Body، وفعّل حفظ الرد في متغير نصي باسم msg.',
        'Constraint: المتغير msg ليس فارغًا.',
        'Action: Display Notification ← النص {lv=msg} وأولوية عالية.'
      ].forEach(function (t) { steps.appendChild(el('li', { text: t })); });
      card.appendChild(steps);

      var tr = el('div', { style: 'margin-top:10px' });
      tr.appendChild(el('div', { style: 'font-size:12px;color:#63736F', text: 'جرّب الآن برقم عميل مسجّل (بدون مكالمة):' }));
      var pin = el('input', { type: 'tel', placeholder: '05xxxxxxxx', style: INP });
      var pbtn = el('button', { type: 'button', text: 'جرّب', style: BTN + ';margin-top:4px' });
      var pout = el('pre', { style: 'white-space:pre-wrap;font:13px Cairo,system-ui,sans-serif;margin:6px 0 0;background:#fff;border:1px solid #cde;border-radius:8px;padding:8px;display:none' });
      pbtn.onclick = function () {
        pout.style.display = 'block'; pout.textContent = '…';
        api({ key: key, phone: pin.value, format: 'text' }).catch(function (e) { return { _e: e.message }; }).then(function (r) {
          pout.textContent = r._e ? r._e : (r.message || 'لا يوجد عميل بهذا الرقم (أو غير مسموح لك برؤيته).');
        });
      };
      tr.appendChild(pin); tr.appendChild(pbtn); tr.appendChild(pout);
      card.appendChild(tr);
      newBox.appendChild(card);
    }

    box.appendChild(el('div', { style: 'font-weight:700', text: 'إضافة هاتف جديد' }));
    box.appendChild(labelIn); box.appendChild(addBtn); box.appendChild(msg); box.appendChild(newBox); box.appendChild(listBox);
    var cl = el('button', { type: 'button', text: 'إغلاق', style: BTN2 + ';margin-top:12px' }); cl.onclick = close;
    box.appendChild(cl);
    d.body.appendChild(panel);
    loadList();
  }

  /* ---- الزر: بجانب «خروج» (الهيدر يُرسم ديناميكيًا) ---- */
  function ensureButton() {
    if (d.getElementById('hlCallerBtn')) return;
    if (!tok()) return;                                   // أدمن أو مندوب فقط
    var lo = d.getElementById('logoutBtn');
    if (!lo || !lo.parentNode) return;
    var b = el('button', { id: 'hlCallerBtn', type: 'button', text: '📞 إشعار المتصل', title: 'إشعار بيانات العميل عند اتصاله (أندرويد)' });
    b.className = lo.className || 'btn ghost';
    b.addEventListener('click', open);
    lo.parentNode.insertBefore(b, lo);
  }
  function start() {
    ensureButton();
    var t = null;
    new w.MutationObserver(function () { if (t) return; t = setTimeout(function () { t = null; ensureButton(); }, 300); })
      .observe(d.body, { childList: true, subtree: true });
  }
  if (d.readyState === 'loading') d.addEventListener('DOMContentLoaded', start); else start();
  w.HoloulCallerUi = { open: open };
})(window);
