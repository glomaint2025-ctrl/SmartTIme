'use strict';
const { halfOf } = require('./subs');
// Gloma's own products, prices and commissions, from the "SmartTime V3" specification (section 5).
// Admin -> Products -> "Gloma products" shows this list and adds what is not in the store yet. It never changes a price that is already there.
const MANUAL = ['manual', '']; // the product page then says "We will contact you"

// plans: [name, code, how it is paid (once, month, ask), price, commission type, commission value, on the site?]
const GLOMA = [
  { code: 'GLOMA-LOAN', name: 'Gloma Loan', type: 'software', cat: 'business', featured: 1, delivery: MANUAL,
    tagline: 'Software to manage your daily loan business.',
    description: 'Gloma Loan is daily loan management software. Keep your customers, loans and daily collections in one system. You pay once.',
    features: ['Daily loan management', 'One payment, no monthly fee'],
    words: {
      si: { tagline: 'දෛනික ණය ව්‍යාපාරය කළමනාකරණය කරන මෘදුකාංගය.', description: 'Gloma Loan කියන්නේ දෛනික ණය කළමනාකරණ මෘදුකාංගයක්. ඔබේ පාරිභෝගිකයන්, ණය සහ දිනපතා එකතු කිරීම් එකම තැනක තබාගන්න. ගෙවන්නේ එක පාරයි.',
        features: ['දෛනික ණය කළමනාකරණය', 'එක ගෙවීමයි, මාසික ගාස්තු නැහැ'] },
      ta: { tagline: 'தினசரி கடன் வணிகத்தை நிர்வகிக்கும் மென்பொருள்.', description: 'Gloma Loan என்பது தினசரி கடன் மேலாண்மை மென்பொருள். உங்கள் வாடிக்கையாளர்கள், கடன்கள், தினசரி வசூல் அனைத்தையும் ஒரே இடத்தில் வைத்திருங்கள். ஒருமுறை மட்டும் செலுத்தினால் போதும்.',
        features: ['தினசரி கடன் மேலாண்மை', 'ஒரே கட்டணம், மாதக் கட்டணம் இல்லை'] },
    },
    plans: [['Full system', 'FULL', 'once', 55000, 'fixed', 10000, 1]] },
  { code: 'WEB-NORMAL', name: 'Normal Website', type: 'website', cat: 'websites', featured: 0, web: 1,
    tagline: 'A clear website for your business.',
    description: 'We design and build a website for your business. It works on phones and computers.',
    features: ['Designed for your business', 'Works on phones and computers'],
    words: {
      si: { tagline: 'ඔබේ ව්‍යාපාරයට පැහැදිලි වෙබ් අඩවියක්.', description: 'ඔබේ ව්‍යාපාරයට ගැළපෙන වෙබ් අඩවියක් අපි සැලසුම් කර හදලා දෙනවා. දුරකථනයේ සහ පරිගණකයේ දෙකේම වැඩ කරනවා.',
        features: ['ඔබේ ව්‍යාපාරයටම සැලසුම් කළ එකක්', 'දුරකථනයේ සහ පරිගණකයේ වැඩ කරනවා'] },
      ta: { tagline: 'உங்கள் வணிகத்திற்கு தெளிவான இணையதளம்.', description: 'உங்கள் வணிகத்திற்கான இணையதளத்தை நாங்கள் வடிவமைத்து உருவாக்குகிறோம். போன், கணினி இரண்டிலும் வேலை செய்யும்.',
        features: ['உங்கள் வணிகத்திற்காக வடிவமைக்கப்பட்டது', 'போன், கணினியில் வேலை செய்யும்'] },
    },
    plans: [['Website', 'NORMAL', 'once', 30000, 'percent', 10, 1]] },
  { code: 'WEB-3D', name: '3D Website', type: 'website', cat: 'websites', featured: 1, web: 1,
    tagline: 'A website with 3D design that people remember.',
    description: 'We design and build a website with 3D graphics and motion for your business. It works on phones and computers.',
    features: ['3D graphics and motion', 'Designed for your business', 'Works on phones and computers'],
    words: {
      si: { tagline: 'මිනිස්සුන්ට මතක හිටින 3D වෙබ් අඩවියක්.', description: '3D රූප සහ චලන තියෙන වෙබ් අඩවියක් ඔබේ ව්‍යාපාරයට අපි සැලසුම් කර හදලා දෙනවා. දුරකථනයේ සහ පරිගණකයේ දෙකේම වැඩ කරනවා.',
        features: ['3D රූප සහ චලන', 'ඔබේ ව්‍යාපාරයටම සැලසුම් කළ එකක්', 'දුරකථනයේ සහ පරිගණකයේ වැඩ කරනවා'] },
      ta: { tagline: 'மனதில் நிற்கும் 3D இணையதளம்.', description: '3D படங்கள், அசைவுகளுடன் உங்கள் வணிகத்திற்கான இணையதளத்தை நாங்கள் வடிவமைத்து உருவாக்குகிறோம். போன், கணினி இரண்டிலும் வேலை செய்யும்.',
        features: ['3D படங்கள், அசைவுகள்', 'உங்கள் வணிகத்திற்காக வடிவமைக்கப்பட்டது', 'போன், கணினியில் வேலை செய்யும்'] },
    },
    plans: [['3D website', '3D', 'once', 59900, 'percent', 10, 1]] },
  // Hidden until an admin has read the texts: they only say what the owner told us (it makes an online shop).
  { code: 'ONLINEXCO', name: 'OnlineXco', type: 'software', cat: 'business', featured: 0, delivery: MANUAL, hidden: 'Check its description first',
    tagline: 'Your own online shop for your business.',
    description: 'OnlineXco is software that gives your business its own online shop. You pay for it every month.',
    features: ['An online shop of your own', 'You pay month by month'],
    words: {
      si: { tagline: 'ඔබේ ව්‍යාපාරයට ඔබේම online shop එකක්.', description: 'OnlineXco කියන්නේ ඔබේ ව්‍යාපාරයට තමන්ගේම online shop එකක් ලබා දෙන මෘදුකාංගයක්. ගෙවන්නේ මාසෙන් මාසෙට.',
        features: ['ඔබේම online shop එකක්', 'මාසෙන් මාසෙට ගෙවීම'] },
      ta: { tagline: 'உங்கள் வணிகத்திற்கு உங்களுக்கே சொந்தமான ஆன்லைன் கடை.', description: 'OnlineXco என்பது உங்கள் வணிகத்திற்குச் சொந்தமாக ஓர் ஆன்லைன் கடையைத் தரும் மென்பொருள். மாதந்தோறும் கட்டணம் செலுத்துவீர்கள்.',
        features: ['உங்களுக்கே சொந்தமான ஆன்லைன் கடை', 'மாதந்தோறும் கட்டணம்'] },
    },
    plans: [['Basic', 'BASIC', 'month', 2999, 'percent', 20, 1], ['Standard', 'STANDARD', 'month', 4999, 'percent', 20, 1], ['Pro', 'PRO', 'month', 14900, 'percent', 20, 1]] },
  { code: 'GLOMA-MIND', name: 'GlomaMind AI', type: 'software', cat: 'ai', featured: 1, delivery: MANUAL,
    tagline: 'AI customer support for WhatsApp and Telegram.',
    description: 'GlomaMind answers your customers’ questions on WhatsApp and Telegram, day and night, using your own business information. When it is not sure, it hands the chat to your staff.',
    features: ['Works on your WhatsApp Business number or Telegram bot', 'Answers from your own price lists, policies and FAQs', 'Understands English, Sinhala and Singlish', 'Shared inbox, so your staff can take over a chat'],
    words: {
      si: { tagline: 'WhatsApp සහ Telegram වලට AI පාරිභෝගික සේවය.', description: 'GlomaMind ඔබේම ව්‍යාපාරික තොරතුරු පාවිච්චි කරලා WhatsApp සහ Telegram එකේ එන ප්‍රශ්නවලට දිවා රෑ පිළිතුරු දෙනවා. විශ්වාස නැති විට කතාබහ ඔබේ කාර්ය මණ්ඩලයට භාර දෙනවා.',
        features: ['ඔබේ WhatsApp Business අංකයේ හෝ Telegram bot එකේ වැඩ කරනවා', 'ඔබේම මිල ලැයිස්තු සහ තොරතුරු වලින් පිළිතුරු', 'ඉංග්‍රීසි, සිංහල සහ සිංග්ලිෂ් තේරෙනවා', 'කාර්ය මණ්ඩලයට කතාබහ භාරගන්න පොදු inbox එකක්'] },
      ta: { tagline: 'WhatsApp, Telegram க்கான AI வாடிக்கையாளர் சேவை.', description: 'GlomaMind உங்கள் வணிகத் தகவல்களைப் பயன்படுத்தி WhatsApp, Telegram இல் வரும் கேள்விகளுக்கு இரவும் பகலும் பதிலளிக்கிறது. உறுதியாகத் தெரியாதபோது உரையாடலை உங்கள் ஊழியர்களிடம் ஒப்படைக்கிறது.',
        features: ['உங்கள் WhatsApp Business எண் அல்லது Telegram bot இல் வேலை செய்யும்', 'உங்கள் விலைப்பட்டியல், தகவல்களிலிருந்து பதில்கள்', 'ஆங்கிலம், சிங்களம், சிங்லிஷ் புரியும்', 'ஊழியர்கள் உரையாடலை ஏற்க பொதுவான inbox'] },
    },
    plans: [['Subscription', 'SUB', 'ask', 0, 'percent', 10, 1]] },
  { code: 'GLOMA-CUSTOM', name: 'Business Management Software', type: 'software', cat: 'business', featured: 0, delivery: MANUAL,
    tagline: 'Software made for the way your business works.',
    description: 'Tell us how your business works and what you want to manage. We plan the system with you and give you a price before any work starts.',
    features: ['Built for your business', 'You know the price before we start'],
    words: {
      si: { tagline: 'ඔබේ ව්‍යාපාරය වැඩ කරන විදිහටම හදන මෘදුකාංග.', description: 'ඔබේ ව්‍යාපාරය වැඩ කරන විදිහ සහ කළමනාකරණය කරන්න ඕන දේවල් අපිට කියන්න. අපි ඔබ එක්ක පද්ධතිය සැලසුම් කරලා, වැඩේ පටන් ගන්න කලින් මිල කියනවා.',
        features: ['ඔබේ ව්‍යාපාරයටම හදන එකක්', 'පටන් ගන්න කලින් මිල දන්නවා'] },
      ta: { tagline: 'உங்கள் வணிகம் செயல்படும் விதத்திற்கேற்ற மென்பொருள்.', description: 'உங்கள் வணிகம் எப்படி செயல்படுகிறது, எதை நிர்வகிக்க வேண்டும் என்று சொல்லுங்கள். உங்களுடன் சேர்ந்து திட்டமிட்டு, வேலை தொடங்கும் முன் விலையைச் சொல்கிறோம்.',
        features: ['உங்கள் வணிகத்திற்காக உருவாக்கப்பட்டது', 'தொடங்கும் முன்பே விலை தெரியும்'] },
    },
    plans: [['Made for you', 'CUSTOM', 'ask', 0, 'percent', 10, 1]] },
];
const CATEGORIES = { business: ['Business Software', 'briefcase'], ai: ['AI Tools', 'sparkle'], websites: ['Websites', 'globe'] };
const WEB = ['manual', '5–7 working days after payment'];
const WEB_ASK = { requirements_prompt: 'Your business name, what you sell or do, colours you like, a link to your logo, and the domain name you want (if any).' };

