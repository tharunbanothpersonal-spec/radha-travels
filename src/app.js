// =======================================================
//  Radha Travels — Clean app.js (Turso Cloud Version)
// =======================================================

import express from 'express';
import fs from 'fs';
import path from 'path';
import net from 'net';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import session from 'express-session';
import { fileURLToPath } from 'url';
import rateLimit from 'express-rate-limit'; // 🚀 FIX: Imported rate limiter for security

import blogPosts from "../data/blogData.js";
import tourData from "../data/tourData.js";


import dotenv from "dotenv";
dotenv.config();
import cloudinary from "./cloudinary.js";
console.log("☁️ Cloudinary configured");

// DB
import db from './db.js';

// Routers
import bookingsRouter from './routes/bookings.js';
import galleryRoutes from './routes/galleryRoutes.js';
import fleetRoutes from './routes/fleet.routes.js';
import testimonialsRoutes from './routes/testimonials.routes.js';


// Admin (NEW SYSTEM)
import adminAuth from './admin/admin.auth.js';
import adminRoutes from './admin/admin.routes.js';
import { requireAdmin } from './admin/admin.middleware.js';


// Data
import { SERVICES, SEGMENTS } from '../data/services.js';

//IP visiter counter
import trackVisitor, { getLiveVisitorCount } from './middleware/visitorTracker.js';
import NodeCache from 'node-cache'; // 🚀 NEW: Import caching

import compression from 'compression';

// Initialize cache with a 15-minute Time-To-Live (900 seconds)
const dbCache = new NodeCache({ stdTTL: 900 });

// -------------------------------------------------------
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(compression());
app.set('trust proxy', 1);
const PORT = process.env.PORT || 3000;

// =======================================================
//  SEO: FORCE NON-WWW DOMAIN (301 Redirect)
// =======================================================
app.use((req, res, next) => {
  if (req.headers.host && req.headers.host.match(/^www\./i)) {
    // Strips the "www." and permanently redirects to the clean domain
    const cleanHost = req.headers.host.replace(/^www\./i, '');
    return res.redirect(301, 'https://' + cleanHost + req.url);
  }
  next();
});

// Protects the app from known web vulnerabilities by setting HTTP headers
app.use(helmet({
  contentSecurityPolicy: false, // We disable this specific one so it doesn't block your inline scripts/styles or Cloudinary images
}));

