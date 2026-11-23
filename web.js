/* Vanna partagé, version web (pour l'iPhone de la binôme) : remplace natif.js.
   Les données viennent de Firestore (projet Firebase « Vanna ») par l'API REST, avec le même protocole que
   l'appli Android (SyncMoteur.java) : collection « v », un document par chemin (p, d = JSON, x = supprimé,
   a = appareil, t = heure du serveur). Copie locale dans IndexedDB : la page s'ouvre aussi sans réseau.
   Connexion par adresse e-mail et mot de passe ; seuls les comptes autorisés par les règles lisent quelque chose. */
(function () {
  'use strict';
  var CLE = 'AIzaSyAnGhg_LFpFW9QrXMXqiXtxL8VCjoW1_iw', PROJET = 'vanna-318a6';
  var B = window.VANNA_BASES || { auth: 'https://identitytoolkit.googleapis.com/v1/', jeton: 'https://securetoken.googleapis.com/v1/token', fs: 'https://firestore.googleapis.com/v1/' };
  var DOCS = 'projects/' + PROJET + '/databases/(default)/documents';
  var LOCALES = { veille: 1 };
  window.VANNA_APP = true;
  window.VANNA_WEB = true;
  document.documentElement.classList.add('web');

  var M = new Map(), sales = new Set(), listeners = [], agendaVues = [];
  var C = lireCompte(), jetonVal = null, jetonExp = 0, cycleEnCours = null, envoiPrevu = null;
  var appareil = (function () { var a = ls('vanna.appareil'); if (!a) { a = 'web-' + Math.random().toString(36).slice(2, 12); ls('vanna.appareil', a); } return a; })();

  function ls(k, v) { try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { } return null; }
  function lireCompte() { try { return JSON.parse(ls('vanna.compte') || '{}') || {}; } catch (e) { return {}; } }
  function ecrireCompte() { ls('vanna.compte', JSON.stringify(C)); }
  function clone(x) { return x == null ? x : JSON.parse(JSON.stringify(x)); }
  function partageable(p) { var i = p.indexOf('/'); return i > 0 && !LOCALES[p.slice(0, i)]; }

  // ---------- copie locale (IndexedDB, sinon rien : tout revient du serveur) ----------
  var idb = new Promise(function (res) {
    try {
      var r = indexedDB.open('vanna', 1);
      r.onupgradeneeded = function () { r.result.createObjectStore('docs'); r.result.createObjectStore('meta'); };
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { res(null); };
    } catch (e) { res(null); }
  });
  function tx(store, mode, f) {
    return idb.then(function (db) {
      if (!db) return null;
      return new Promise(function (res) {
        try { var t = db.transaction(store, mode), o = t.objectStore(store), r = f(o); t.oncomplete = function () { res(r && r.result); }; t.onerror = function () { res(null); }; } catch (e) { res(null); }
      });
    });
  }
  function garderDoc(p) { var d = M.get(p); return tx('docs', 'readwrite', function (o) { return d == null ? o.delete(p) : o.put(d, p); }); }
  function garderMeta() { return tx('meta', 'readwrite', function (o) { return o.put({ sales: Array.from(sales), curseurT: C.curseurT || '', curseurNom: C.curseurNom || '' }, 'etat'); }); }
  function chargerLocal() {
    return idb.then(function (db) {
      if (!db) return;
      return new Promise(function (res) {
        try {
          var t = db.transaction(['docs', 'meta']), o = t.objectStore('docs'), c = o.openCursor();
          c.onsuccess = function () { var x = c.result; if (x) { M.set(x.key, x.value); x.continue(); } };
          var m = t.objectStore('meta').get('etat');
          m.onsuccess = function () { var e = m.result; if (e) { (e.sales || []).forEach(function (p) { sales.add(p); }); } };
          t.oncomplete = res; t.onerror = res;
        } catch (e) { res(); }
      });
    });
  }
  function toutEffacer() { return tx('docs', 'readwrite', function (o) { return o.clear(); }).then(function () { return tx('meta', 'readwrite', function (o) { return o.clear(); }); }); }

  // ---------- réseau ----------
  function erreur(j, http) {
    var e = j && (Array.isArray(j) ? (j[0] || {}).error : j.error), m = (e && e.message) || '', code;
    code = /^[A-Z_]+( : .*)?$/.test(m) ? m.split(' ')[0] : (e && e.status) || ('http_' + http);
    var x = new Error(code); x.code = code; x.http = http; return x;
  }
  function poster(url, corps, type, jeton) {
    var h = { 'Content-Type': type || 'application/json' };
    if (jeton) h.Authorization = 'Bearer ' + jeton;
    return fetch(url, { method: 'POST', headers: h, body: typeof corps === 'string' ? corps : JSON.stringify(corps) }).then(function (r) {
      return r.text().then(function (t) {
        var j = null; try { j = t ? JSON.parse(t) : {}; } catch (e) { j = null; }
        if (!r.ok) throw erreur(j, r.status);
        return j;
      });
    }, function () { var x = new Error('reseau'); x.code = 'reseau'; throw x; });
  }
  function charge(jwt) { try { var p = jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'); return JSON.parse(decodeURIComponent(escape(atob(p + '==='.slice((p.length + 3) % 4))))); } catch (e) { return null; } }
  function retenir(id, sec) {
    jetonVal = id; jetonExp = Date.now() + (+sec || 3600) * 1000;
    var p = charge(id) || {};
    C.verifie = !!p.email_verified; if (p.email) C.email = p.email; ecrireCompte();
  }
  function jeton(forcer) {
    if (!forcer && jetonVal && Date.now() < jetonExp - 60000) return Promise.resolve(jetonVal);
    if (!C.refresh) { var x = new Error('non_connecte'); x.code = 'non_connecte'; return Promise.reject(x); }
    return poster(B.jeton + '?key=' + CLE, 'grant_type=refresh_token&refresh_token=' + encodeURIComponent(C.refresh), 'application/x-www-form-urlencoded').then(function (r) {
      if (r.refresh_token) C.refresh = r.refresh_token;
      retenir(r.id_token, r.expires_in); return jetonVal;
    });
  }

  // ---------- synchronisation (même protocole que SyncMoteur.java) ----------
  function v(f, k) { var x = f[k]; return !x ? '' : x.stringValue != null ? x.stringValue : x.timestampValue != null ? x.timestampValue : ''; }
  function relever(enLigne) {
    var change = false, agenda = false;
    function page() {
      var q = { from: [{ collectionId: 'v' }], orderBy: [{ field: { fieldPath: 't' }, direction: 'ASCENDING' }, { field: { fieldPath: '__name__' }, direction: 'ASCENDING' }], limit: 300 };
      if (C.curseurT && C.curseurNom) q.startAt = { before: false, values: [{ timestampValue: C.curseurT }, { referenceValue: C.curseurNom }] };
      return jeton().then(function (t) { return poster(B.fs + DOCS + ':runQuery', { structuredQuery: q }, null, t); }).then(function (rep) {
        var vus = 0;
        (rep || []).forEach(function (r) {
          var doc = r && r.document; if (!doc) return; vus++;
          var f = doc.fields || {}, p = v(f, 'p');
          C.curseurT = v(f, 't'); C.curseurNom = doc.name;
          if (!p || !partageable(p)) return;
          enLigne.add(p);
          if (v(f, 'a') === appareil || sales.has(p)) return;
          var suppr = f.x && f.x.booleanValue;
          if (suppr) { if (M.has(p)) { M.delete(p); garderDoc(p); change = true; } return; }
          var d; try { d = JSON.parse(v(f, 'd')); } catch (e) { return; }
          if (JSON.stringify(M.get(p)) === JSON.stringify(d)) return;
          M.set(p, d); garderDoc(p); change = true; if (p.indexOf('agenda/') === 0) agenda = true;
        });
        ecrireCompte(); garderMeta();
        if (vus >= 300) return page();
      });
    }
    return page().then(function () {
      if (change) prevenir(null);
      if (agenda) agendaVues.forEach(function (f) { try { f(); } catch (e) { } });
      return change;
    });
  }
  function envoyer() {
    if (!sales.size) return Promise.resolve(0);
    var lot = Array.from(sales).slice(0, 200);
    var writes = lot.map(function (p) {
      var d = M.get(p), f = { p: { stringValue: p }, a: { stringValue: appareil }, x: { booleanValue: d == null } };
      f.d = d == null ? { nullValue: null } : { stringValue: JSON.stringify(d) };
      return { update: { name: DOCS + '/v/' + p.replace('/', '~'), fields: f }, updateTransforms: [{ fieldPath: 't', setToServerValue: 'REQUEST_TIME' }] };
    });
    return jeton().then(function (t) { return poster(B.fs + DOCS + ':commit', { writes: writes }, null, t); }).then(function () {
      lot.forEach(function (p) { sales.delete(p); }); garderMeta();
      return sales.size ? envoyer().then(function (n) { return n + lot.length; }) : lot.length;
    });
  }
  function cycle() {
    if (cycleEnCours) return cycleEnCours;
    var premier = !C.curseurT, enLigne = new Set();
    cycleEnCours = jeton().then(function () {
      if (!C.verifie) { var x = new Error('adresse_non_verifiee'); x.code = x.message; throw x; }
      return relever(enLigne);
    }).then(function () {
      if (premier) M.forEach(function (d, p) { if (partageable(p) && !enLigne.has(p)) sales.add(p); });
      return envoyer();
    }).then(function () { C.derniere = Date.now(); C.erreur = ''; ecrireCompte(); }, function (e) {
      C.erreur = (e && e.code) || 'erreur'; ecrireCompte(); throw e;
    }).finally(function () { cycleEnCours = null; });
    return cycleEnCours;
  }
  function planifierEnvoi() {
    clearTimeout(envoiPrevu);
    envoiPrevu = setTimeout(function () { if (C.refresh && C.verifie) envoyer().catch(function () { }); }, 800);
  }

  // ---------- base pour la page (même interface que natif.js) ----------
  function snapDoc(path) {
    var d = M.get(path);
    return { id: path.split('/').pop(), exists: d != null, data: function () { return d != null ? clone(d) : undefined; }, metadata: { fromCache: false, hasPendingWrites: false } };
  }
  function colDocs(path, q) {
    var docs = [];
    M.forEach(function (d, p) { if (p.indexOf(path + '/') === 0 && p.indexOf('/', path.length + 1) < 0) docs.push({ id: p.slice(path.length + 1), d: d }); });
    docs.sort(function (a, b) { return a.id < b.id ? -1 : a.id > b.id ? 1 : 0; });
    docs = docs.map(function (x) { return { id: x.id, exists: true, data: function () { return clone(x.d); }, metadata: { fromCache: false } }; });
    (q.where || []).forEach(function (w) {
      docs = docs.filter(function (d) { var x = d.data()[w[0]], val = w[2]; return w[1] === '==' ? x === val : w[1] === '!=' ? x !== val : w[1] === '<=' ? x <= val : w[1] === '>=' ? x >= val : w[1] === '<' ? x < val : w[1] === '>' ? x > val : true; });
    });
    if (q.order) docs.sort(function (a, b) { var x = a.data()[q.order[0]], y = b.data()[q.order[0]]; return (x < y ? -1 : x > y ? 1 : 0) * (q.order[1] === 'desc' ? -1 : 1); });
    if (q.lim) docs = docs.slice(0, q.lim);
    return { docs: docs, size: docs.length, empty: !docs.length, docChanges: function () { return []; }, metadata: { fromCache: false, hasPendingWrites: false } };
  }
  function prevenir(path) {
    listeners.slice().forEach(function (l) {
      var touche = !path || (l.kind === 'doc' ? l.path === path : path.indexOf(l.path + '/') === 0);
      if (touche) setTimeout(function () { l.cb(l.kind === 'doc' ? snapDoc(l.path) : colDocs(l.path, l.q)); }, 0);
    });
  }
  window.__vannaChange = function () { prevenir(null); };
  function ecrire(path, op, data) {
    if (!/^[a-z]+\/[A-Za-z0-9_.\-]{1,80}$/.test(path)) { var e0 = new Error('chemin_invalide'); e0.code = e0.message; throw e0; }
    if (op === 'delete') M.delete(path);
    else if (op === 'update') {
      var d = M.get(path); if (d == null) { var e = new Error('not_found'); e.code = 'not_found'; throw e; }
      M.set(path, Object.assign(clone(d), clone(data)));
    } else M.set(path, clone(data));
    garderDoc(path);
    if (partageable(path)) { sales.add(path); garderMeta(); planifierEnvoi(); }
    prevenir(path);
  }
  function docRef(path) {
    return {
      id: path.split('/').pop(), path: path,
      get: function () { return Promise.resolve(snapDoc(path)); },
      set: function (d) { return Promise.resolve().then(function () { ecrire(path, 'set', d); }); },
      update: function (d) { return Promise.resolve().then(function () { ecrire(path, 'update', d); }); },
      delete: function () { return Promise.resolve().then(function () { ecrire(path, 'delete', null); }); },
      onSnapshot: function (cb) { var l = { kind: 'doc', path: path, cb: cb }; listeners.push(l); setTimeout(function () { cb(snapDoc(path)); }, 0); return function () { var i = listeners.indexOf(l); if (i >= 0) listeners.splice(i, 1); }; },
      collection: function (p) { return colRef(path + '/' + p); }
    };
  }
  function colRef(path, q) {
    q = q || {};
    return {
      path: path,
      where: function (f, op, val) { return colRef(path, Object.assign({}, q, { where: (q.where || []).concat([[f, op, val]]) })); },
      orderBy: function (f, d) { return colRef(path, Object.assign({}, q, { order: [f, d || 'asc'] })); },
      limit: function (n) { return colRef(path, Object.assign({}, q, { lim: n })); },
      get: function () { return Promise.resolve(colDocs(path, q)); },
      onSnapshot: function (cb) { var l = { kind: 'col', path: path, q: q, cb: cb }; listeners.push(l); setTimeout(function () { cb(colDocs(path, q)); }, 0); return function () { var i = listeners.indexOf(l); if (i >= 0) listeners.splice(i, 1); }; },
      doc: function (id) { return docRef(path + '/' + (id || Math.random().toString(36).slice(2))); }
    };
  }
  var db = { doc: docRef, collection: function (p) { return colRef(p); } };

  // L'agenda : les colles publiées par le téléphone de Vassil (agenda/evenements), en lecture seule.
  function evenements(input) {
    var d = M.get('agenda/evenements'), l = (d && d.events) || [], de = (input && input.startTime) || '', a = (input && input.endTime) || '9999';
    return l.filter(function (e) { var s = (e.start && (e.start.dateTime || e.start.date)) || ''; return s >= de.slice(0, s.length) && s < a.slice(0, s.length); });
  }
  var mcp = {
    callTool: function (server, tool, input) { return Promise.resolve({ payload: tool === 'list_events' ? { events: evenements(input) } : {} }); },
    watchTool: function (server, tool, input, h) {
      var f = function () { h({ type: 'data', result: { payload: { events: evenements(input) } } }); };
      setTimeout(f, 0); agendaVues.push(f);
      return function () { var i = agendaVues.indexOf(f); if (i >= 0) agendaVues.splice(i, 1); };
    }
  };

  // Ce que la page attend du téléphone, sans le téléphone.
  window.VannaNatif = {
    prefs: function () { return '{}'; }, diagnostic: function () { return '{}'; },
    partage: function () { return ''; }, partagePdf: function () { return 'null'; },
    ouvrirLien: function (u) { var a = document.createElement('a'); a.href = u; a.target = '_blank'; a.rel = 'noopener'; document.body.appendChild(a); a.click(); a.remove(); },
    ouvrirPdf: function () { }, demanderAgenda: function () { }, connecte: function () { return false; }, connexion: function () { }
  };

  function etat() { return JSON.stringify({ connecte: !!C.refresh, email: C.email || '', verifie: !!C.verifie, derniere: C.derniere ? String(C.derniere) : '', erreur: C.erreur || '', enAttente: sales.size }); }
  function repondre(message) { if (window.__vannaSync) window.__vannaSync(Object.assign(JSON.parse(etat()), message ? { message: message } : {})); }
  window.VannaWeb = {
    etat: etat,
    maintenant: function () { cycle().then(function () { repondre('Synchronisé.'); }, function (e) { repondre(texte(e.code)); }); },
    deconnexion: function () { C = {}; ecrireCompte(); sales.clear(); M.clear(); toutEffacer().then(function () { location.reload(); }); }
  };

  // ---------- écran de connexion ----------
  function texte(code) {
    return ({
      EMAIL_EXISTS: 'Ce compte existe déjà : touche « Se connecter ».', EMAIL_NOT_FOUND: 'Adresse ou mot de passe incorrect.', INVALID_PASSWORD: 'Adresse ou mot de passe incorrect.',
      INVALID_LOGIN_CREDENTIALS: 'Adresse ou mot de passe incorrect.', WEAK_PASSWORD: 'Mot de passe trop court : 6 caractères au moins.', INVALID_EMAIL: 'Adresse e-mail invalide.',
      TOO_MANY_ATTEMPTS_TRY_LATER: 'Trop d’essais : réessaie dans quelques minutes.', PERMISSION_DENIED: 'Ce compte n’a pas accès à ce Vanna. Demande à Vassil d’ajouter ton adresse.',
      adresse_non_verifiee: 'Adresse pas encore vérifiée : touche le lien de l’e-mail, puis « J’ai vérifié ».', reseau: 'Pas de réseau : réessaie dans un instant.'
    })[code] || ('Erreur (' + code + ').');
  }
  var ecran = null, pret = null, siPret;
  pret = new Promise(function (res) { siPret = res; });
  function afficher(mode, message) {
    if (!ecran) {
      ecran = document.createElement('div');
      ecran.id = 'vw';
      ecran.setAttribute('role', 'dialog'); ecran.setAttribute('aria-modal', 'true'); ecran.setAttribute('aria-label', 'Connexion à Vanna');
      ecran.style.cssText = 'position:fixed;inset:0;z-index:60;background:var(--bg,#151214);color:var(--ink,#f6ece9);display:flex;align-items:center;justify-content:center;padding:24px;overflow:auto';
      document.body.appendChild(ecran);
      ecran.addEventListener('click', clic);
      ecran.addEventListener('submit', function (e) { e.preventDefault(); action('co'); });
    }
    var tete = '<div style="display:flex;align-items:center;gap:10px;margin-bottom:6px"><img src="logo.svg" width="46" height="34" alt=""><span style="font-family:Pacifico,cursive;font-size:30px;line-height:1">Vanna</span></div>';
    var msg = message ? '<p role="status" style="margin:0;color:var(--doux,#ffd9d4)">' + message + '</p>' : '';
    var h;
    if (mode === 'connexion') h = tete + '<p class="fine" style="margin:0">Vanna partagé : connecte-toi avec ton adresse e-mail.</p>' + msg +
      '<label class="field" style="margin:0"><span>Adresse e-mail</span><input type="email" id="vwMail" autocomplete="username" autocapitalize="none" value="' + (C.email || '').replace(/"/g, '&quot;') + '"></label>' +
      '<label class="field" style="margin:0"><span>Mot de passe (6 caractères au moins)</span><input type="password" id="vwMdp" autocomplete="current-password"></label>' +
      '<button class="btn primary" type="submit">Se connecter</button><button class="btn" type="button" data-vw="cree">Créer mon compte</button><button class="btn ghost" type="button" data-vw="oubli">Mot de passe oublié ?</button>';
    else if (mode === 'verif') h = tete + '<p style="margin:0">Un e-mail de vérification est parti à <b>' + (C.email || '') + '</b>. Touche le lien qu’il contient, puis reviens ici.</p>' + msg +
      '<button class="btn primary" type="button" data-vw="verif">J’ai vérifié</button><button class="btn" type="button" data-vw="renvoi">Renvoyer l’e-mail</button><button class="btn ghost" type="button" data-vw="autre">Changer de compte</button>';
    else if (mode === 'refus') h = tete + '<p style="margin:0">' + texte('PERMISSION_DENIED') + '</p><p class="fine" style="margin:0">Compte : ' + (C.email || '') + '</p>' +
      '<button class="btn primary" type="button" data-vw="reessai">Réessayer</button><button class="btn ghost" type="button" data-vw="autre">Changer de compte</button>';
    else h = tete + '<p class="fine" style="margin:0">Chargement de Vanna…</p>' + msg + (message ? '<button class="btn" type="button" data-vw="reessai">Réessayer</button>' : '');
    ecran.innerHTML = '<form style="width:100%;max-width:380px;display:grid;gap:12px">' + h + '</form>';
    ecran.hidden = false;
  }
  function clic(e) { var b = e.target.closest('[data-vw]'); if (b) action(b.dataset.vw); }
  function occupe(on) { if (ecran) ecran.querySelectorAll('button').forEach(function (b) { b.disabled = on; }); }
  function action(a) {
    var mail = ((document.getElementById('vwMail') || {}).value || '').trim(), mdp = (document.getElementById('vwMdp') || {}).value || '';
    if ((a === 'co' || a === 'cree') && (!mail || mdp.length < 6)) return afficher('connexion', 'Adresse et mot de passe (6 caractères au moins).');
    if (a === 'oubli' && !mail) return afficher('connexion', 'Écris ton adresse e-mail d’abord.');
    if (a === 'autre') { C = {}; ecrireCompte(); M.clear(); sales.clear(); toutEffacer(); return afficher('connexion'); }
    occupe(true);
    var p;
    if (a === 'co' || a === 'cree') {
      p = poster(B.auth + (a === 'cree' ? 'accounts:signUp' : 'accounts:signInWithPassword') + '?key=' + CLE, { email: mail, password: mdp, returnSecureToken: true }).then(function (r) {
        if (C.uid && C.uid !== r.localId) { M.clear(); sales.clear(); toutEffacer(); C = {}; }
        C.refresh = r.refreshToken; C.uid = r.localId; C.email = r.email || mail; retenir(r.idToken, r.expiresIn);
        if (a === 'cree') return poster(B.auth + 'accounts:sendOobCode?key=' + CLE, { requestType: 'VERIFY_EMAIL', idToken: jetonVal });
      }).then(demarrer);
    } else if (a === 'oubli') {
      p = poster(B.auth + 'accounts:sendOobCode?key=' + CLE, { requestType: 'PASSWORD_RESET', email: mail }).then(function () { afficher('connexion', 'E-mail envoyé : choisis un nouveau mot de passe, puis reconnecte-toi ici.'); });
    } else if (a === 'renvoi') {
      p = jeton().then(function (t) { return poster(B.auth + 'accounts:sendOobCode?key=' + CLE, { requestType: 'VERIFY_EMAIL', idToken: t }); }).then(function () { afficher('verif', 'E-mail renvoyé.'); });
    } else if (a === 'verif') {
      p = jeton(true).then(function () { if (!C.verifie) return afficher('verif', texte('adresse_non_verifiee')); return demarrer(); });
    } else p = demarrer();
    p.catch(function (e) { afficher(a === 'co' || a === 'cree' || a === 'oubli' ? 'connexion' : 'chargement', texte((e && e.code) || 'erreur')); });
  }
  function demarrer() {
    if (!C.refresh) return Promise.resolve(afficher('connexion'));
    return jeton().then(function () {
      if (!C.verifie) return afficher('verif');
      var aDesDonnees = M.size > 0;
      if (aDesDonnees) lancer();   // copie locale tout de suite, mise à jour derrière
      else afficher('chargement');
      return cycle().then(function () { lancer(); }, function (e) {
        if (e && e.code === 'PERMISSION_DENIED') return afficher('refus');
        if (aDesDonnees) return lancer();   // hors ligne : on travaille sur la copie locale
        throw e;
      });
    }, function (e) {
      if (e && e.code === 'reseau' && M.size) { lancer(); return; }
      throw e;
    });
  }
  var lance = false;
  function lancer() {
    if (ecran) ecran.hidden = true;
    if (lance) return; lance = true;
    siPret(db);
    setInterval(function () { if (!document.hidden && C.refresh) cycle().catch(function () { }); }, 15000);
    document.addEventListener('visibilitychange', function () { if (!document.hidden && C.refresh) cycle().catch(function () { }); });
    window.addEventListener('online', function () { cycle().catch(function () { }); });
  }

  window.claude = {
    use: function (name) {
      if (name === 'db') return pret;
      if (name === 'mcp') return Promise.resolve(mcp);
      return Promise.resolve(null);
    }
  };

  chargerLocal().then(function () {
    var go = function () { demarrer().catch(function (e) { afficher(C.refresh ? 'chargement' : 'connexion', texte((e && e.code) || 'erreur')); }); };
    if (document.body) go(); else document.addEventListener('DOMContentLoaded', go);
  });
})();
