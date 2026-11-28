// Pure prerender helpers for the homepage, shared by api/home.js (every
// request, with the live admin manifest) and scripts/sync-static.mjs (which
// bakes the same content into home.html as a static fallback). No package
// imports here, so the sync script runs with plain `node`.
import { siteInfo } from './_config.js';
import fs from 'node:fs';
import { escapeHtml } from './_pieces.js';

const PROJECTS_URL = new URL('../js/projects.js', import.meta.url);
const GALLERY_URL = new URL('../js/gallery.js', import.meta.url);

// js/projects.js is the hero slideshow renderer the browser uses too; loading
// it the same way keeps the prerendered slides byte-for-byte in sync.
function loadBrowserScript(url, name) {
  const src = fs.readFileSync(url, 'utf8');
  const win = {};
  // eslint-disable-next-line no-new-func
  new Function('window', src)(win);
  return win[name];
}
const loadHeroProjects = () => loadBrowserScript(PROJECTS_URL, 'HeroProjects');
// js/gallery.js is likewise the browser's gallery renderer.
const loadSiteGallery = () => loadBrowserScript(GALLERY_URL, 'SiteGallery');

function renderHero(cfg, manifest, HeroProjects) {
  if (!HeroProjects) return null;
  const p = cfg.projects || {};
  const bg = manifest && Array.isArray(manifest.background) ? manifest.background : [];
  const fallbackImages = [...bg, cfg.backgroundImage].filter(Boolean);
  const slides = HeroProjects
    .normalize(manifest && manifest.projects, p.slides, fallbackImages)
    .slice(0, Math.max(1, Number(p.max) || 8));
  // No slides at all (a new site): an empty hero, not the template's old one.
  if (!slides.length) return { media: '', copies: '', empty: true };
  return HeroProjects.render(slides, { author: siteInfo().name });
}

// home.html ships with REAL static content (pricing, contact links, the
// gallery, …) so the page works even if this function or the browser script
// never runs. Each request refreshes that content from the current config +
// admin manifest using the helpers below, so editing js/config.js is still the
// only step needed (run `npm run sync-static` to refresh the static copy too).

// Replace the text inside the element carrying id="ID" (text-only elements).
// Matches from the id through the rest of the opening tag to its `>`, then any
// text up to the next tag — so it works whether the element is empty or
// already holds the static fallback text.
// A blank setting clears the text (it used to leave the template's old text
// in place, so emptying a field in js/config.js didn't empty the page).
function fillText(html, id, inner) {
  if (inner == null) return html;
  const re = new RegExp(`(id="${id}"[^>]*>)[^<]*(</)`);
  return html.replace(re, (m, open, close) => `${open}${inner}${close}`);
}

// Replace everything between <!--@NAME--> and <!--/@NAME--> (used for
// containers holding nested markup, like the pricing grid).
function fillRegion(html, name, inner) {
  if (inner == null) return html;
  const re = new RegExp(`(<!--@${name}-->)[\\s\\S]*?(<!--/@${name}-->)`);
  return html.replace(re, (m, open, close) => `${open}${inner}${close}`);
}

// Point the link carrying id="ID" at a real href.
// Show or hide the element carrying id="ID" (adds/removes `hidden`;
// safe to run again on its own output).
function setHidden(html, id, hide) {
  return html.replace(new RegExp(`(<[a-z]+[^>]*\\bid="${id}"[^>]*?)(\\s+hidden)?(\\s*/?>)`), (m, open, h, close) => `${open}${hide ? ' hidden' : ''}${close}`);
}

// With no href (no phone or email set), the link is hidden.
function setHref(html, id, href) {
  if (!href) {
    return html.replace(new RegExp(`(id="${id}")\\s+href="[^"]*"(\\s+hidden)?`), (m, idAttr) => `${idAttr} href="#" hidden`);
  }
  return html.replace(new RegExp(`(id="${id}")\\s+href="[^"]*"(\\s+hidden)?`), (m, idAttr) => `${idAttr} href="${escapeHtml(href)}"`);
}

function renderPricingGrid(pricing) {
  if (!Array.isArray(pricing)) return '';
  return pricing.map((cat) => {
    const heading = `<h3>${escapeHtml(cat.category || '')}</h3>`;
    let rows = '';
    if (Array.isArray(cat.tiers)) {
      rows = cat.tiers.map((tier) => `
          <div class="pricing-tier">
            <div class="tier-head">
              <span class="tier-name">${escapeHtml(tier.name || '')}</span>
              <span class="tier-price">${escapeHtml(tier.price || '')}</span>
            </div>
            <p class="tier-desc">${escapeHtml(tier.description || '')}</p>
          </div>`).join('');
    } else if (cat.rate) {
      rows = `
          <div class="pricing-tier pricing-rate">
            <div class="tier-head">
              <span class="tier-price rate-price">${escapeHtml(cat.rate)}</span>
            </div>
            ${cat.description ? `<p class="tier-desc">${escapeHtml(cat.description)}</p>` : ''}
          </div>`;
    }
    return `<div class="pricing-category">${heading}${rows}</div>`;
  }).join('');
}

