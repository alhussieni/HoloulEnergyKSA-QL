/* تنويهات عرض السعر وصلاحيته — مشتركة بين الحاسبة وطباعة العرض من الـ CRM.
   أي عدد أيام في العرض = أيام عمل (الجمعة والسبت إجازة). */
const QUOTE_SUPPLY_DAYS_TXT = 'مدة التوريد التقريبية 3 أيام عمل، وقد تتغير حسب توفر المنتجات وظروف الموقع.';
const QUOTE_VALID_DAYS = 3;

/* خيارات التنويهات من بنود عرض الري */
function quoteTermsOpts(toggles){
  const t = toggles || {};
  const hasInstall = !!(t.civilworks || t.elecworks), hasSupply = !!t.supply;
  return {
    materials: ['panel','inverter','ip65','combiner','cables','mc4','structure','reactor','earth'].some(k=>t[k]),
    start: hasSupply && hasInstall ? 'advance' : (hasSupply || hasInstall ? 'approval' : 'full'),
    installWarranty: hasInstall,
  };
}
/* سطر تجهيز الموقع يظهر بس لو الخرسانة والأعمال المدنية مش داخلين في السعر */
function quoteSitePrepHtml(toggles){
  const t = toggles || {};
  return (t.concrete && t.civilworks) ? '' : 'يقع على عاتق العميل تجهيز الموقع (أعمال الحفر والصب اللازمة) قبل موعد التوريد.<br>';
}
function quoteTermsHtml(o){
  const lines = [];
  if(o.materials !== false){
    lines.push(QUOTE_SUPPLY_DAYS_TXT);
    lines.push({
      advance: 'يبدأ التوريد بعد اعتماد العرض واستلام الدفعة المقدمة.',
      full: 'يبدأ التوريد بعد اعتماد العرض واستلام كامل المبلغ.',
    }[o.start] || 'يبدأ التوريد بعد اعتماد العرض.');
  }
  lines.push('ضمان المنتجات طبقًا لشروط الشركات المصنعة' + (o.installWarranty ? '، وضمان التركيب حسب المدة المذكورة في العرض.' : '.'));
  lines.push('أي أعمال مدنية أو إضافية غير مذكورة في العرض يتم تسعيرها بشكل منفصل.');
  return '<ul class="quote-terms">' + lines.map(l=>'<li>' + l + '</li>').join('') + '</ul>';
}
function quoteValidUntil(from){
  const d = new Date(from);
  for(let n = QUOTE_VALID_DAYS; n > 0; ){
    d.setDate(d.getDate() + 1);
    if(d.getDay() !== 5 && d.getDay() !== 6) n--;
  }
  return d;
}