// What the button would do for each product: add it, fix its texts (Gloma Loan was typed in with another product's texts, OnlineXco was added with none),
// add its new plan (OnlineXco Pro took the place of Premium, which was only an example), or nothing.
async function plan(db) {
  const rows = await db.prepare('SELECT id, name, code, tagline, description, features FROM products').all();
  const hasPro = await db.prepare("SELECT 1 FROM plans pl JOIN products p ON p.id = pl.product_id WHERE p.code = 'ONLINEXCO' AND (pl.code = 'PRO' OR lower(pl.name) = 'pro') LIMIT 1").get();
  // Only when nothing is written yet: texts an admin typed are never replaced.
  const empty = (p) => !p.tagline && !p.description && p.features === '[]';
  return GLOMA.map((g) => {
    const old = rows.find((r) => r.code === g.code) || rows.find((r) => r.name.trim().toLowerCase() === g.name.toLowerCase());
    const pro = !!old && g.code === 'ONLINEXCO' && old.code === g.code && !hasPro;
    return { g, id: old ? old.id : null, pro, todo: !old ? 'add' : (g.code === 'GLOMA-LOAN' && !old.code) || (g.code === 'ONLINEXCO' && empty(old)) ? 'fix' : pro ? 'plan' : '' };
  });
}

const addPlan = (db, pid, i, [name, code, billing, price, ctype, cval, on]) => db.prepare('INSERT INTO plans (product_id, name, code, billing, price, commission_type, commission_value, sort, active, renew_type, renew_value) VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(pid, name, code, billing, price, ctype, cval, i, on, ...halfOf(ctype, cval));
// Adds OnlineXco Pro. The old Premium plan goes away when nobody ever used it; otherwise it stays as it is.
async function addPro(db, id, g) {
  await db.prepare(`DELETE FROM plans WHERE product_id = ? AND code = 'PREMIUM' AND price = 14999 AND active = 0
    AND NOT EXISTS (SELECT 1 FROM order_items i WHERE i.plan_id = plans.id) AND NOT EXISTS (SELECT 1 FROM subs s WHERE s.plan_id = plans.id)`).run(id);
  const { n } = await db.prepare('SELECT COALESCE(MAX(sort), -1) + 1 n FROM plans WHERE product_id = ?').get(id);
  await addPlan(db, id, n, g.plans.find((x) => x[1] === 'PRO'));
}

async function apply(db, now) {
  const cat = async (key) => {
    const [name, icon] = CATEGORIES[key];
    const row = await db.prepare('SELECT id FROM categories WHERE lower(name) = lower(?)').get(name);
    if (row) return row.id;
    const sort = (await db.prepare('SELECT COALESCE(MAX(sort), -1) + 1 n FROM categories').get()).n;
    const slug = name.toLowerCase().replace(/ /g, '-');
    return Number((await db.prepare('INSERT INTO categories (name, slug, icon, sort) VALUES (?,?,?,?)').run(name, slug, icon, sort)).lastInsertRowid);
  };
  const done = [];
  for (const { g, id, todo, pro } of await plan(db)) {
    if (!todo) continue;
    if (pro) await addPro(db, id, g);
    if (todo === 'plan') { done.push({ name: g.name, todo, id }); continue; }
    const texts = [await cat(g.cat), g.tagline, g.description, JSON.stringify(g.features), JSON.stringify(g.words), g.code];
    if (todo === 'fix') {
      await db.prepare(`UPDATE products SET category_id=?, tagline=?, description=?, features=?, words=?, code=?, updated_at=${now} WHERE id=?`).run(...texts, id);
      // The price stays as it is. The plan gets its code, and the commission of the specification (10,000 for each sale).
      const pls = await db.prepare('SELECT * FROM plans WHERE product_id=? ORDER BY sort, id').all(id);
      const [name, code, , price, ctype, cval] = g.plans[0];
      if (pls.length === 1 && pls[0].price === price) {
        await db.prepare('UPDATE plans SET name=?, code=?, commission_type=?, commission_value=? WHERE id=?').run(/^plan$/i.test(pls[0].name) ? name : pls[0].name, code, ctype, cval, pls[0].id);
      }
    } else {
      const [mode, time] = g.web ? WEB : g.delivery;
      const pid = Number((await db.prepare(`INSERT INTO products (category_id, tagline, description, features, words, code, name, brand, type, delivery_mode, delivery_time, requirements_prompt, featured, active)
        VALUES (?,?,?,?,?,?,?,'Gloma',?,?,?,?,?,?)`).run(...texts, g.name, g.type, mode, time, g.web ? WEB_ASK.requirements_prompt : '', g.featured, g.hidden ? 0 : 1)).lastInsertRowid);
      for (const [i, pl] of g.plans.entries()) await addPlan(db, pid, i, pl);
    }
    done.push({ name: g.name, todo, id });
  }
  return done;
}

module.exports = { plan, apply };
