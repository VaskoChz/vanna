/* Vanna 3 — la liste du soir.
   Pas d'horaire : une liste ordonnée de tâches, chacune avec une durée réaliste, tirée de l'emploi du temps
   (cfg.timetable), des échéances (items) et des colles de l'agenda. Rien à remplir, rien qui s'accumule :
   la liste d'un jour ne dépend que de ces données, jamais de ce qui a été coché les jours d'avant.
   Pur, sans dépendance : le même fichier sert à la page (téléphone et iPhone) et aux tests (node).
   Dates « AAAA-MM-JJ » et heures « HH:MM », à l'heure de Paris. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.VannaListe = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var VERSION = '3.0.0';

  var DEFAUTS = {
    subjects: {
      maths:    { label: 'Maths',          color: '#ec6a58' },
      physique: { label: 'Physique',       color: '#e9a23b' },
      chimie:   { label: 'Chimie',         color: '#8db37a' },
      anglais:  { label: 'Anglais',        color: '#c98bd0' },
      francais: { label: 'Français-philo', color: '#d9a98c' },
      info:     { label: 'Informatique',   color: '#a89c95' },
      tipe:     { label: 'TIPE',           color: '#c9b458' },
      autre:    { label: 'Autre',          color: '#9c8f8c' }
    },
    // Matières dont on reprend le cours le soir même.
    srSubjects: ['maths', 'physique', 'chimie'],
    timetable: {},
    // Temps de travail perso, par jour (1 = lundi … 7 = dimanche).
    windows: {
      1: [['17:00', '21:30']], 2: [['17:00', '21:30']], 3: [['17:00', '21:30']],
      4: [['18:30', '21:30']], 5: [['16:15', '21:30']], 6: [], 7: [['10:00', '12:00'], ['14:00', '18:00']]
    },
    holidays: [],
    collePrep: { maths: 60, physique: 60, chimie: 45, anglais: 30, francais: 30, 'default': 45 },
    dsPrep: [90, 60, 45],
    langues: {
      anglais: { minutes: 15, jours: [1, 3, 5], activites: [
        'Vocabulaire : une série de cartes de The Big Picture (le chapitre du moment), à voix haute',
        'Presse : un article court en anglais (BBC News, The Guardian), 5 mots nouveaux notés, puis un résumé oral d’une minute',
        'Grammaire : une règle à revoir (temps, modaux, faux amis) et 5 phrases de thème'] },
      francais: { minutes: 20, jours: [2, 4, 7], activites: [
        'Lecture : avance dans une œuvre du programme (L’Œuvre de Zola, Un lieu à soi de Woolf, Ion ou La République X de Platon), 20 pages',
        'Citations : 5 citations à apprendre, avec leur sens et l’œuvre',
        'Dissertation : un sujet sur les arcanes de la création, problématique et plan en 20 minutes',
        'Fiche : relis la fiche d’une œuvre et note 3 idées pour le thème'] }
    },
    v3: {
      // Reprendre un cours : de 45 min à 1 h 15 pour 2 h de cours (choix de Vassil, 16/12/2026), au prorata.
      reprise: { min: 45, max: 75, pour: 120 },
      exercices: true,
      langues: true,
      notif: true,
      // Où trouver le programme de colle de chaque matière.
      liens: {
        maths: 'https://cahier-de-prepa.fr/pc*-corot/',
        physique: 'https://cahier-de-prepa.fr/pc*-corot/progcolles?phys',
        chimie: 'http://jmajoubert.free.fr/joubert_enseignement.html'
      }
    }
  };

  // Priorités : l'ordre de la liste. Ce qui est sous SEUIL_VISIBLE et ne rentre pas dans la soirée n'est pas affiché.
  var PRIO = { colle: 100, dmFin: 97, ds: [96, 86, 76], reprise: 95, todoJour: 94, interro: [92, 70], admRetard: 90, todoRetard: 75, lang: 62, exo: 10 };
  var SEUIL_VISIBLE = 80;
  var ORDRE = { todo: 1, colle: 2, dm: 3, ds: 4, reprise: 5, interro: 6, lang: 8, exo: 9 };

  // ---------------------------------------------------------------- dates et heures
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function parseDate(s) { var p = String(s).split('-'); return Date.UTC(+p[0], +p[1] - 1, +p[2]); }
  function fmtDate(ms) { var d = new Date(ms); return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()); }
  function addDays(s, n) { return fmtDate(parseDate(s) + n * 86400000); }
  function diffDays(a, b) { return Math.round((parseDate(b) - parseDate(a)) / 86400000); }
  function weekday(s) { var w = new Date(parseDate(s)).getUTCDay(); return w === 0 ? 7 : w; }
  function weekStart(s) { return addDays(s, 1 - weekday(s)); }
  var JOURS = ['', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.', 'dim.'];
  var JOURS_LONG = ['', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
  var MOIS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
  var MOIS_LONG = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
  function fmtDay(s) { var p = String(s).split('-'); return JOURS[weekday(s)] + ' ' + (+p[2]) + ' ' + MOIS[+p[1] - 1]; }
  function fmtDayLong(s) { var p = String(s).split('-'); return JOURS_LONG[weekday(s)] + ' ' + (+p[2] === 1 ? '1er' : +p[2]) + ' ' + MOIS_LONG[+p[1] - 1]; }
  function relDay(from, to) {
    var d = diffDays(from, to);
    if (d === 0) return "aujourd'hui";
    if (d === 1) return 'demain';
    if (d === -1) return 'hier';
    if (d > 1 && d < 7) return JOURS_LONG[weekday(to)];
    return fmtDay(to);
  }
  function hm(s) { var p = String(s).split(':'); return (+p[0]) * 60 + (+p[1] || 0); }
  function fmtHM(m) { m = Math.max(0, Math.min(24 * 60, Math.round(m))); return pad(Math.floor(m / 60)) + ':' + pad(m % 60); }
  function hText(t) { var p = String(t).split(':'); return (+p[0]) + 'h' + (p[1] && p[1] !== '00' ? p[1] : ''); }
  function r5(m) { return Math.round(m / 5) * 5; }
  function down5(m) { return Math.floor(m / 5) * 5; }
  function clamp(x, a, b) { return Math.max(a, Math.min(b, x)); }
  function fmtDur(m) { m = Math.round(m); if (m < 60) return m + ' min'; var h = Math.floor(m / 60), r = m % 60; return h + ' h' + (r ? ' ' + pad(r) : ''); }
  function cap(s) { s = String(s || ''); return s.charAt(0).toUpperCase() + s.slice(1); }
  function dot(s) { s = String(s || '').trim(); return !s || /[.!?…]$/.test(s) ? s : s + '.'; }
  function trunc(s, n) { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; }

  function easter(y) {
    var a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4,
      f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30,
      i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451),
      month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
    return y + '-' + pad(month) + '-' + pad(day);
  }
  function publicHoliday(s) {
    var md = String(s).slice(5), e = easter(+String(s).slice(0, 4));
    if (['01-01', '05-01', '05-08', '07-14', '08-15', '11-01', '11-11', '12-25'].indexOf(md) >= 0) return true;
    return s === addDays(e, 1) || s === addDays(e, 39) || s === addDays(e, 50);
  }

  var _fmt = null;
  // Heure de Paris d'un instant ISO (« 2026-12-16T18:05:00Z » → « 2026-12-16T19:05 »).
  function parisLocal(iso) {
    if (!iso) return '';
    iso = String(iso);
    if (!/([zZ]|[+-]\d\d:?\d\d)$/.test(iso)) return iso.slice(0, 16);
    try {
      _fmt = _fmt || new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
      var parts = {};
      _fmt.formatToParts(new Date(iso)).forEach(function (p) { parts[p.type] = p.value; });
      return parts.year + '-' + parts.month + '-' + parts.day + 'T' + parts.hour + ':' + parts.minute;
    } catch (err) { return iso.slice(0, 16); }
  }
  function parisNow(d) {
    var s = parisLocal((d || new Date()).toISOString());
    return { date: s.slice(0, 10), time: s.slice(11, 16), iso: s };
  }

  // ---------------------------------------------------------------- réglages
  function isObj(x) { return !!x && typeof x === 'object' && !Array.isArray(x); }
  function merge(base, over) {
    if (!isObj(over)) return base;
    var out = {}, k;
    for (k in base) out[k] = base[k];
    for (k in over) if (over[k] !== undefined && over[k] !== null) out[k] = isObj(base[k]) && isObj(over[k]) ? merge(base[k], over[k]) : over[k];
    return out;
  }
  function withDefaults(cfg) { return merge(DEFAUTS, cfg || {}); }

  // ---------------------------------------------------------------- matières
  var SUBJ_RX = [['maths', /math/i], ['physique', /physi/i], ['chimie', /chimi/i], ['anglais', /anglais|english/i],
    ['francais', /fran[cç]ais|philo/i], ['info', /\binfo/i], ['tipe', /tipe/i]];
  function subjectOf(text) {
    for (var i = 0; i < SUBJ_RX.length; i++) if (SUBJ_RX[i][1].test(text || '')) return SUBJ_RX[i][0];
    return 'autre';
  }
  function label(cfg, s) { return (cfg.subjects[s] && cfg.subjects[s].label) || (s ? String(s) : 'Autre'); }
  function low(cfg, s) { var l = label(cfg, s); return s === 'tipe' ? l : l.toLowerCase(); }
  function withDe(cfg, s) {
    if (!s || s === 'autre') return '';
    var l = low(cfg, s);
    return (/^[aeiouyéèêàâîïôûh]/i.test(l) ? "d'" : 'de ') + l;
  }

  // ---------------------------------------------------------------- agenda
  // Événement Google Agenda → { id, title, start:"AAAA-MM-JJTHH:MM", end, allDay, desc, location }
  function normalizeEvent(raw) {
    if (raw && raw.title != null && typeof raw.start === 'string') return raw;
    var st = (raw && raw.start) || {}, en = (raw && raw.end) || {};
    var allDay = !!st.date && !st.dateTime;
    return {
      id: raw.id, title: raw.summary || '', desc: raw.description || '', location: raw.location || '',
      allDay: allDay, start: allDay ? st.date : parisLocal(st.dateTime), end: allDay ? en.date : parisLocal(en.dateTime)
    };
  }
  function isVannaEvent(e) { return /\[vanna\]/.test(e.desc || ''); }
  // Le lycée : le colloscope (colles, TD, TP) et ce qui en a le nom.
  function isSchoolEvent(e) { return !isVannaEvent(e) && (/colloscope/i.test(e.desc || '') || /^\s*(colle|kh[ôo]lle|TD|TP|DS|IE|interro|cours)\b/i.test(e.title || '')); }
  function isColle(e) { return !isVannaEvent(e) && /^\s*(colle|kh[ôo]lle)/i.test(e.title || ''); }
  function colleTeacher(e) { var m = String(e.title || '').split(/\s[–—-]\s/); return m.length > 1 ? m[m.length - 1].trim() : ''; }
  function eventsOn(date, events) {
    return (events || []).filter(function (e) { return e && !e.allDay && e.start && e.start.slice(0, 10) === date; });
  }

  // ---------------------------------------------------------------- journées
  function dayInfo(date, cfg) {
    var wd = weekday(date), hol = null, i, list = cfg.holidays || [];
    for (i = 0; i < list.length; i++) if (list[i] && list[i].from <= date && date <= list[i].to) { hol = list[i]; break; }
    var type, win;
    var cours = !hol && wd <= 5 && !publicHoliday(date);
    if (hol) { type = 'vacances'; win = hol.windows || cfg.windows[7] || []; }
    else if (wd <= 5 && publicHoliday(date)) { type = 'ferie'; win = cfg.windows[7] || []; }
    else if (wd >= 6) { type = 'weekend'; win = cfg.windows[wd] || cfg.windows[String(wd)] || []; }
    else { type = 'cours'; win = cfg.windows[wd] || cfg.windows[String(wd)] || []; }
    return {
      date: date, wd: wd, type: type, cours: cours, label: (hol && hol.label) || (type === 'ferie' ? 'Jour férié' : ''),
      windows: (win || []).map(function (w) { return [hm(w[0]), hm(w[1])]; }).filter(function (w) { return w[1] > w[0]; })
    };
  }
  function classesOn(wd, cfg) {
    var list = (cfg.timetable && (cfg.timetable[wd] || cfg.timetable[String(wd)])) || [];
    return list.filter(function (c) { return c && c.s && c.start; }).slice().sort(function (a, b) { return hm(a.start) - hm(b.start); });
  }
  // Ce qui occupe la soirée : le lycée (colles, TD, TP du colloscope) et les DS ou interros à heure fixe.
  // Les autres agendas du téléphone ne comptent pas : c'est Vassil qui décide.
  function busyFor(date, events, items) {
    var out = [];
    eventsOn(date, events).forEach(function (e) {
      if (!isSchoolEvent(e)) return;
      var s = hm(e.start.slice(11, 16));
      var en = e.end && e.end.slice(0, 10) === date ? hm(e.end.slice(11, 16)) : 24 * 60;
      out.push([s, en]);
    });
    (items || []).forEach(function (it) {
      if (it.status && it.status !== 'open') return;
      if ((it.type === 'ds' || it.type === 'interro') && it.date === date && it.time) {
        var s = hm(it.time), d = it.durMin || (it.type === 'ds' ? 240 : 60);
        out.push([s, s + d]);
      }
    });
    return out;
  }
  function retirer(wins, busy) {
    var free = wins.map(function (w) { return [w[0], w[1]]; });
    busy.forEach(function (b) {
      var next = [];
      free.forEach(function (f) {
        if (b[1] <= f[0] || b[0] >= f[1]) { next.push(f); return; }
        if (b[0] > f[0]) next.push([f[0], b[0]]);
        if (b[1] < f[1]) next.push([b[1], f[1]]);
      });
      free = next;
    });
    return free.filter(function (f) { return f[1] - f[0] >= 15; }).sort(function (a, b) { return a[0] - b[0]; });
  }
  function plagesDu(date, cfg, events, items) {
    var info = dayInfo(date, cfg);
    return { info: info, plages: retirer(info.windows, busyFor(date, events, items)) };
  }
  // La veille de travail d'une épreuve : le jour le plus proche avant elle (3 jours au plus) qui a du temps libre.
  function prepDay(X, cfg, events, items) {
    for (var k = 1; k <= 3; k++) { var d = addDays(X, -k); if (plagesDu(d, cfg, events, items).plages.length) return d; }
    return addDays(X, -1);
  }
  function joursDeTravail(from, to, cfg, events, items) {
    var n = 0;
    for (var d = from; d < to; d = addDays(d, 1)) if (plagesDu(d, cfg, events, items).plages.length) n++;
    return n;
  }

  // ---------------------------------------------------------------- la liste
  function ouvert(i) { return i && (!i.status || i.status === 'open'); }
  function dureeLabel(t) { return t.min && t.max && t.min !== t.max ? fmtDur(t.min) + ' à ' + fmtDur(t.max) : fmtDur(t.minutes); }

  function liste(input) {
    var cfg = withDefaults(input.cfg), D = input.date;
    var v3 = cfg.v3 || DEFAUTS.v3;
    var events = (input.events || []).map(normalizeEvent).filter(function (e) { return e && e.start; });
    var items = (input.items || []).filter(ouvert);
    var pd = plagesDu(D, cfg, events, items), info = pd.info, plages = pd.plages;
    var capacite = plages.reduce(function (a, p) { return a + p[1] - p[0]; }, 0);
    var T = [], notes = [];
    function ajouter(t) { T.push(t); return t; }

    // Épreuves du jour par matière (heure de la première), pour finir une tâche du jour avant elles.
    var epreuves = {};
    function noter(s, h, quoi) { if (epreuves[s] == null || h < epreuves[s].h) epreuves[s] = { h: h, quoi: quoi }; }
    eventsOn(D, events).forEach(function (e) { if (isColle(e)) noter(subjectOf(e.title), hm(e.start.slice(11, 16)), 'la colle'); });
    items.forEach(function (i) { if ((i.type === 'ds' || i.type === 'interro') && i.date === D && i.time) noter(i.subject || 'autre', hm(i.time), i.type === 'ds' ? 'le DS' : 'l’interro'); });

    // 1. Colles à préparer ce soir (la veille de travail de la colle).
    var vues = {};
    events.forEach(function (e) {
      if (!isColle(e) || e.allDay) return;
      var X = e.start.slice(0, 10);
      if (X <= D || diffDays(D, X) > 4 || prepDay(X, cfg, events, items) !== D) return;
      var s = subjectOf(e.title), key = 'colle:' + s + ':' + X;
      if (vues[key]) return;
      vues[key] = 1;
      var m = cfg.collePrep[s] || cfg.collePrep['default'] || 45, t = colleTeacher(e);
      var quand = relDay(D, X) + ' ' + hText(e.start.slice(11, 16));
      var quoi = s === 'anglais' ? 'Écoute l’audio envoyé par la prof, prépare ta synthèse et ton commentaire.'
        : s === 'francais' ? 'Revois le thème et prépare un plan de réponse.'
        : 'Questions de cours d’abord (énoncés et démonstrations), puis deux exercices types.';
      var prog = programmeDe(s, X, items);
      ajouter({ kind: 'colle', key: key, subject: s, title: 'Préparer la colle ' + withDe(cfg, s), minutes: m, min: Math.max(20, m - 15), max: m + 15,
        priority: PRIO.colle, quand: X,
        detail: cap(quand) + (t ? ' avec ' + t : '') + (e.location ? ', ' + e.location : '') + '. ' + quoi + (prog && prog.programme && !/^En ligne/.test(prog.programme) ? ' Programme : ' + trunc(prog.programme, 240) : ''),
        lien: (v3.liens || {})[s] || '' });
    });

    // 2. DS des trois prochains jours.
    var vusDs = {};
    items.filter(function (i) { return i.type === 'ds' && i.date && i.date > D; }).forEach(function (it) {
      var dd = diffDays(D, it.date);
      if (dd > 3) return;
      var s = it.subject || 'autre', multi = Array.isArray(it.subjects) && it.subjects.length > 1;
      if (vusDs[it.date + ':' + s]) return;
      vusDs[it.date + ':' + s] = 1;
      var m = cfg.dsPrep[dd - 1] || 45;
      ajouter({ kind: 'ds', key: 'ds:' + it.id, subject: s, item: it.id, title: multi ? 'Réviser le DS : ' + it.title : 'Réviser le DS ' + withDe(cfg, s),
        minutes: m, min: Math.max(30, m - 15), max: m + 30, priority: PRIO.ds[dd - 1], quand: it.date,
        detail: dot('DS ' + relDay(D, it.date) + (it.time ? ' à ' + hText(it.time) : '')) + ' ' + (it.programme ? dot('Programme : ' + trunc(it.programme, 240)) + ' ' : '') +
          (dd === 1 ? 'Relis tes fiches et fais une partie d’un sujet type en temps limité. Couche-toi tôt.' : 'Questions de cours des chapitres au programme, puis exercices classiques.') });
      if (dd === 1) notes.push('Demain' + (it.time ? ' ' + hText(it.time) : '') + ' : ' + (multi ? it.title : 'DS ' + withDe(cfg, s)) + '. Couche-toi tôt.');
    });

    // 3. Interros des deux prochains jours.
    items.filter(function (i) { return i.type === 'interro' && i.date && i.date > D; }).forEach(function (it) {
      var dd = diffDays(D, it.date);
      if (dd > 2) return;
      var m = dd === 1 ? (it.estMin || 40) : 20;
      ajouter({ kind: 'interro', key: 'int:' + it.id, subject: it.subject || 'autre', item: it.id, title: it.title || 'Préparer l’interro',
        minutes: m, min: m, max: m, priority: PRIO.interro[dd - 1], quand: it.date,
        detail: dot('Interro ' + relDay(D, it.date)) + (it.programme ? ' ' + dot('Sur : ' + trunc(it.programme, 240)) : '') });
    });

    // 4. DM et DL : un morceau chaque soir entre la distribution et le rendu, et la veille, le finir.
    // Pas de suivi de l'avancement : « DM terminé » (ou cocher « Finir ») suffit à ne plus le proposer.
    var bestDm = {};
    items.filter(function (i) { return i.type === 'dm' && i.date; }).forEach(function (it) {
      var k = it.date + ':' + (it.subject || 'autre');
      if (!bestDm[k]) bestDm[k] = it;
    });
    Object.keys(bestDm).sort().map(function (k) { return bestDm[k]; }).forEach(function (it) {
      var debut = it.start || addDays(it.date, -7);
      if (debut > D || it.date <= D) return;
      var dd = diffDays(D, it.date), est = it.estMin || 240;
      var nTot = Math.max(1, joursDeTravail(debut, it.date, cfg, events, items)), nRest = Math.max(1, joursDeTravail(D, it.date, cfg, events, items));
      if (!plages.length) return;
      var veille = nRest === 1 || dd === 1;
      var s = it.subject || 'autre', titre = it.title || ('DM ' + withDe(cfg, s));
      if (veille) {
        var mf = clamp(r5(est / nTot) + 30, 60, 150);
        ajouter({ kind: 'dm', key: 'dm:' + it.id, subject: s, item: it.id, fin: true, title: 'Finir : ' + titre, minutes: mf, min: 45, max: 150,
          priority: PRIO.dmFin, quand: it.date, detail: dot('À rendre ' + relDay(D, it.date)) + ' Termine-le ce soir. Si c’est déjà fait, coche-le.' });
        notes.push('« ' + titre + ' » à rendre ' + relDay(D, it.date) + '.');
      } else {
        var m = clamp(r5(est / nTot), 45, 90);
        ajouter({ kind: 'dm', key: 'dm:' + it.id, subject: s, item: it.id, title: 'Avancer : ' + titre, minutes: m, min: Math.max(30, m - 15), max: m + 30,
          priority: Math.round(70 + 20 / nRest), quand: it.date, detail: dot('À rendre ' + relDay(D, it.date)) + ' Un morceau ce soir : il reste ' + nRest + ' soirée' + (nRest > 1 ? 's' : '') + ' avant le rendu.' });
      }
    });

    // 5. Reprendre les cours du jour (maths, physique, chimie), au prorata de leur durée.
    if (info.cours) {
      var rp = v3.reprise || DEFAUTS.v3.reprise, parS = {}, ordreS = [];
      classesOn(info.wd, cfg).forEach(function (c) {
        if (cfg.srSubjects.indexOf(c.s) < 0) return;
        var dur = c.end ? Math.max(30, hm(c.end) - hm(c.start)) : 60;
        if (!parS[c.s]) { parS[c.s] = { dur: 0, h: [] }; ordreS.push(c.s); }
        parS[c.s].dur += dur;
        parS[c.s].h.push(hText(c.start) + (c.end ? '–' + hText(c.end) : ''));
      });
      ordreS.forEach(function (s) {
        // Deux séances le même jour (souvent un cours et un TD) : la reprise reste celle d'un cours de 2 h au plus.
        var dur = parS[s].dur, q = Math.min(dur, rp.pour || 120) / (rp.pour || 120);
        var mn = Math.max(15, r5(rp.min * q)), mx = Math.max(mn, r5(rp.max * q)), m = clamp(r5((rp.min + rp.max) / 2 * q), mn, mx);
        ajouter({ kind: 'reprise', key: 'reprise:' + s, subject: s, title: 'Reprendre le cours ' + withDe(cfg, s), minutes: m, min: mn, max: mx, priority: PRIO.reprise,
          detail: fmtDur(dur) + ' de cours aujourd’hui (' + parS[s].h.join(', ') + '). Relis-le tant qu’il est frais, refais les démonstrations sans regarder, et note ce qui coince.' });
      });
    }

    // 6. Démarches et petites tâches (échéances de type tâche ou démarche).
    var softDay = !info.cours;
    items.filter(function (i) { return (i.type === 'todo' || i.type === 'admin') && (!i.start || i.start <= D); }).map(function (it) {
      var dd = it.date ? diffDays(D, it.date) : null;
      if (dd !== null && dd < -14) return null;
      if (it.preferWeekend && !softDay && (dd === null || dd > 3)) return null;
      var est = it.estMin || 20, m = clamp(r5(est), 10, 90);
      var pr = dd === null ? 45 : dd < 0 ? (it.type === 'admin' ? PRIO.admRetard : PRIO.todoRetard) : dd === 0 ? PRIO.todoJour : Math.round(60 + 30 / dd);
      var ep = dd === 0 ? (it.time ? { h: hm(it.time), quoi: '' } : epreuves[it.subject || 'autre']) : null;
      var quand = it.date ? (dd < 0 ? 'En retard : c’était pour ' + fmtDay(it.date) + '.' : ep ? 'À finir avant ' + (ep.quoi ? ep.quoi + ' de ' : '') + hText(fmtHM(ep.h)) + '.' : 'À faire ' + (dd === 0 ? 'aujourd’hui' : 'avant ' + relDay(D, it.date)) + '.') : '';
      var t = { kind: 'todo', key: 'todo:' + it.id, subject: it.subject || 'autre', item: it.id, title: it.title || 'Tâche', minutes: m, min: m, max: m,
        priority: ep ? 99 : pr, quand: it.date || null, detail: quand + (it.notes ? ' ' + dot(trunc(it.notes, 240)) : '') };
      if (ep) t.avant = fmtHM(ep.h);
      return t;
    }).filter(Boolean).sort(function (a, b) { return b.priority - a.priority; }).slice(0, 3).forEach(ajouter);

    // 7. Petits créneaux de français et d'anglais, certains soirs (pas la veille ou le jour d'une épreuve de la matière).
    if (v3.langues !== false) ['anglais', 'francais'].forEach(function (s) {
      var L = cfg.langues && cfg.langues[s];
      if (!L || !(L.minutes > 0) || !plages.length) return;
      var jours = L.jours || [], pos = jours.indexOf(weekday(D));
      if (pos < 0) return;
      if (epreuves[s] || T.some(function (t) { return t.subject === s && /^(colle|ds|interro)$/.test(t.kind); })) return;
      var acts = (L.activites || []).filter(function (a) { return String(a || '').trim(); });
      var k = Math.floor(diffDays('2026-01-05', D) / 7) * Math.max(1, jours.length) + pos;
      var a = acts.length ? String(acts[((k % acts.length) + acts.length) % acts.length]).trim() : '';
      var court = a.split(/\s*:\s*/)[0], lab = s === 'anglais' ? 'Anglais' : 'Français';
      ajouter({ kind: 'lang', key: 'lang:' + s, subject: s, title: lab + (a.indexOf(':') > 0 && court.length <= 30 ? ' · ' + court.toLowerCase() : ''), minutes: L.minutes, min: L.minutes, max: L.minutes,
        priority: PRIO.lang, detail: a ? dot(a) : 'Petit créneau ' + withDe(cfg, s) + '.' });
    });

    // Jour sans temps de travail prévu (samedi…) : seulement ce qui doit être fini avant une heure aujourd'hui.
    if (!plages.length) T = T.filter(function (t) { return t.avant || t.priority >= 99; });

    // Ordre de la liste : le plus important d'abord.
    T.sort(function (a, b) { return (b.priority - a.priority) || ((ORDRE[a.kind] || 9) - (ORDRE[b.kind] || 9)); });
    // Ce qui n'est pas indispensable et ne rentre pas dans la soirée n'apparaît pas ; l'indispensable reste, même au-delà.
    var cumul = 0, garde = [];
    T.forEach(function (t) {
      if (t.priority < SEUIL_VISIBLE && cumul + t.minutes > capacite) return;
      cumul += t.minutes; garde.push(t);
    });
    T = garde;

    // 8. Des exercices, s'il reste au moins 45 min.
    var libre = capacite - cumul;
    if (v3.exercices !== false && libre >= 45) {
      var prefs = [];
      events.forEach(function (e) {
        if (!isColle(e)) return;
        var dd = diffDays(D, e.start.slice(0, 10));
        if (dd >= 2 && dd <= 3) prefs.push({ s: subjectOf(e.title), why: 'la colle ' + relDay(D, e.start.slice(0, 10)) });
      });
      items.forEach(function (it) {
        if (it.type === 'ds' && it.date) { var dd = diffDays(D, it.date); if (dd >= 4 && dd <= 8) prefs.push({ s: it.subject, why: 'le DS ' + relDay(D, it.date) }); }
      });
      var rot = cfg.srSubjects.slice(), off = ((diffDays('2026-01-05', D) % rot.length) + rot.length) % rot.length;
      rot.slice(off).concat(rot.slice(0, off)).forEach(function (s) { prefs.push({ s: s, why: '' }); });
      var p = prefs.filter(function (x) { return x.s && cfg.srSubjects.indexOf(x.s) >= 0; })[0];
      if (p) {
        var me = Math.min(60, down5(libre));
        T.push({ kind: 'exo', key: 'exo', subject: p.s, title: 'Exercices ' + withDe(cfg, p.s), minutes: me, min: 30, max: me, priority: PRIO.exo,
          detail: (p.why ? 'En vue de ' + p.why + '. ' : '') + 'Refais les exercices du TD que tu n’as pas réussis seul, puis un nouvel exercice sans regarder la correction.' });
        cumul += me;
      }
    }

    T.forEach(function (t, i) { t.n = i + 1; t.duree = dureeLabel(t); });
    var debut = plages.length ? fmtHM(plages[0][0]) : null, fin = plages.length ? fmtHM(plages[plages.length - 1][1]) : null;
    return {
      v: VERSION, date: D, jour: { type: info.type, label: info.label, cours: info.cours },
      plages: plages.map(function (p) { return [fmtHM(p[0]), fmtHM(p[1])]; }),
      debut: debut, fin: fin, capacite: capacite, total: cumul,
      taches: T, notes: notes,
      notifA: v3.notif !== false && T.length && debut ? debut : null
    };
  }

  // Le programme de colle d'une matière pour la semaine d'une date (échéances de type « prog », s'il y en a).
  function programmeDe(subject, date, items) {
    var best = null;
    (items || []).forEach(function (it) {
      if (it.type !== 'prog' || it.subject !== subject || !it.date || !ouvert(it)) return;
      var to = it.until || addDays(weekStart(it.date), 6);
      if (it.date <= date && date <= to && (!best || best.date < it.date)) best = it;
    });
    return best;
  }

  // ---------------------------------------------------------------- où en est la soirée
  // À l'heure « now » (HH:MM) et avec les tâches cochées : le temps qui reste, et jusqu'à quel numéro ça rentre.
  function etat(L, now, coches) {
    coches = coches || {};
    var t = now ? hm(now) : 0, plages = (L.plages || []).map(function (p) { return [hm(p[0]), hm(p[1])]; });
    var reste = plages.reduce(function (a, p) { return a + Math.max(0, p[1] - Math.max(p[0], t)); }, 0);
    var avant = plages.length && t < plages[0][0], fini = !plages.length || t >= plages[plages.length - 1][1];
    var aFaire = (L.taches || []).filter(function (x) { return !coches[x.key]; });
    var cumul = 0, jusqua = 0, depasse = null;
    aFaire.forEach(function (x) {
      if (depasse) return;
      if (cumul + x.minutes <= reste) { cumul += x.minutes; jusqua = x.n; } else depasse = x.n;
    });
    var total = aFaire.reduce(function (a, x) { return a + x.minutes; }, 0);
    return {
      reste: reste, avant: !!avant, fini: !!fini && !!plages.length, sansSoiree: !plages.length,
      faites: (L.taches || []).length - aFaire.length, aFaire: aFaire.length, totalAFaire: total,
      jusqua: jusqua, depasse: depasse, toutRentre: !depasse, marge: Math.max(0, reste - total)
    };
  }
  // Une phrase pour le haut de la liste, le widget et la notification.
  function phrase(L, e) {
    var soir = L.jour && L.jour.cours ? 'ce soir' : 'aujourd’hui';
    if (!(L.taches || []).length) return e.sansSoiree ? 'Pas de temps de travail prévu aujourd’hui.' : 'Rien d’urgent ' + soir + '.';
    if (!e.aFaire) return 'Tout est fait. Bravo.';
    if (e.sansSoiree) return e.aFaire + ' tâche' + (e.aFaire > 1 ? 's' : '') + ', ' + fmtDur(e.totalAFaire) + '.';
    if (e.fini) return 'Fini pour aujourd’hui.';
    var tete = e.avant ? cap(soir) + ', ' + fmtDur(e.reste) + ' de libre' : 'Il te reste ' + fmtDur(e.reste);
    if (e.toutRentre) return tete + ' : tout rentre' + (e.marge >= 10 ? ', avec ' + fmtDur(e.marge) + ' de marge' : '') + '.';
    if (!e.jusqua) return tete + ' : de quoi avancer le\u00a0n°' + e.depasse + '.';
    return tete + ' : ça rentre jusqu’au\u00a0n°' + e.jusqua + '.';
  }
  // « Ce soir : 4 tâches, 3 h 10 » (notification de fin des cours).
  function resume(L, coches) {
    var a = (L.taches || []).filter(function (x) { return !(coches || {})[x.key]; });
    if (!a.length) return '';
    return (L.jour && L.jour.cours ? 'Ce soir' : 'Aujourd’hui') + ' : ' + a.length + ' tâche' + (a.length > 1 ? 's' : '') + ', ' + fmtDur(a.reduce(function (s, x) { return s + x.minutes; }, 0));
  }

  return {
    VERSION: VERSION, DEFAUTS: DEFAUTS, withDefaults: withDefaults, merge: merge,
    liste: liste, etat: etat, phrase: phrase, resume: resume, programmeDe: programmeDe,
    dayInfo: dayInfo, classesOn: classesOn, plagesDu: plagesDu,
    normalizeEvent: normalizeEvent, isColle: isColle, isSchoolEvent: isSchoolEvent, colleTeacher: colleTeacher, subjectOf: subjectOf,
    addDays: addDays, diffDays: diffDays, weekday: weekday, weekStart: weekStart, fmtDay: fmtDay, fmtDayLong: fmtDayLong, relDay: relDay,
    hm: hm, fmtHM: fmtHM, hText: hText, fmtDur: fmtDur, parisLocal: parisLocal, parisNow: parisNow, publicHoliday: publicHoliday,
    label: label, low: low, withDe: withDe, trunc: trunc, cap: cap
  };
});
