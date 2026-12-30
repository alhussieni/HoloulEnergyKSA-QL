// الموظفين المتاحين في قوائم المندوب / المهندس — لإضافة موظف زوّد اسمه هنا
const PROJECT_STAFF = ['م محمود الحسيني'];
// القيمة القديمة خارج القائمة تفضل ظاهرة عشان الحفظ ما يمسحهاش
function staffOptHtml(current){
  const esc = v => String(v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  const names = current && !PROJECT_STAFF.includes(current) ? [current, ...PROJECT_STAFF] : PROJECT_STAFF;
  return '<option value="">-- اختر --</option>' + names.map(n=>`<option value="${esc(n)}" ${n===current?'selected':''}>${esc(n)}</option>`).join('');
}
