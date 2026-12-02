#!/usr/bin/env node
/**
 * scripts/generate-sitemap.js — Zero-dependency sitemap.xml generator.
 *
 * Scans root index.html, category hubs (sites/<cat>/index.html), and all simulation
 * folders (sites/<cat>/sims/<sim>/index.html) and writes sitemap.xml at the repo root.
 *
 * Usage:
 *   node scripts/generate-sitemap.js
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const BASE_URL = 'https://sudarshandev-llm.github.io/physics-simulations/';
const TODAY = new Date().toISOString().slice(0, 10);

function collectUrls() {
  const entries = [
    { loc: BASE_URL, priority: '1.0', changefreq: 'weekly' }
  ];

  const sitesDir = path.join(ROOT, 'sites');
  if (!fs.existsSync(sitesDir)) return entries;

  const categories = fs.readdirSync(sitesDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();

  for (const cat of categories) {
    const catIndex = path.join(sitesDir, cat, 'index.html');
    if (fs.existsSync(catIndex)) {
      entries.push({
        loc: `${BASE_URL}sites/${cat}/`,
        priority: '0.9',
        changefreq: 'weekly'
      });
    }

    const simsDir = path.join(sitesDir, cat, 'sims');
    if (!fs.existsSync(simsDir)) continue;

    const sims = fs.readdirSync(simsDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();

    for (const sim of sims) {
      const simIndex = path.join(simsDir, sim, 'index.html');
      if (fs.existsSync(simIndex)) {
        entries.push({
          loc: `${BASE_URL}sites/${cat}/sims/${sim}/`,
          priority: '0.8',
          changefreq: 'monthly'
        });
      }
    }
  }

  return entries;
}

function buildSitemapXml(entries) {
  const urlNodes = entries.map((e) => [
    '  <url>',
    `    <loc>${e.loc}</loc>`,
    `    <lastmod>${TODAY}</lastmod>`,
    `    <changefreq>${e.changefreq}</changefreq>`,
    `    <priority>${e.priority}</priority>`,
    '  </url>'
  ].join('\n')).join('\n');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    urlNodes,
    '</urlset>',
    ''
  ].join('\n');
}

const entries = collectUrls();
const xml = buildSitemapXml(entries);
const outPath = path.join(ROOT, 'sitemap.xml');
fs.writeFileSync(outPath, xml, 'utf8');
console.log(`Generated sitemap.xml with ${entries.length} URLs (lastmod=${TODAY}).`);