// =======================================================
//  MIDDLEWARE
// =======================================================
// =======================================================
//  DYNAMIC XML SITEMAP (SEO - Fully Integrated)
// =======================================================
app.get('/sitemap.xml', async (req, res) => {
  res.header('Content-Type', 'application/xml');

  const baseUrl = 'https://radhatravels.co.in';

  // 1. Core Static Pages (Added /contact & /news)
  const staticPages = [
    { url: '', priority: '1.0', changefreq: 'weekly' },
    { url: '/about', priority: '0.8', changefreq: 'monthly' },
    { url: '/services', priority: '0.9', changefreq: 'weekly' },
    { url: '/fleet', priority: '0.9', changefreq: 'weekly' },
    { url: '/news', priority: '0.9', changefreq: 'daily' },
    { url: '/contact', priority: '0.8', changefreq: 'monthly' },
    { url: '/blog', priority: '0.8', changefreq: 'weekly' },
    { url: '/gallery', priority: '0.7', changefreq: 'monthly' },
    { url: '/track-booking', priority: '0.6', changefreq: 'monthly' }
  ];

  let xml = `<?xml version="1.0" encoding="UTF-8"?>\n`;
  xml += `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n`;

  // Generate URLs for Static Pages
  staticPages.forEach(page => {
    xml += `  <url>\n`;
    xml += `    <loc>${baseUrl}${page.url}</loc>\n`;
    xml += `    <changefreq>${page.changefreq}</changefreq>\n`;
    xml += `    <priority>${page.priority}</priority>\n`;
    xml += `  </url>\n`;
  });

  // Generate URLs for Dynamic Services
  if (typeof SERVICES !== 'undefined' && Array.isArray(SERVICES)) {
    SERVICES.forEach(service => {
      xml += `  <url>\n`;
      xml += `    <loc>${baseUrl}/services/${service.slug}</loc>\n`;
      xml += `    <changefreq>weekly</changefreq>\n`;
      xml += `    <priority>0.9</priority>\n`;
      xml += `  </url>\n`;
    });
  }

  // Generate URLs for Dynamic Tours (Srisailam, Tirupati, etc.)
  if (typeof tourData !== 'undefined') {
    Object.keys(tourData).forEach(dest => {
      xml += `  <url>\n`;
      xml += `    <loc>${baseUrl}/tours/${dest}</loc>\n`;
      xml += `    <changefreq>weekly</changefreq>\n`;
      xml += `    <priority>0.9</priority>\n`;
      xml += `  </url>\n`;
    });
  }

  // Generate URLs for Dynamic Blog Posts
  if (typeof blogPosts !== 'undefined' && Array.isArray(blogPosts)) {
    blogPosts.forEach(post => {
      const postDate = (post.date && !isNaN(new Date(post.date))) 
        ? new Date(post.date).toISOString().split('T')[0] 
        : null;
      
      xml += `  <url>\n`;
      xml += `    <loc>${baseUrl}/blog/${post.slug}</loc>\n`;
      if (postDate) {
        xml += `    <lastmod>${postDate}</lastmod>\n`;
      }
      xml += `    <changefreq>monthly</changefreq>\n`;
      xml += `    <priority>0.7</priority>\n`;
      xml += `  </url>\n`;
    });
  }

  // Generate URLs for Live News Articles (Fetched from Database)
  try {
    const newsRes = await db.execute(`
      SELECT slug, created_at 
      FROM news_updates 
      WHERE is_published = 1 
      ORDER BY created_at DESC
    `);

    if (newsRes && newsRes.rows) {
      newsRes.rows.forEach(article => {
        const articleDate = (article.created_at && !isNaN(new Date(article.created_at)))
          ? new Date(article.created_at).toISOString().split('T')[0]
          : null;

        xml += `  <url>\n`;
        xml += `    <loc>${baseUrl}/news/${article.slug}</loc>\n`;
        if (articleDate) {
          xml += `    <lastmod>${articleDate}</lastmod>\n`;
        }
        xml += `    <changefreq>weekly</changefreq>\n`;
        xml += `    <priority>0.8</priority>\n`;
        xml += `  </url>\n`;
      });
    }
  } catch (err) {
    console.error('⚠️ Sitemap News Fetch Error:', err.message);
  }

  xml += `</urlset>`;

  res.send(xml);
});

// 2. Dynamic Robots.txt (MOVED UP)
app.get('/robots.txt', (req, res) => {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.status(200).send(
    `User-agent: *\nAllow: /\n\nSitemap: https://radhatravels.co.in/sitemap.xml`
  );
});

// Caches static assets (CSS, JS, images) in the user's browser for 1 year
app.use(express.static(path.join(__dirname, '..', 'public'), {
  maxAge: '1y',
  etag: false
}));

app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true, limit: "10mb" }));
app.use(cookieParser());

// 🚀 FIX: Hardened session cookies to prevent hijacking
app.use(
  session({
    secret: process.env.SESSION_SECRET || 'radha_travels_secret',
    resave: false,
    saveUninitialized: false,
    cookie: {
      secure: process.env.NODE_ENV === 'production', // Requires HTTPS in production
      httpOnly: true, // Prevents JavaScript from reading the cookie
      maxAge: 1000 * 60 * 60 * 24 // 1 day expiration
    }
  })
);

// Make admin session available in all views
app.use((req, res, next) => {
  res.locals.adminUser = req.session?.admin || null;
  next();
});

// request logger (temporary but useful)
app.use((req, res, next) => {
  console.log('REQ ->', req.method, req.url);
  next();
});

// Global SEO fallback
app.use((req, res, next) => {
  res.locals.metaDescription =
    'Book reliable Hyderabad cab service with Radha Travels. Airport transfers, outstation trips and temple tours available 24/7.';
  next();
});

// =======================================================
//  GLOBAL IMAGE OPTIMIZER (Cloudinary & Unsplash)
// =======================================================
app.use((req, res, next) => {
  res.locals.optimizeImg = (url) => {
    if (!url) return '';
    
    // Cloudinary: Inject automatic format and quality compression
    if (url.includes('cloudinary.com') && !url.includes('f_auto')) {
      return url.replace('/upload/', '/upload/f_auto,q_auto/');
    }
    
    // Unsplash: Append webp formatting and 80% quality
    if (url.includes('unsplash.com') && !url.includes('fm=webp')) {
      return url.includes('?') ? `${url}&fm=webp&q=80` : `${url}?fm=webp&q=80`;
    }
    
    return url;
  };
  next();
});

