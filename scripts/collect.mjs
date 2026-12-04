// Arpakone – kilpailujen kerääjä
// Hakee sources.json-tiedoston lähteet ja kirjoittaa competitions.json-tiedoston.
// RSS-syötteet puretaan suoraan. Tavalliset sivut (type "page") puretaan Gemini API:lla,
// jos ympäristömuuttuja GEMINI_API_KEY on asetettu; muuten ne ohitetaan.
// Ajo: node scripts/collect.mjs   (Node 20+, ei riippuvuuksia)

import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const ROOT = new URL('..', import.meta.url);
const OUT = new URL('competitions.json', ROOT);
const UA = 'ArpakoneBot/1.0 (henkilokohtainen kilpailukooste; https://github.com/hjesnaz/Arpakone)';
const MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
const KEY = process.env.GEMINI_API_KEY || '';
const METHODS = ['lomake', 'kysymys', 'some', 'kuitti', 'muu'];

const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => ymd(new Date());
const addDays = (s, n) => { const [y, m, d] = s.split('-').map(Number); return ymd(new Date(y, m - 1, d + n)); };
const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
const hash = s => createHash('sha1').update(s).digest('hex').slice(0, 12);

export function decode(s = '') {
  return s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}
const stripTags = s => decode(s).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

// Suomalainen päivämäärä tekstistä: "päättyy 9.12.2026", "31.1.2027 mennessä"
export function findDeadline(text) {
  const re = /(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{4})/g;
  const found = [];
  let m;
  while ((m = re.exec(text))) {
    const [, d, mo, y] = m.map(Number);
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) found.push({ date: `${y}-${pad(mo)}-${pad(d)}`, at: m.index });
  }
  if (!found.length) return '';
  const near = found.find(f => /päätty|mennessä|viimeist|asti|saakka|loppuu|arvotaan/i.test(text.slice(Math.max(0, f.at - 40), f.at + 30)));
  return (near || found[found.length - 1]).date;
}

export function classify(text) {
  const t = text.toLowerCase();
  const buy = /kuitti|ostoksen|ostamalla|osta |ostos|tilaa lehti|tilaajille/.test(t);
  const method = /kuitti/.test(t) ? 'kuitti'
    : /instagram|facebook|tiktok|kommentoi|tykkää|jaa julkaisu|tägää|tagaa/.test(t) ? 'some'
    : /kysymys|vastaa |arvaa|kerro meille/.test(t) ? 'kysymys' : 'lomake';
  return { method, buy };
}

export function parseFeed(xml, source) {
  const blocks = xml.match(/<(item|entry)[\s>][\s\S]*?<\/\1>/g) || [];
  return blocks.map(b => {
    const tag = n => { const m = b.match(new RegExp(`<${n}[^>]*>([\\s\\S]*?)</${n}>`, 'i')); return m ? m[1] : ''; };
    const href = (b.match(/<link[^>]*href="([^"]+)"/i) || [])[1];
    const url = decode(href || tag('link')).trim();
    const title = stripTags(tag('title'));
    const body = stripTags(tag('description') || tag('summary') || tag('content') || tag('content:encoded'));
    return { title, url, prize: '', org: '', deadline: findDeadline(body + ' ' + title), question: '', ...classify(body + ' ' + title), source };
  }).filter(c => c.title);
}

export function pageToText(html, base) {
  let s = html.replace(/<(script|style|noscript|svg|nav|footer|header)[\s\S]*?<\/\1>/gi, ' ');
  s = s.replace(/<a\s[^>]*href="([^"#]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_, h, t) => {
    let u; try { u = new URL(decode(h), base).href; } catch { return t; }
    return `${t} [${u}] `;
  });
  s = s.replace(/<\/(p|div|li|h\d|article|section|tr)>/gi, '\n').replace(/<br\s*\/?>/gi, '\n');
  return stripTags(s.replace(/\n/g, ' ¶ ')).replace(/\s*¶\s*/g, "\n").trim().slice(0, 30000);
}

