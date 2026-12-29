'use strict';
// Sample products used by backend/seed-demo.js. addProducts() skips any product name that already exists.
const crypto = require('node:crypto');

const CATEGORIES = {
  video: ['Video Editing', 'film'],
  websites: ['Websites', 'globe'],
  design: ['Design & Photo', 'palette'],
  productivity: ['Productivity', 'briefcase'],
  templates: ['Templates & Assets', 'grid'],
};
const AUTO = 'Right after your payment is confirmed';
const WEB_ASK = 'Your business name, what you sell or do, colours you like, a link to your logo, and the domain name you want (if any).';

// plans: [name, price, old price, your cost, commission type, commission value]
const PRODUCTS = [
  { name: 'CapCut Pro', brand: 'CapCut', type: 'software', cat: 'video', featured: 1,
    tagline: 'Pro video editing on phone and PC. No watermark.',
    description: 'Unlock CapCut Pro: premium effects, AI tools, auto captions, 4K export and cloud space. Perfect for Reels, TikTok and YouTube.',
    features: ['All Pro effects, filters and transitions', 'Auto captions and AI tools', 'Export in 4K, no watermark', 'Phone, tablet and PC', 'Setup help on WhatsApp'],
    specs: [['Platform', 'Android, iOS, Windows, Mac'], ['You get', 'Activation details']],
    plans: [['1 Month', 2900, 3500, 2200, 'percent', 10], ['1 Year', 24900, 29900, 19500, 'fixed', 2500]] },
  { name: 'Business Website', brand: 'SmartTime Studio', type: 'website', cat: 'websites', featured: 1,
    tagline: 'A fast, mobile-friendly website for your business.',
    description: 'We design and build your business website: home, about, services and contact pages, WhatsApp button, Google Maps and basic SEO. Hosting for the first year is included.',
    features: ['Mobile-friendly modern design', 'WhatsApp chat button and contact form', 'Google Maps and basic SEO', 'Free hosting for 1 year', '2 rounds of changes'],
    specs: [['Delivery', '5–7 working days'], ['You get', 'Live website + admin login']],
    delivery: ['manual', '5–7 working days after payment', WEB_ASK],
    plans: [['Starter (5 pages)', 45000, 55000, 20000, 'percent', 10], ['Standard (10 pages)', 60000, null, 28000, 'percent', 10],
      ['Premium (custom design)', 100000, 120000, 50000, 'fixed', 10000]] },

  // ---- the 10 extra items
  { name: 'Adobe Photoshop', brand: 'Adobe', type: 'software', cat: 'design', featured: 1,
    tagline: 'The world’s best photo editor, with AI Generative Fill.',
    description: 'Official Photoshop subscription for Windows and Mac. Edit photos, design posts and banners, remove backgrounds and use AI tools like Generative Fill.',
    features: ['Official Photoshop subscription', 'Windows and Mac', 'Generative Fill and AI tools', '100 GB cloud storage', 'Activation help on WhatsApp'],
    specs: [['Platform', 'Windows, macOS, iPad'], ['You get', 'Activation code']],
    plans: [['1 Month', 7900, 8900, 6500, 'percent', 8], ['1 Year', 79000, 89000, 68000, 'fixed', 6000]] },
  { name: 'Canva Pro', brand: 'Canva', type: 'software', cat: 'design', featured: 1,
    tagline: 'Design anything in minutes with premium templates.',
    description: 'Canva Pro gives you millions of premium templates, photos and elements, background remover, brand kits and Magic Studio AI.',
    features: ['100M+ premium photos, videos and elements', 'Background remover and Magic Studio', 'Brand kit: logos, fonts, colours', 'Resize designs in one click'],
    specs: [['Platform', 'Web, Android, iOS, desktop'], ['You get', 'Invite to your email']],
    plans: [['1 Month', 1900, 2400, 1350, 'percent', 12], ['1 Year', 14900, 19900, 11000, 'fixed', 1500]] },
  { name: 'Adobe Premiere Pro', brand: 'Adobe', type: 'software', cat: 'video', featured: 0,
    tagline: 'Industry-standard video editing for creators.',
    description: 'Edit YouTube videos, films and ads with Premiere Pro. Includes Adobe Fonts and cloud storage.',
    features: ['Official Premiere Pro subscription', 'Windows and Mac', 'Auto reframe and speech to text', '100 GB cloud storage'],
    specs: [['Platform', 'Windows, macOS'], ['You get', 'Activation code']],
    plans: [['1 Month', 7900, 8900, 6500, 'percent', 8], ['1 Year', 79000, 89000, 68000, 'fixed', 6000]] },
  { name: 'Adobe Illustrator', brand: 'Adobe', type: 'software', cat: 'design', featured: 0,
    tagline: 'Logos, icons and illustrations that look sharp at any size.',
    description: 'Official Illustrator subscription. Design logos, posters, packaging and social posts with vector tools and AI features.',
    features: ['Official Illustrator subscription', 'Windows and Mac', 'Generative Recolor and AI tools', '100 GB cloud storage'],
    specs: [['Platform', 'Windows, macOS, iPad'], ['You get', 'Activation code']],
    plans: [['1 Month', 7900, 8900, 6500, 'percent', 8], ['1 Year', 79000, 89000, 68000, 'fixed', 6000]] },
  { name: 'Microsoft 365 Personal', brand: 'Microsoft', type: 'software', cat: 'productivity', featured: 0,
    tagline: 'Word, Excel, PowerPoint and 1 TB OneDrive.',
    description: 'The latest Office apps for one person on PC, Mac, tablet and phone, with 1 TB of OneDrive cloud storage.',
    features: ['Word, Excel, PowerPoint, Outlook', '1 TB OneDrive storage', 'Up to 5 devices at once', 'Always the latest version'],
    specs: [['Platform', 'Windows, macOS, Android, iOS'], ['You get', 'Product key']],
    plans: [['1 Year', 19900, 22900, 16500, 'percent', 7]] },
  { name: 'Grammarly Premium', brand: 'Grammarly', type: 'software', cat: 'productivity', featured: 0,
    tagline: 'Write clear, mistake-free English everywhere.',
    description: 'Grammarly Premium checks grammar, tone and clarity in emails, documents and social posts, and rewrites sentences with AI.',
    features: ['Advanced grammar and clarity checks', 'Tone and rewrite suggestions', 'Works in browser, Word and phone keyboard', 'Plagiarism checker'],
    specs: [['Platform', 'Browser, Windows, Mac, Android, iOS'], ['You get', 'Activation details']],
    plans: [['1 Month', 3900, 4900, 3000, 'percent', 10], ['1 Year', 29900, 34900, 24000, 'fixed', 2500]] },
  { name: 'Online Store Website', brand: 'SmartTime Studio', type: 'website', cat: 'websites', featured: 0,
    tagline: 'Sell online with your own shop, cart and payments.',
    description: 'A complete online store: products, cart, checkout, cash on delivery and bank transfer, order emails and an easy admin panel.',
    features: ['Product pages, cart and checkout', 'Cash on delivery and bank transfer', 'Easy admin panel to add products', 'Free hosting for 1 year', 'Training session included'],
    specs: [['Delivery', '10–14 working days'], ['You get', 'Live store + admin login']],
    delivery: ['manual', '10–14 working days after payment', 'Shop name, what you sell, how many products to start with, colours you like, a logo link and the domain name you want.'],
    plans: [['Basic (up to 50 products)', 95000, 110000, 50000, 'percent', 10], ['Pro (unlimited products)', 165000, 190000, 90000, 'percent', 10]] },
  { name: 'Portfolio Website', brand: 'SmartTime Studio', type: 'website', cat: 'websites', featured: 0,
    tagline: 'Show your work with a clean one-page portfolio.',
    description: 'A single-page portfolio for photographers, designers and freelancers with a gallery, about section and contact links.',
    features: ['One-page design with gallery', 'About, services and contact', 'Free hosting for 1 year'],
    specs: [['Delivery', '3–4 working days']],
    delivery: ['manual', '3–4 working days after payment', 'Your name, what you do, links to the photos or work you want to show, and your contact links.'],
    plans: [['One page', 25000, 30000, 10000, 'fixed', 3000]] },
  { name: 'Social Media Post Templates', brand: 'SmartTime Studio', type: 'digital', cat: 'templates', featured: 0,
    tagline: '150 editable Canva templates for posts and stories.',
    description: 'Ready-made, editable templates for Facebook and Instagram posts, stories and ads. Open in Canva, change the text and photos, and post.',
    features: ['150 post and story templates', 'Edit free in Canva', 'Sinhala and English fonts included', 'Instant download link'],
    specs: [['Format', 'Canva links + PDF guide'], ['You get', 'Download link']],
    plans: [['Full pack', 2500, 4500, 0, 'percent', 30]] },
  { name: 'Lightroom Presets Pack', brand: 'SmartTime Studio', type: 'digital', cat: 'templates', featured: 0,
    tagline: '40 one-click presets for warm, bright photos.',
    description: 'Make your photos look professional in one click. Works with free Lightroom Mobile and Lightroom Classic.',
    features: ['40 presets for portraits, travel and food', 'Mobile (DNG) and desktop (XMP)', 'Install guide included', 'Instant download link'],
    specs: [['Works with', 'Lightroom Mobile and Classic'], ['You get', 'Download link']],
    plans: [['40 presets', 1900, 3500, 0, 'percent', 30]] },
];