// =======================================================
//  UPTIMEROBOT HEALTH CHECK (MUST BE ABOVE trackVisitor)
// =======================================================
app.get('/ping', (req, res) => {
  res.status(200).send('awake');
});

//for IP visitor counter
app.use(trackVisitor);

// =======================================================
//  VIEW ENGINE
// =======================================================

app.set('views', path.join(__dirname, '..', 'views'));
app.set('view engine', 'ejs');

// =======================================================
//  TICKER & CACHED DATA
// =======================================================

const TICKER = [
  '✈️ Airport Transfers from ₹1100 — 24/7 Service',
  '🚕 Flat 10% Off on Outstation (Weekdays)',
  '💼 Corporate Billing Available — Monthly Invoices',
  '🚗 Premium SUVs Available on Demand',
  '🧼 Sanitized Cars • Polite Chauffeurs • On-time Guarantee',
];

app.use((_, res, next) => {
  res.locals.ticker = TICKER;
  next();
});

// 🚀 FIX: Read the image directory ONCE when the server starts, not on every page load
const cachedHeroSlides = loadHeroSlides();

// =======================================================
//  ADMIN (NEW CLEAN SETUP)
// =======================================================
app.use('/admin', (req, res, next) => {
  // 🚀 FIX: Prevent browser from caching admin pages on "Back" button
  res.header('Cache-Control', 'private, no-cache, no-store, must-revalidate');
  res.header('Expires', '-1');
  res.header('Pragma', 'no-cache');

  const path = req.path.split('/')[1] || 'dashboard';
  res.locals.active = path;
  next();
});
app.use('/admin', adminAuth); // /admin/login, /admin/logout
app.use('/admin', adminRoutes); // /admin, /admin/bookings, /admin/gallery

// =======================================================
//  IP COUNTER (Cached in RAM for 5 mins to save Turso quota)
// =======================================================
app.use(async (req, res, next) => {
  if (req.path.startsWith('/api') || req.path.startsWith('/admin')) {
    return next();
  }

  let cachedTotal = dbCache.get('totalVisitors');
  if (cachedTotal === undefined) {
    try {
      const result = await db.execute(`SELECT COUNT(DISTINCT ip) as total FROM visitors`);
      cachedTotal = result.rows[0]?.total || 0;
      dbCache.set('totalVisitors', cachedTotal, 300); // Cache for 5 minutes
    } catch (err) {
      console.error('Visitor counter error:', err.message);
      cachedTotal = dbCache.get('lastKnownTotalVisitors') || 0;
    }
  }
  if (cachedTotal > 0) dbCache.set('lastKnownTotalVisitors', cachedTotal, 86400);
  res.locals.totalVisitors = cachedTotal;
  next();
});

// =========================
// BLOG ROUTES
// =========================

app.get('/blog', (req, res) => {
  res.render('blog/blog-index', {
    title: 'Travel Blog & Pilgramage Guides | Radha Travels',
    currentPath: req.path, // 🚀 FIX: Added currentPath for Canonical Tag
    posts: blogPosts,
  });
});

app.get('/blog/:slug', (req, res) => {
  const post = blogPosts.find((p) => p.slug === req.params.slug);

  if (!post) {
    return res.status(404).render('pages/404', { title: 'Not Found' });
  }

  const relatedPosts = blogPosts
    .filter((p) => p.slug !== post.slug)
    .slice(0, 3);

    // ✅ NEW: Run the blog content through our SEO Auto-Linker before rendering
  const seoLinkedPost = {
    ...post,
    content: autoLinkKeywords(post.content)
  };

  res.render('blog/blog-show', {
    title: `${post.title} | Radha Travels`,
    metaDescription: `Read our comprehensive guide: ${post.title}. Discover the best travel tips, temple timings, and cab booking options from Hyderabad.`, // 🚀 FIX: Dynamic SEO Description
    currentPath: req.path, // 🚀 FIX: Added currentPath for Canonical Tag
    post: seoLinkedPost, // 👈 Pass the upgraded SEO post here instead of the raw post!
    relatedPosts,
    faqs: extractFaqs(post.content),
  });
});