async function gemini(prompt) {
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': KEY },
    body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json', temperature: 0 } }),
    signal: AbortSignal.timeout(90000)
  });
  if (!res.ok) throw new Error(`Gemini ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const j = await res.json();
  const text = (j.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('');
  return JSON.parse(text);
}

async function extractPage(text, source) {
  const prompt = `Alla on kilpailuja ja arvontoja listaavan verkkosivun teksti. Linkit on merkitty muotoon "teksti [https://osoite]".
Poimi jokainen erillinen kilpailu tai arvonta (enintään 60). Ohita mainokset, navigaatio ja uhkapelisivustot.
Palauta JSON-taulukko objekteja, kentät:
title (kilpailun otsikko), org (järjestäjä tai ""), prize (palkinto lyhyesti), url (kilpailun oma linkki tekstistä, https), deadline (päättymispäivä YYYY-MM-DD tai ""), method ("lomake"|"kysymys"|"some"|"kuitti"|"muu"), buy (true jos vaatii oston tai kuitin), question (kilpailukysymys tai "").
Tänään on ${today()}. Älä keksi tietoja, joita tekstissä ei ole.

TEKSTI:
${text}`;
  const arr = await gemini(prompt);
  return (Array.isArray(arr) ? arr : arr.items || []).map(c => ({ ...c, source }));
}

async function get(url) {
  const res = await fetch(url, { headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml,application/rss+xml,application/xml;q=0.9,*/*;q=0.8' }, signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

export function normalize(c) {
  const url = /^https:\/\//i.test(c.url || '') ? String(c.url) : '';
  const title = String(c.title || '').trim().slice(0, 160);
  return {
    id: hash((url || title).toLowerCase()),
    title, org: String(c.org || '').slice(0, 80), prize: String(c.prize || '').slice(0, 200), url,
    deadline: isDate(c.deadline) ? c.deadline : '', method: METHODS.includes(c.method) ? c.method : 'lomake',
    buy: !!c.buy, question: String(c.question || '').slice(0, 300), source: String(c.source || '')
  };
}

export function merge(oldItems, fresh, now = today()) {
  const byId = new Map(oldItems.map(c => [c.id, c]));
  for (const c of fresh) {
    const prev = byId.get(c.id);
    byId.set(c.id, { ...prev, ...Object.fromEntries(Object.entries(c).filter(([, v]) => v !== '' || !prev)), firstSeen: prev?.firstSeen || now, lastSeen: now });
  }
  return [...byId.values()].filter(c => {
    if (c.deadline) return c.deadline >= addDays(now, -14);
    return (c.lastSeen || c.firstSeen) >= addDays(now, -30);
  }).sort((a, b) => (a.deadline || '9999').localeCompare(b.deadline || '9999'));
}

async function main() {
  const sources = JSON.parse(await readFile(new URL('sources.json', ROOT), 'utf8'));
  let old = [];
  try { old = JSON.parse(await readFile(OUT, 'utf8')).items || []; } catch {}
  const fresh = [], log = [];
  for (const s of sources.filter(s => s.enabled !== false)) {
    try {
      const body = await get(s.url);
      let items;
      if (s.type === 'rss') items = parseFeed(body, s.name);
      else if (KEY) items = await extractPage(pageToText(body, s.url), s.name);
      else { log.push(`${s.name}: ohitettu (GEMINI_API_KEY puuttuu)`); continue; }
      const n = items.map(normalize).filter(c => c.title);
      fresh.push(...n);
      log.push(`${s.name}: ${n.length}`);
    } catch (e) {
      log.push(`${s.name}: VIRHE ${e.message}`);
    }
  }
  const seen = new Set();
  const uniq = fresh.filter(c => !seen.has(c.id) && seen.add(c.id));
  const items = merge(old, uniq);
  await writeFile(OUT, JSON.stringify({ updated: new Date().toISOString(), log, items }, null, 1) + '\n');
  console.log(log.join('\n'));
  console.log(`Yhteensä ${items.length} kilpailua (${uniq.length} tältä ajolta).`);
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch(e => { console.error(e); process.exit(1); });