// Demo photos: free Unsplash photos, loaded from Unsplash. Replace them in Admin > Products.
const demo = (id) => `https://images.unsplash.com/photo-${id}?w=1000&h=625&fit=crop&q=75&auto=format`;
const PRODUCT_IMAGES = {
  'CapCut Pro': demo('1492619375914-88005aa9e8fb'),
  'Business Website': demo('1678690832311-bb6e361989ca'),
  'Adobe Photoshop': demo('1572044162444-ad60f128bdea'),
  'Canva Pro': demo('1716471330463-f475b00f0506'),
  'Adobe Premiere Pro': demo('1545254930-06c375090cbe'),
  'Adobe Illustrator': demo('1603302576837-37561b2e2302'),
  'Microsoft 365 Personal': demo('1585435465945-bef5a93f8849'),
  'Grammarly Premium': demo('1499750310107-5fef28a66643'),
  'Online Store Website': demo('1487014679447-9f8336841d58'),
  'Portfolio Website': demo('1487338875411-8880f74114a2'),
  'Social Media Post Templates': demo('1541462608143-67571c6738dd'),
  'Lightroom Presets Pack': demo('1647565109698-2b72e115a239'),
};

// Insert products (and their categories, plans and sample keys). Returns the names that were added.
async function addProducts(db, items = PRODUCTS, { keysPerPlan = 10 } = {}) {
  const catBySlug = async (slug) => {
    const row = await db.prepare('SELECT id FROM categories WHERE slug = ?').get(slug);
    if (row) return row.id;
    const [name, icon] = CATEGORIES[slug];
    const sort = (await db.prepare('SELECT COALESCE(MAX(sort), -1) + 1 n FROM categories').get()).n;
    return Number((await db.prepare('INSERT INTO categories (name, slug, icon, sort) VALUES (?,?,?,?)').run(name, slug, icon, sort)).lastInsertRowid);
  };
  const insProd = db.prepare(`INSERT INTO products (name, brand, type, category_id, tagline, description, features, specs, images,
    delivery_mode, delivery_time, requirements_prompt, featured) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const insPlan = db.prepare(`INSERT INTO plans (product_id, name, price, compare_price, cost_price, commission_type, commission_value, sort)
    VALUES (?,?,?,?,?,?,?,?)`);
  const insKey = db.prepare('INSERT INTO license_keys (product_id, plan_id, content) VALUES (?,?,?)');
  const added = [];
  for (const it of items) {
    if (await db.prepare('SELECT 1 FROM products WHERE name = ?').get(it.name)) continue;
    const [mode, time, ask] = it.delivery || ['auto', AUTO, ''];
    const imgs = PRODUCT_IMAGES[it.name] ? JSON.stringify([PRODUCT_IMAGES[it.name]]) : '[]';
    const pid = Number((await insProd.run(it.name, it.brand, it.type, await catBySlug(it.cat), it.tagline, it.description,
      JSON.stringify(it.features), JSON.stringify(it.specs.map(([k, v]) => ({ k, v }))), imgs, mode, time, ask, it.featured)).lastInsertRowid);
    for (const [i, [name, price, compare, cost, ctype, cval]] of it.plans.entries()) {
      const planId = Number((await insPlan.run(pid, name, price, compare, cost, ctype, cval, i)).lastInsertRowid);
      if (mode !== 'auto') continue;
      const tag = `${it.name.replace(/[^A-Za-z0-9]+/g, '').slice(0, 10).toUpperCase()}-${name.replace(/[^A-Za-z0-9]+/g, '').toUpperCase()}`;
      for (let k = 1; k <= keysPerPlan; k++) {
        await insKey.run(pid, planId, it.type === 'digital'
          ? `Sample download link ${k} (replace with your real link): https://example.com/download/${crypto.randomBytes(4).toString('hex')}`
          : `${tag}-DEMO-${String(k).padStart(3, '0')}  (sample key, replace with real ones)`);
      }
    }
    added.push(it.name);
  }
  return added;
}

module.exports = { PRODUCTS, PRODUCT_IMAGES, addProducts };