// API Routes (0 Turso reads for live-visitors; 10-min cache for state-visitors)
app.get("/api/live-visitors", (req, res) => {
  res.json({ total: getLiveVisitorCount() });
});

app.get('/api/state-visitors', async (req, res) => {
  try {
    let cachedStates = dbCache.get('stateVisitors');
    if (!cachedStates) {
      const result = await db.execute(`
        SELECT state, COUNT(*) as total
        FROM visitors
        WHERE state IS NOT NULL
        AND state != 'Unknown'
        GROUP BY state
        ORDER BY total DESC
        LIMIT 6
      `);
      cachedStates = result.rows;
      dbCache.set('stateVisitors', cachedStates, 600); // Cache for 10 minutes
    }
    res.json(cachedStates);
  } catch (err) {
    console.error(err);
    res.json([]);
  }
});

// =======================================================
//  PUBLIC ROUTES
// =======================================================

app.get('/', async (req, res) => {
  try {
    // 1. Check if the heavy data is already stored in the RAM cache
    let homepageData = dbCache.get("homepageData");

    // 2. If no cache exists, query the Turso database
    if (!homepageData) {
      console.log("⚡ Fetching homepage data from Turso DB (Cache Miss)...");
      const galleryRes = await db.execute(`SELECT * FROM gallery ORDER BY created_at DESC LIMIT 6`);
      const fleetRes = await db.execute('SELECT * FROM fleet WHERE is_active = 1 ORDER BY id DESC LIMIT 4');
      const randomTestRes = await db.execute(`SELECT * FROM testimonials WHERE status='approved' ORDER BY RANDOM() LIMIT 4`);
      const testimonialsRes = await db.execute(`SELECT * FROM testimonials WHERE status='approved'`);
      
      const testimonials = testimonialsRes.rows;
      const avgRating = testimonials.length ? (testimonials.reduce((a, b) => a + b.rating, 0) / testimonials.length).toFixed(1) : 0;
      
      const ratingPercentages = {};
      for (let i = 1; i <= 5; i++) {
        const count = testimonials.filter((t) => t.rating === i).length;
        ratingPercentages[i] = testimonials.length ? (count / testimonials.length) * 100 : 0;
      }

      // Package the heavy data
      homepageData = {
        featuredGallery: galleryRes.rows,
        featuredFleet: fleetRes.rows,
        randomTestimonials: randomTestRes.rows,
        testimonials: testimonials,
        avgRating: avgRating,
        totalReviews: testimonials.length,
        ratingPercentages: ratingPercentages
      };

      // 3. Save the packaged data to the cache for the next 15 minutes
      dbCache.set("homepageData", homepageData);
    }

    // 4. Fetch today's visitors in IST (cached for 2 minutes to prevent quota spikes)
let todayVisitors = dbCache.get("todayVisitors");
if (todayVisitors === undefined) {
  const todayIST = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Kolkata' }).split(' ')[0];
  const todayVisRes = await db.execute({
    sql: `SELECT COUNT(DISTINCT ip) as total FROM visitors WHERE visit_date = ?`,
    args: [todayIST]
  });
  todayVisitors = todayVisRes.rows[0]?.total || 0;
  dbCache.set("todayVisitors", todayVisitors, 120); // Cache for 2 minutes
}

    // 5. Render the page
    res.render('index', {
      title: 'Hyderabad Cab Service | Outstation, Airport & Tempo Traveller | Radha Travels',
      currentPath: req.path,
      heroSlides: cachedHeroSlides, 
      tours: tourData,
      featuredGallery: homepageData.featuredGallery,
      featuredFleet: homepageData.featuredFleet,
      testimonials: homepageData.testimonials,
      avgRating: homepageData.avgRating,
      totalReviews: homepageData.totalReviews,
      ratingPercentages: homepageData.ratingPercentages,
      randomTestimonials: homepageData.randomTestimonials,
      totalVisitors: res.locals.totalVisitors,
      todayVisitors,
      latestPosts: blogPosts
        .sort((a, b) => new Date(b.date) - new Date(a.date))
        .slice(0, 4)
        .map((post) => ({
          ...post,
          readTime: Math.ceil(post.content.split(' ').length / 200),
        })),
    });

  } catch (err) {
    console.error('Home page database error:', err.message);
    res.render('index', {
      title: 'Hyderabad Cab Service | Radha Travels',
      currentPath: req.path,
      heroSlides: cachedHeroSlides,
      featuredGallery: [], featuredFleet: [], testimonials: [], randomTestimonials: [],
      avgRating: 0, totalReviews: 0, ratingPercentages: {1:0, 2:0, 3:0, 4:0, 5:0},
      totalVisitors: 0, todayVisitors: 0, latestPosts: []
    });
  }
});