function renderOfferingsGrid(offerings) {
  if (!Array.isArray(offerings)) return '';
  return offerings.map((o) => `
        <article class="offering-card">
          <h3 class="offering-title">${escapeHtml(o.title || '')}</h3>
          ${o.description ? `<p class="offering-desc">${escapeHtml(o.description)}</p>` : ''}
      ${o.price ? `<p class="offering-price">${escapeHtml(o.price)}</p>` : ''}
      ${Array.isArray(o.tiers) && o.tiers.length ? `<ul class="offering-tiers">${o.tiers.map((t) => `<li class="offering-tier"><div class="offering-tier-head"><span class="offering-tier-name">${escapeHtml(t.name || '')}</span><span class="offering-tier-price">${escapeHtml(t.price || '')}</span></div>${t.detail ? `<p class="offering-tier-detail">${escapeHtml(t.detail)}</p>` : ''}</li>`).join('')}</ul>` : ''}
      ${o.footnote ? `<p class="offering-footnote">${escapeHtml(o.footnote)}</p>` : ''}
          ${o.deposit ? `
          <div class="offering-deposit">
            <span class="offering-deposit-label">Required deposit</span>
            <span class="offering-deposit-amount">${escapeHtml(o.deposit)}</span>
            ${o.depositNote ? `<span class="offering-deposit-note">${escapeHtml(o.depositNote)}</span>` : ''}
            ${o.insuranceNote ? `<span class="offering-deposit-note offering-insurance">${escapeHtml(o.insuranceNote)}</span>` : ''}
          </div>` : ''}
          <a class="btn btn-primary offering-cta" href="#intake-form">${escapeHtml(o.cta || 'Start an inquiry')}</a>
        </article>`).join('');
}

function prerender(html, cfg, heroHtml, galleryHtml) {
  const hero = cfg.hero || {};
  const bio = cfg.bio || {};
  const contact = cfg.contact || {};
  const telHref = contact.phone ? `tel:${String(contact.phone).replace(/[^\d+]/g, '')}` : '';
  const mailHref = contact.email ? `mailto:${contact.email}` : '';

  const bioParas = Array.isArray(bio.paragraphs)
    ? bio.paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join('')
    : '';

  let out = html;
  // Hero + availability
  out = fillText(out, 'availability-label', escapeHtml(hero.availabilityLabel || ''));
  out = fillText(out, 'availability-subtext', escapeHtml(hero.availabilitySubtext || ''));
  out = fillText(out, 'hero-heading', escapeHtml(hero.heading || siteInfo(cfg).name || ''));
  out = fillText(out, 'hero-subheading', escapeHtml(hero.subheading || ''));
  // Current projects slideshow
  if (heroHtml) {
    out = fillRegion(out, 'hero-media', heroHtml.media);
    out = fillRegion(out, 'hero-copies', heroHtml.copies);
    out = out.replace(/<header class="hero( hero-plain)?"/, `<header class="hero${heroHtml.empty ? ' hero-plain' : ''}"`);
  }
  // Featured Work gallery
  out = fillRegion(out, 'gallery-featured', galleryHtml);
  // Bio
  out = fillText(out, 'bio-heading', escapeHtml(bio.heading || ''));
  out = fillRegion(out, 'bio-paragraphs', bioParas);
  // Pricing
  out = fillText(out, 'pricing-note', escapeHtml(cfg.pricingNote || ''));
  out = fillRegion(out, 'pricing-grid', renderPricingGrid(cfg.pricing));
  // Bookable services (demos + on-site carving)
  out = fillText(out, 'offerings-heading', escapeHtml(cfg.offeringsHeading || ''));
  out = fillRegion(out, 'offerings-grid', renderOfferingsGrid(cfg.offerings));
  // Contact links
  out = setHref(out, 'call-btn', telHref);
  out = setHref(out, 'email-btn', mailHref);
  out = setHref(out, 'footer-email', mailHref);
  out = setHref(out, 'footer-phone', telHref);
  out = fillText(out, 'footer-email', escapeHtml(contact.email || ''));
  out = fillText(out, 'footer-phone', escapeHtml(contact.phoneDisplay || contact.phone || ''));
  // Instagram: only shown once a real URL is set in js/config.js.
  const ig = String(contact.instagram || '').trim();
  if (/^https:\/\//i.test(ig)) {
    out = setHref(out, 'hero-instagram', ig);
    out = setHref(out, 'footer-instagram', ig);
    out = out.replace(/(id="(?:hero-instagram|footer-instagram|footer-instagram-divider)"[^>]*?)\s+hidden(?=[\s>])/g, '$1');
  }
  out = fillText(out, 'footer-year', String(new Date().getFullYear()));
  // Sections with nothing in them stay hidden (an empty slate shows only
  // what's real); each appears as soon as its setting is filled in.
  const pricing = Array.isArray(cfg.pricing) ? cfg.pricing : [];
  const offerings = Array.isArray(cfg.offerings) ? cfg.offerings : [];
  out = setHidden(out, 'hero-availability', !String(hero.availabilityLabel || '').trim());
  out = setHidden(out, 'bio', !(Array.isArray(bio.paragraphs) && bio.paragraphs.length) && !bio.photo);
  out = setHidden(out, 'pricing', !pricing.length && !String(cfg.pricingNote || '').trim());
  out = setHidden(out, 'offerings', !offerings.length);
  out = setHidden(out, 'hero-offerings-link', !offerings.length);
  out = setHidden(out, 'footer-email-divider', !contact.email);
  out = setHidden(out, 'footer-phone-divider', !contact.phone);
  return out;
}

// Prerender the Featured Work gallery with the same renderer the browser uses.
function renderFeaturedGallery(cfg, manifest, SiteGallery) {
  if (!SiteGallery) return '';
  const meta = (cfg.galleries || {}).featured;
  if (!meta) return '';
  const photos = SiteGallery.photosFor('featured', manifest || {});
  return SiteGallery.render(meta, photos, { author: siteInfo().name });
}

export {
  prerender, renderPricingGrid, renderOfferingsGrid, renderHero, renderFeaturedGallery,
  loadHeroProjects, loadSiteGallery,
};
