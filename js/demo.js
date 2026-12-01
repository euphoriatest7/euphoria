/* EuphorIA — logique de la page démo (demo.html) */
/* ============================================================
   CONFIGURATION
   webhookUrl : URL de production du nœud « Webhook » n8n.
   Laissez vide pour le mode démo (animation simulée, aucun e-mail).
   Le mode démo peut aussi être forcé avec ?demo à la fin de l'adresse.
   ============================================================ */
var CONFIG = {
    webhookUrl: '',
    stepDelay: 1100,      // durée d'une étape (ms)
    timeout: 45000        // délai max d'attente de n8n (ms)
};
var DEMO = !CONFIG.webhookUrl || new URLSearchParams(location.search).has('demo');

var $ = function (id) { return document.getElementById(id); };
var wait = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
var NODES = ['n-form', 'n-prep', 'n-check', 'n-analyse', 'n-if', 'n-event', 'n-confirm', 'n-alt'];
var EDGES = ['e-form-prep', 'e-prep-check', 'e-check-analyse', 'e-analyse-if', 'e-if-event', 'e-event-confirm', 'e-if-alt'];
var running = false;

if (DEMO) $('demo-toggle').classList.add('visible');

/* ---------- Formulaire ---------- */
(function initForm() {
    var heure = $('f-heure');
    for (var h = 9; h <= 18; h++) {
        ['00', '30'].forEach(function (m) {
            if (h === 18 && m === '30') return;
            var v = (h < 10 ? '0' + h : h) + ':' + m;
            var o = document.createElement('option');
            o.value = o.textContent = v;
            if (v === '10:00') o.selected = true;
            heure.appendChild(o);
        });
    }
    var d = new Date();
    d.setDate(d.getDate() + 1);
    var iso = function (x) { return x.toISOString().slice(0, 10); };
    $('f-date').min = iso(new Date());
    $('f-date').value = iso(d);
})();

function openForm() {
    if (running) return;
    $('overlay').classList.add('open');
    $('overlay').setAttribute('aria-hidden', 'false');
    setTimeout(function () { $('f-nom').focus(); }, 50);
}
function closeForm() {
    $('overlay').classList.remove('open');
    $('overlay').setAttribute('aria-hidden', 'true');
}
$('open-form').addEventListener('click', openForm);
$('close-form').addEventListener('click', closeForm);
$('overlay').addEventListener('click', function (e) { if (e.target === this) closeForm(); });
document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeForm(); });

$('rdv-demo-form').addEventListener('submit', function (e) {
    e.preventDefault();
    if (!this.reportValidity()) return;
    if ($('f-site').value) { closeForm(); return; } // anti-robot
    var data = {
        nom: $('f-nom').value.trim(),
        email: $('f-email').value.trim(),
        type: $('f-type').value,
        date: $('f-date').value,
        heure: $('f-heure').value,
        source: 'demo-euphoria'
    };
    closeForm();
    run(data);
});

/* ---------- Affichage ---------- */
function setNode(id, state) {
    var el = $(id);
    el.classList.remove('running', 'done', 'skipped', 'error', 'lit');
    if (state) el.classList.add(state);
    if (state === 'running' || state === 'done') el.classList.add('lit');
}
function setEdge(id, state) {
    var el = $(id);
    el.classList.remove('active', 'done', 'skipped');
    if (state) el.classList.add(state);
}
function travel(id, ms) {
    var path = $(id), len = path.getTotalLength();
    var dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    dot.setAttribute('r', 5); dot.setAttribute('class', 'packet');
    path.parentNode.appendChild(dot);
    setEdge(id, 'active');
    return new Promise(function (resolve) {
        var start = performance.now();
        (function frame(now) {
            var t = Math.min((now - start) / ms, 1);
            var p = path.getPointAtLength(len * (1 - Math.pow(1 - t, 2)));
            dot.setAttribute('cx', p.x); dot.setAttribute('cy', p.y);
            if (t < 1) requestAnimationFrame(frame);
            else { dot.remove(); setEdge(id, 'done'); resolve(); }
        })(start);
    });
}
function log(text, kind) {
    var list = $('log');
    var empty = list.querySelector('.empty');
    if (empty) empty.remove();
    var li = document.createElement('li');
    var t = document.createElement('time');
    t.textContent = new Date().toLocaleTimeString('fr-BE');
    var s = document.createElement('span');
    s.textContent = text;
    if (kind) s.className = kind;
    li.appendChild(t); li.appendChild(s);
    list.appendChild(li);
    list.scrollTop = list.scrollHeight;
}
function result(kind, icon, title, text, note) {
    $('result').className = 'card panel result ' + (kind || '');
    $('result-icon').textContent = icon;
    $('result-title').textContent = title;
    $('result-text').textContent = text;
    $('result-note').hidden = !note;
    $('result-note').textContent = note || '';
}
function reset() {
    NODES.forEach(function (n) { setNode(n, null); });
    EDGES.forEach(function (e) { setEdge(e, null); });
    ['l-true', 'l-false'].forEach(function (l) { $(l).setAttribute('class', 'edge-label'); });
    $('log').innerHTML = '';
}
function fmt(date, heure) {
    var d = new Date(date + 'T' + heure);
    return d.toLocaleDateString('fr-BE', { weekday: 'long', day: 'numeric', month: 'long' }) + ' à ' + heure.replace(':', 'h');
}
function alternatives(date, heure) {
    var base = new Date(date + 'T' + heure), out = [];
    [[0, 2], [1, 0], [2, -1]].forEach(function (a) {
        var d = new Date(base);
        d.setDate(d.getDate() + a[0]);
        d.setHours(Math.min(17, Math.max(9, d.getHours() + a[1])));
        var h = (d.getHours() < 10 ? '0' : '') + d.getHours() + ':' + (d.getMinutes() < 10 ? '0' : '') + d.getMinutes();
        var ds = d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
        out.push(fmt(ds, h));
    });
    return out;
}