// Dynamic Route for Special Tour Packages
app.get('/tours/:destination', (req, res) => {
  // 1. Grab the URL parameter and lowercase it for safe searching
  const requestedDest = req.params.destination.toLowerCase();
  
  // 2. Safely find the matching case-sensitive key from tourData
  const actualKey = Object.keys(tourData).find(key => key.toLowerCase() === requestedDest);
  
  // 3. Grab the data using the correct key
  const tour = tourData[actualKey];

  if (tour) {
    res.render('tour-detail', {
      // Quick tweak: Hyderabad Local is just a city tour, not "Hyderabad to Hyderabad"
      title: actualKey === 'hyderabadLocal' 
        ? 'Hyderabad Local Sightseeing Cab Service | Radha Travels'
        : `Hyderabad to ${tour.name} Cab Service | Temple Trip Package | Radha Travels`,
      
      metaDescription: `Book a premium cab for ${tour.name}. Safe, reliable, and sanitized vehicles. View pricing, itineraries, and secure your booking today.`, 
      currentPath: req.path, 
      tour: tour,
      pageSchema: JSON.stringify(tour.schema || {}), // Fallback to empty object if schema is missing
    });
  } else {
    res.status(404).render('pages/404', { title: 'Not Found' });
  }
});

app.get('/tours/:destination/packages', async (req, res) => {
  const requestedDest = req.params.destination.toLowerCase();
  const actualKey = Object.keys(tourData).find(key => key.toLowerCase() === requestedDest);
  const tour = tourData[actualKey];

  if (!tour) return res.status(404).render('pages/404', { title: 'Not Found' });

  try {
    // Fetch all active rates for this specific destination
    const ratesRes = await db.execute({
      sql: `SELECT package_type, vehicle_slug, total_price 
            FROM package_rates 
            WHERE tour_slug = ? AND is_active = 1`,
      args: [requestedDest]
    });

    // Convert the flat database rows into an easy-to-use nested object
    // Example output: pricingData['1-Day']['sedan'] = 5499
    const pricingData = {};
    ratesRes.rows.forEach(row => {
      if (!pricingData[row.package_type]) pricingData[row.package_type] = {};
      pricingData[row.package_type][row.vehicle_slug] = row.total_price;
    });

    res.render('tour-packages', {
      title: `${tour.name} Tour Packages & Rates | Radha Travels`,
      currentPath: req.path,
      tour: tour,
      pricing: pricingData // Pass the dynamic pricing to EJS
    });

  } catch (err) {
    console.error('Pricing Fetch Error:', err);
    res.status(500).send('Server Error');
  }
});

// =======================================================
//  SERVICES PAGE ROUTE (Bulletproofed)
// =======================================================
app.get('/services', (req, res, next) => {
  try {
    // 1. Safety Check: Ensure SERVICES is an array before trying to map it
    const safeServices = Array.isArray(SERVICES) ? SERVICES : [];
    const safeSegments = Array.isArray(SEGMENTS) ? SEGMENTS : [];

    // 2. Map pricing safely
    const servicesWithFrom = safeServices.map((s) => ({
      ...s,
      from: serviceFromPrice(s.slug, safeSegments),
    }));

    // 3. Render the page safely
    res.render('services/index', {
      title: 'Cab Services in Hyderabad | Airport, Outstation & Local Rentals | Radha Travels',
      currentPath: req.path,
      services: servicesWithFrom, // Passes your actual services
      tours: typeof tourData !== 'undefined' ? tourData : {} // Fallback if tourData is missing
    }, (err, html) => {
      // 4. Catch EJS rendering errors specifically
      if (err) {
        console.error("🔥 EJS RENDER CRASH:", err.message);
        return res.status(500).send(`<h2>Template Error</h2><p>${err.message}</p>`);
      }
      res.send(html);
    });

  } catch (err) {
    console.error("🔥 SERVER CRASH ON SERVICES ROUTE:", err);
    // Passes the error to Express instead of hanging on a white screen
    next(err); 
  }
});

