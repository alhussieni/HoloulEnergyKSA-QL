/* العرض التفصيلي (للأدمن): سعر الوحدة وإجمالي كل بند. مشترك بين الحاسبة والـ CRM.
   fq = {items:[{key,label,type,qty,sell,warranty,on}], sellTotal, netAfterManual, vat, finalTotal}
   - خصم: البنود بأسعارها، والخصم كله (فئة + خاص) سطر واحد.
   - زيادة: بتتوزع على أسعار البنود بنسبتها (مفيش سطر "زيادة"). */
(function(){
  const LUMP = ['install_mech','install_elec','transport','concrete','earth','civil'];
  const r2 = n => Math.round((Number(n)||0)*100)/100;
  const money = n => r2(n).toLocaleString('en-US',{minimumFractionDigits:2, maximumFractionDigits:2});
  const unitTxt = n => (Math.round(n*1000)/1000).toLocaleString('en-US',{minimumFractionDigits:2, maximumFractionDigits:3});
  const esc = s => String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  function parseQty(raw){
    const s = String(raw==null?'':raw).trim();
    const m = s.match(/^#\s*(\d+(?:\.\d+)?)\s*#/) || s.match(/^(\d+(?:\.\d+)?)/);
    return m ? Number(m[1]) : null;
  }
  function rows(fq){
    const items = (fq.items||[]).filter(it => it.on !== false);
    const base = Number(fq.sellTotal)||0, net = Number(fq.netAfterManual)||0;
    const up = net > base + 0.005 && base > 0;
    const out = items.map(it => ({ it, total: r2((Number(it.sell)||0) * (up ? net/base : 1)) }));
    if(up && out.length){ // فرق التقريب على أكبر بند
      const big = out.reduce((a,b)=> b.total > a.total ? b : a);
      big.total = r2(big.total + r2(net) - out.reduce((s,x)=>s+x.total,0));
    }
    return out.map(x => {
      const q = parseQty(x.it.qty), lump = LUMP.includes(x.it.key) || /تركيب|^النقل|خرسان|أعمال|اعمال/.test(x.it.label||'') || !(q > 0);
      return { it: x.it, total: x.total, unit: lump ? null : x.total / q };
    });
  }
  window.quoteDetailedHtml = function(fq, o){
    o = o || {};
    const list = rows(fq), note = it => String((o.notes||{})[it.key||it.label] || '').trim();
    const hasNotes = list.some(x => note(x.it));
    const sum = r2(list.reduce((s,x)=>s+x.total,0)), net = r2(fq.netAfterManual), disc = r2(sum - net);
    const line = (lbl, val, style) => `<div style="display:flex;justify-content:space-between;gap:12px;padding:3px 0;${style||''}"><span>${lbl}</span><span class="num" style="white-space:nowrap">${val} ﷼</span></div>`;
    const vatPct = fq.netAfterManual ? (fq.vat/fq.netAfterManual*100).toFixed(0) : 15;
    return `<table class="bom qd-table"><thead><tr><th>#</th><th>المكونات</th><th>النوع</th><th>العدد</th><th>سعر الوحدة</th><th>الإجمالي</th><th>الضمان</th>${hasNotes?'<th>ملاحظات</th>':''}</tr></thead>
      <tbody>${list.map((x,i)=>`<tr><td>${i+1}</td><td class="bom-label">${esc(x.it.label)}</td><td style="font-size:11px;color:var(--muted)">${esc(x.it.type)}</td><td style="font-size:11px">${esc(String(x.it.qty==null?'':x.it.qty).replace(/#\s*(-?\d+(?:\.\d+)?)\s*#/g,'$1'))}</td><td class="num" style="font-size:11px;white-space:nowrap">${x.unit==null?'—':unitTxt(x.unit)}</td><td class="num" style="font-weight:700;white-space:nowrap">${money(x.total)}</td><td style="font-size:11px">${esc(x.it.warranty)}</td>${hasNotes?`<td style="font-size:11px">${esc(note(x.it))}</td>`:''}</tr>`).join('')}</tbody></table>
    <div class="note" style="margin-top:10px">
      ${disc > 0.005
        ? line('الإجمالي قبل الخصم (قبل الضريبة)', money(sum))
          + line('إجمالي الخصم' + (o.discountNote ? ` <span style="color:var(--muted);font-weight:400">(${esc(o.discountNote)})</span>` : ''), '- '+money(disc), 'color:var(--bad);font-weight:700')
          + line('الصافي بعد الخصم (قبل الضريبة)', money(net), 'font-weight:600')
        : line('الإجمالي (قبل الضريبة)', money(sum), 'font-weight:600')}
      ${line(`ضريبة القيمة المضافة (${vatPct}%)`, money(fq.vat))}
      ${line('الإجمالي شامل الضريبة', money(fq.finalTotal), 'font-weight:800')}
    </div>`;
  };
})();
