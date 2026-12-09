// قائمة الكلمات الممنوعة في الأسماء (الاسم الظاهر + اسم المستخدم)
// تقدر تضيف كلمات هنا بسهولة. كل الكلمات تنكتب بدون تشكيل.

// ممنوعة لو جت في أي مكان من الاسم (كلمات طويلة وواضحة ما تجي داخل أسماء عادية)
const SUB = [
  // سب وشتائم
  'منيوك','قحب','شرموط','متناك','عاهر','لوطي','ابنالكلب','ابنالحرام','ولدالحرام','ديوث','خنيث','مخنث','زاني','زانيه','كسمك','كسختك','طيزك',
  // إساءة للدين
  'يلعن','ملعون','لعنالله','لعنه','لعنة','سبالدين','كسدين','يلعندين','زنديق','كافر',
  // عنصرية وكراهية
  'نازي','هتلر','داعش',
  // إنجليزي
  'fuck','shit','bitch','pussy','nigg','whore','slut','cunt','porn','rape','nazi','hitler','asshole','bastard',
];

// ممنوعة لو كانت كلمة كاملة (قصيرة وممكن تجي داخل أسماء عادية مثل «رزق» و«الزبير» و«كسرى»)
const WORD = ['كلب','حمار','زق','خرا','زب','كس','طيز','نيك','حيوان','تيس','بقره','dick','fag','cock','sex'];

// أسماء ما تنفع لحالها (مقدسة) — ممنوعة لو كان الاسم كله هي
const SACRED = ['الله','لله','رب','ربي','الرب','الرسول','رسولالله','النبي','نبي','القران','قران','محمدرسولالله','allah','alah','god','rabb','rasool','rasul','prophet','quran','jesus','yesu'];

// خاص باسم المستخدم (إنجليزي وفرانكو): ممنوعة لو جت في أي مكان منه
const USER_SUB = [
  'fuck','fck','fuk','shit','sh1t','bitch','btch','b1tch','dick','cock','pussy','cunt','nigg','whore','slut','porn','sex','rape','nazi','hitler','asshole','bastard','penis','vagina',
  'kuss','koss','kosom','kosomak','kusom','sharmoot','sharmot','shrmot','sharmoota','gahba','qahba','9a7ba','ga7ba','ka7ba','qa7ba','manyok','manyook','mnyok','metnak','mtnak','ibnalkalb','yl3n','yel3n','yil3n','la3n','mal3oon','kafir','kaafir','zindiq','dayooth','dayoos','looti','lo6i','khanith',
];
// خاص باسم المستخدم: ممنوع لو كان اليوزر كله هي
const USER_WORD = ['kalb','klb','hmar','7mar','7imar','hemar','zq','zeb','zib','zb','tiz','teez','kos','kus','ks','hayawan','7aywan','tees','tais','baqara'];

// أسماء محجوزة ما يقدر أحد ياخذها
const RESERVED = ['admin','admins','owner','mod','mods','moderator','support','system','staff','server','amigo','amigos','amigosgames','official','help','null','undefined','root','discord'];


// ---------------- الفحص ----------------
const norm = s => String(s).toLowerCase().replace(/[\u064B-\u0652\u0640]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
  .replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
const SEP = /[\s._\-*|،,]+/;
const S = SUB.map(norm), W = WORD.map(norm), SA = SACRED.map(norm);
// الاسم الظاهر (وأسماء اللاعبين في الألعاب)
function isBadName(n) {
  const t = norm(n), joined = t.replace(/[\s._\-*|،,]/g, '');
  if (!joined) return false;
  if (S.some(w => joined.includes(w))) return true;
  if (W.includes(joined) || SA.includes(joined)) return true;
  return t.split(SEP).some(w => W.includes(w) || (w.length > 2 && (w.startsWith('ال') || w.startsWith('يا')) && W.includes(w.slice(2))));
}
// اسم المستخدم
function isBadUsername(u) {
  const t = String(u).toLowerCase(), j = t.replace(/[._]/g, ''), noNum = j.replace(/[0-9]+$/, '');
  if (RESERVED.includes(j) || RESERVED.includes(noNum)) return 'reserved';
  if (USER_SUB.some(w => j.includes(w))) return 'bad';
  if (USER_WORD.includes(j) || USER_WORD.includes(noNum) || SA.includes(j) || SA.includes(noNum)) return 'bad';
  return false;
}
// تنظيف نص الشات: الكلمات المسيئة تتبدل بنجوم
const EN = USER_SUB.map(norm);
function badWord(w) {
  const t = norm(w).replace(/[._\-*|]/g, '');
  if (!t) return false;
  if (S.some(x => t.includes(x)) || EN.some(x => x.length > 3 && t.includes(x))) return true;
  if (W.includes(t)) return true;
  for (const pre of ['وال', 'بال', 'فال', 'كال', 'لل', 'ال', 'يا', 'و', 'ب', 'ف']) if (t.length > pre.length + 1 && t.startsWith(pre) && W.includes(t.slice(pre.length))) return true;
  return false;
}
function cleanText(txt) {
  return String(txt || '').replace(/[\u0000-\u001f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, ' ').split(/(\s+)/).map(w => /\s/.test(w) || !badWord(w) ? w : '*'.repeat(Math.min(6, Math.max(3, [...w].length)))).join('');
}
module.exports = { isBadName, isBadUsername, cleanText, LISTS: { SUB, WORD, USER_SUB } };