// Service detail
app.get('/services/:slug', async (req, res) => {
  const service = SERVICES.find((s) => s.slug === req.params.slug);

  if (!service) {
    return res.status(404).render('pages/404', { title: 'Not Found' });
  }

  try {
    const pricingRes = await db.execute(`SELECT * FROM pricing`);
    const pricingMap = {};

    pricingRes.rows.forEach((row) => {
      if (!pricingMap[row.vehicle]) pricingMap[row.vehicle] = {};
      pricingMap[row.vehicle][row.service] = row;
    });

    const segments = SEGMENTS.map((seg) => {
      const dbVehicle = pricingMap[seg.label];
      if (!dbVehicle) return seg;
      return {
        ...seg,
        pricing: {
          local: dbVehicle.Local ? { pack: '8Hrs / 80KM', base: dbVehicle.Local.base_price, extra_km: dbVehicle.Local.per_km, extra_hr: dbVehicle.Local.extra_per_hour, driver: 0 } : seg.pricing.local,
          outstation: dbVehicle.Outstation ? { per_km: dbVehicle.Outstation.per_km, min_km_day: dbVehicle.Outstation.min_km_per_day, driver: dbVehicle.Outstation.driver_allowance, night: dbVehicle.Outstation.driver_allowance } : seg.pricing.outstation,
          airport: dbVehicle.Airport ? { pickup: dbVehicle.Airport.flat_price, drop: dbVehicle.Airport.flat_price, waiting_per_hr: 200 } : seg.pricing.airport,
        },
      };
    });

    res.render('services/show', {
      title: `${service.title} in Hyderabad | Radha Travels`,
      metaDescription: `Reliable and affordable ${service.title.toLowerCase()} in Hyderabad. Book Sedans, SUVs, and Tempo Travellers securely with Radha Travels.`, // 🚀 FIX: Dynamic SEO
      currentPath: req.path,
      service,
      segments,
    });
  } catch (err) {
    console.error('Service page error:', err);
    res.status(500).send('Database Error');
  }
});

app.get('/insta-feed', (req, res) => {
  res.render('insta-feed', { 
    title: 'Instagram Feed | Radha Travels'
  });
});

// =======================================================
//  BOOKINGS API (SECURITY UPGRADED)
// =======================================================

// 🚀 FIX: Rate limiter prevents spam bots from crashing your database or submitting fake bookings
const bookingLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes window
  max: 10, // Limit each IP to 10 requests per window
  message: { error: 'Too many booking requests from this IP, please try again after 15 minutes.' },
  standardHeaders: true, 
  legacyHeaders: false, 
});

app.use('/api/bookings', bookingLimiter, bookingsRouter);

// =======================================================
//  ADMIN PAGES
// =======================================================

app.get('/admin/assign-driver', requireAdmin, (req, res) => res.render('admin/assign-driver'));
app.get('/admin/allotted-bookings', requireAdmin, (req, res) => res.render('admin/allotted-bookings'));

//FLEET SECTION ROUTE
app.get('/fleet', async (req, res) => {
  try {
    const fleetRes = await db.execute(`SELECT * FROM fleet WHERE is_active = 1 ORDER BY category ASC, sort_order ASC`);
    res.render('fleet', {
      title: 'Tempo Traveller & Cab Rental in Hyderabad | SUV, Sedan & Bus | Radha Travels',
      currentPath: req.path,
      vehicles: fleetRes.rows,
    });
  } catch (err) {
    console.error('Fleet page error:', err);
    res.status(500).send('Database Error');
  }
});

// TRACKING ROUTES
app.get('/track-booking', (req, res) => {
  res.render('track-booking', {
    title: 'Track Your Cab Booking Online | Radha Travels Hyderabad',
    currentPath: req.path,
    booking: null,
    error: null,
  });
});