/* ---------- Appel à n8n (ou simulation) ---------- */
function callAgent(data) {
    if (DEMO) {
        return wait(1500).then(function () {
            var ok = $('sim-available').checked;
            return { disponible: ok, alternatives: ok ? [] : alternatives(data.date, data.heure) };
        });
    }
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, CONFIG.timeout);
    return fetch(CONFIG.webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
        signal: ctrl.signal
    }).then(function (r) {
        clearTimeout(timer);
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json().catch(function () { return {}; });
    }).then(function (json) {
        return {
            disponible: json.disponible !== false,
            alternatives: Array.isArray(json.alternatives) ? json.alternatives : []
        };
    });
}

/* ---------- Déroulé ---------- */
async function run(data) {
    running = true;
    $('open-form').disabled = true;
    $('live-dot').classList.add('on');
    reset();
    result('', '⏳', 'L\'agent travaille…', 'Suivez chaque étape sur le schéma.');
    var quand = fmt(data.date, data.heure);
    var D = CONFIG.stepDelay;
    var request = callAgent(data); // lancé tout de suite, en parallèle de l'animation

    // 1. Formulaire
    setNode('n-form', 'running');
    log('Nouvelle demande reçue de ' + data.nom + '.');
    await wait(D * .8);
    setNode('n-form', 'done');
    await travel('e-form-prep', D * .6);

    // 2. Préparer les données
    setNode('n-prep', 'running');
    log('Demande comprise : « ' + data.type + ' » le ' + quand + '.');
    await wait(D);
    setNode('n-prep', 'done');
    await travel('e-prep-check', D * .8);

    // 3. Vérifier disponibilité (attend la vraie réponse de n8n)
    setNode('n-check', 'running');
    log('Consultation de l\'agenda de l\'agence…');
    var res;
    try {
        res = (await Promise.all([request, wait(D)]))[0];
    } catch (err) {
        setNode('n-check', 'error');
        log('Impossible de joindre l\'agent. Réessayez dans un instant.', 'ko');
        result('fail', '⚠️', 'Le test n\'a pas abouti', 'Le service de démonstration ne répond pas pour le moment. Réessayez ou contactez-nous.');
        return finish();
    }
    setNode('n-check', 'done');
    await travel('e-check-analyse', D * .6);

    // 4. Analyser
    setNode('n-analyse', 'running');
    log(res.disponible ? 'Le créneau du ' + quand + ' est libre.' : 'Le créneau du ' + quand + ' est déjà occupé.', res.disponible ? 'ok' : 'ko');
    await wait(D);
    setNode('n-analyse', 'done');
    await travel('e-analyse-if', D * .6);

    // 5. Décision
    setNode('n-if', 'running');
    await wait(D * .7);
    setNode('n-if', 'done');

    if (res.disponible) {
        $('l-true').setAttribute('class', 'edge-label on');
        $('l-false').setAttribute('class', 'edge-label skipped');
        setEdge('e-if-alt', 'skipped');
        setNode('n-alt', 'skipped');
        await travel('e-if-event', D * .8);

        setNode('n-event', 'running');
        log('Rendez-vous ajouté à l\'agenda : ' + data.type + ' — ' + data.nom + '.', 'ok');
        await wait(D);
        setNode('n-event', 'done');
        await travel('e-event-confirm', D * .6);

        setNode('n-confirm', 'running');
        log('E-mail de confirmation envoyé à ' + data.email + '.', 'ok');
        await wait(D * .8);
        setNode('n-confirm', 'done');
        result('success', '✅', 'Rendez-vous confirmé', 'Un e-mail de confirmation pour le ' + quand + ' a été envoyé à ' + data.email + '.',
            DEMO ? 'Mode démo : aucun e-mail n\'a réellement été envoyé.' : 'Pensez à vérifier vos courriers indésirables.');
    } else {
        $('l-false').setAttribute('class', 'edge-label on');
        $('l-true').setAttribute('class', 'edge-label skipped');
        ['e-if-event', 'e-event-confirm'].forEach(function (e) { setEdge(e, 'skipped'); });
        ['n-event', 'n-confirm'].forEach(function (n) { setNode(n, 'skipped'); });
        await travel('e-if-alt', D * .9);

        setNode('n-alt', 'running');
        if (res.alternatives.length) log('Créneaux proposés : ' + res.alternatives.join(' · ') + '.');
        log('E-mail avec des créneaux alternatifs envoyé à ' + data.email + '.', 'ok');
        await wait(D * .8);
        setNode('n-alt', 'done');
        result('alt', '📆', 'Créneaux alternatifs proposés', 'Ce créneau était pris : l\'agent a proposé d\'autres horaires par e-mail à ' + data.email + '.',
            DEMO ? 'Mode démo : aucun e-mail n\'a réellement été envoyé.' : 'Pensez à vérifier vos courriers indésirables.');
    }
    log('Traitement terminé.', 'ok');
    finish();
}
function finish() {
    running = false;
    $('live-dot').classList.remove('on');
    $('open-form').disabled = false;
    $('open-form').textContent = '🔁 Refaire un test';
}