app.post('/track-booking', async (req, res) => {
  const { bookingId } = req.body;
  try {
    const bookingRes = await db.execute({ sql: 'SELECT * FROM bookings WHERE booking_id = ?', args: [bookingId] });
    const booking = bookingRes.rows[0];

    if (!booking) {
      return res.render('track-booking', {
        title: 'Track Your Cab Booking Online | Radha Travels Hyderabad',
        currentPath: req.path,
        booking: null,
        error: 'Booking not found. Please check your ID.',
      });
    }

    res.render('track-booking', { title: 'Track Booking | Radha Travels', currentPath: req.path, booking, error: null });
  } catch (err) {
    console.error('Track booking error:', err);
    res.status(500).send('Database Error');
  }
});

// CONTACT US PAGE
app.get("/contact", (req, res) => {
  res.render("contact", {
    title: "Contact Us & Meet the Team | Radha Travels Hyderabad",
    currentPath: req.path
  });
});

// OTHER PUBLIC ROUTES
app.use('/gallery', galleryRoutes);
app.use('/fleet', fleetRoutes);
app.use(testimonialsRoutes);


// =======================================================
//  TRAVEL NEWS & UPDATES ENGINE
// =======================================================

// 1. The Main News Feed (With Pagination)
app.get('/news', async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = 8;
    const offset = (page - 1) * limit;

    // Fetch Paginated Articles
    const newsRes = await db.execute({
      sql: `
        SELECT id, title, slug, excerpt, image_url, category, views, created_at 
        FROM news_updates 
        WHERE is_published = 1 
        ORDER BY created_at DESC
        LIMIT ? OFFSET ?
      `,
      args: [limit, offset]
    });

    // Fetch Total Count for Pagination UI
    const countRes = await db.execute(`SELECT COUNT(*) as count FROM news_updates WHERE is_published = 1`);
    const totalArticles = countRes.rows[0]?.count || 0;
    const totalPages = Math.ceil(totalArticles / limit);

    res.render('news/index', {
      title: 'Travel News & Route Advisories | Radha Travels',
      currentPath: req.path,
      newsList: newsRes.rows,
      currentPage: page,
      totalPages: totalPages
    });
  } catch (err) {
    console.error('Error fetching news feed:', err);
    res.render('news/index', {
      title: 'Travel News | Radha Travels',
      currentPath: req.path,
      newsList: [], 
      currentPage: 1,
      totalPages: 1
    });
  }
});

// 2. The Individual Article Page (With Gallery Parser)
app.get('/news/:slug', async (req, res) => {
  try {
    const slug = req.params.slug;
    
    // Fetch the specific article
    const articleRes = await db.execute({
      sql: 'SELECT * FROM news_updates WHERE slug = ? AND is_published = 1',
      args: [slug]
    });
    
    const article = articleRes.rows[0];

    if (!article) {
      return res.status(404).render('pages/404', { title: 'Article Not Found' });
    }

    // SAFELY PARSE GALLERY IMAGES: Converts DB string back into a usable array for the EJS template
    let gallery = [];
    if (article.additional_images) {
      try {
        gallery = JSON.parse(article.additional_images);
      } catch {
        gallery = [];
      }
    }
    article.additional_images = gallery;

    // Increment the view counter in the background
    db.execute({
      sql: 'UPDATE news_updates SET views = views + 1 WHERE id = ?',
      args: [article.id]
    }).catch(err => console.error("Failed to update views:", err));

    res.render('news/show', {
      title: `${article.title} | Radha Travels News`,
      metaDescription: article.excerpt, 
      currentPath: req.path,
      article: article
    });
  } catch (err) {
    console.error('Error fetching article:', err);
    res.status(500).send('Server Error');
  }
});

// ABOUT US PAGE
app.get("/about", (req, res) => {
  res.render("about", {
    title: "About Us | Radha Travels Hyderabad",
    currentPath: req.path
  });
});




// UTILITY
app.get('/internal/smtp-check', async (req, res) => {
  const host = process.env.MAIL_HOST || 'smtp.gmail.com';
  const port = Number(process.env.MAIL_PORT || 587);
  const socket = new net.Socket();
  socket.setTimeout(10000);
  socket.on('connect', () => { socket.destroy(); res.json({ ok: true, host, port }); });
  socket.on('error', (err) => { res.status(500).json({ ok: false, error: err.message }); });
  socket.connect(port, host);
});

app.get('/api/pricing', async (req, res) => {
  try {
    const pricingRes = await db.execute(`SELECT * FROM pricing`);
    res.json(pricingRes.rows);
  } catch (err) {
    console.error('Pricing API error:', err);
    res.status(500).json({ error: 'Failed to load pricing' });
  }
});

app.get("/cloudinary-test", async (req, res) => {
  try {
    const result = await cloudinary.api.ping();
    res.json(result);
  } catch (err) {
    res.json({ error: err.message });
  }
});

// =======================================================
//  404 & ERROR HANDLING
// =======================================================

app.use((req, res) => {
  res.status(404).render('pages/404', { title: 'Not Found' });
});

process.on("unhandledRejection", (err) => {
  console.error("UNHANDLED PROMISE REJECTION:");
  console.error(err);
});

// =======================================================
//  START SERVER
// =======================================================

app.listen(PORT, () => {
  console.log(`✅ Server running on port ${PORT}`);
});

// =======================================================
//  HELPERS
// =======================================================

function loadHeroSlides() {
  try {
    const heroDir = path.join(__dirname, '..', 'public', 'images', 'hero');
    const files = fs
      .readdirSync(heroDir)
      .filter((f) => /\.(jpg|jpeg|png|webp)$/i.test(f));

    return files.map((f) => ({
      src: `/images/hero/${f}`,
      caption: f.replace(/\.[^.]+$/, '').replace(/[-_]/g, ' '),
    }));
  } catch {
    return [];
  }
}

function serviceFromPrice(serviceSlug, segments) {
  const prices = [];
  for (const seg of segments) {
    const p = seg.pricing || {};
    if (serviceSlug === 'airport-transfer' && p.airport?.pickup) prices.push(p.airport.pickup);
    if (serviceSlug === 'local-tour' && p.local?.base) prices.push(p.local.base);
    if (serviceSlug === 'outstation' && p.outstation?.per_km && p.outstation?.min_km_day) prices.push(p.outstation.per_km * p.outstation.min_km_day);
  }
  return prices.length ? Math.min(...prices) : null;
}

function extractFaqs(htmlContent) {
  const faqRegex = /<h3>(.*?)<\/h3>\s*<p>(.*?)<\/p>/g;
  const faqs = [];
  let match;
  while ((match = faqRegex.exec(htmlContent)) !== null) {
    faqs.push({
      question: match[1].replace(/<[^>]+>/g, ''),
      answer: match[2].replace(/<[^>]+>/g, ''),
    });
  }
  return faqs;
}

// =======================================================
//  SEO: AUTOMATED INTERNAL KEYWORD LINKER
// =======================================================
function autoLinkKeywords(htmlContent) {
  if (!htmlContent) return '';

  // 1. Define your money keywords and where they should route to
  const keywordMap = [
    { term: 'Innova Crysta', url: '/fleet' },
    { term: 'Tempo Traveller', url: '/fleet' },
    { term: 'SUV rental', url: '/fleet' },
    { term: 'outstation cab', url: '/services/outstation' },
    { term: 'outstation cab packages', url: '/services/outstation' },
    { term: 'airport transfer', url: '/services/airport-transfer' },
    { term: 'local sightseeing', url: '/services/local-tour' },
    { term: 'Srisailam outstation cab', url: '/tours/srisailam' },
    { term: 'Tirupati package', url: '/tours/tirupati' }
  ];

  let processedHtml = htmlContent;

  keywordMap.forEach(({ term, url }) => {
    // Escape any special regex characters in the keyword
    const escapedTerm = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    
    // 2. Smart Regex Protection:
    // \b(${escapedTerm})\b -> Matches exact word boundaries only
    // (?![^<]*>) -> Prevents matching inside HTML attributes (like <img alt="Innova Crysta">)
    // (?![^<]*<\/a>) -> Prevents matching if the word is ALREADY inside an <a> anchor tag!
    const regex = new RegExp(`\\b(${escapedTerm})\\b(?![^<]*>|[^<]*<\\/a>)`, 'i');

    // 3. Replace ONLY the first occurrence per blog post to avoid spammy SEO over-optimization
    processedHtml = processedHtml.replace(regex, `<a href="${url}" class="seo-auto-link" title="Book $1 in Hyderabad">$1</a>`);
  });

  return processedHtml;
}