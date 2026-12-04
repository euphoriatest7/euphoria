/* EuphorIA — page d'un agent : étapes animées, journal et bouton « Test » (V3) */
import { exigerCompte, deconnecter, jetonId, APERCU } from './auth.js';
import { AGENTS } from './agents-config.js';

const $ = id => document.getElementById(id);
const wait = ms => new Promise(r => setTimeout(r, ms));
const PAS = 900;          // durée d'affichage de chaque étape (ms)
const DELAI_MAX = 60000;  // abandon si n8n ne répond pas (ms)

const cle = new URLSearchParams(location.search).get('agent');
const agent = AGENTS[cle];
let session = null;
let enCours = false;

/* ---------- Affichage ---------- */
function heure() {
    return new Date().toLocaleTimeString('fr-BE', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}
function log(texte, type) {
    const li = document.createElement('li');
    if (type) li.className = type;
    const t = document.createElement('time');
    t.textContent = heure();
    li.append(t, document.createTextNode(texte));
    $('journal').appendChild(li);
    $('journal').scrollTop = $('journal').scrollHeight;
}
function statut(texte, type) {
    const s = $('agent-status');
    s.textContent = texte;
    s.className = 'agent-status' + (type ? ' ' + type : '');
}
function etape(i, etat) {
    const li = $('pipeline').children[i];
    if (li) li.className = 'step ' + etat;
}
function construire() {
    $('pipeline').innerHTML = '';
    agent.etapes.forEach((e, i) => {
        const li = document.createElement('li');
        li.className = 'step';
        li.innerHTML = '<span class="step-icon" aria-hidden="true"></span><span class="step-num"></span><strong></strong><small></small>';
        li.querySelector('.step-icon').textContent = e.icone;
        li.querySelector('.step-num').textContent = 'Étape ' + (i + 1);
        li.querySelector('strong').textContent = e.titre;
        li.querySelector('small').textContent = e.detail;
        $('pipeline').appendChild(li);
    });
}
function reinitialiser() {
    construire();
    $('journal').innerHTML = '';
    $('resultat').hidden = true;
}

/* ---------- Appel de l'agent n8n ---------- */
async function appelerN8n() {
    const simulation = APERCU || !agent.webhookUrl;
    if (simulation) {
        await wait(PAS * (agent.etapes.length - 1));
        return { ok: true, journal: agent.simulation, resultat: agent.resultatSimulation, simulation: true };
    }
    const ctrl = new AbortController();
    const minuteur = setTimeout(() => ctrl.abort(), DELAI_MAX);
    const debut = performance.now();
    log('Message envoyé à l\'agent n8n…');
    try {
        const r = await fetch(agent.webhookUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                action: 'test',
                agent: cle,
                agence: session.compte.agence || '',
                email: session.user.email,
                idToken: await jetonId(),
                source: 'espace-euphoria',
                date: new Date().toISOString()
            }),
            signal: ctrl.signal
        });
        if (!r.ok) throw new Error('Réponse ' + r.status + ' de n8n');
        const rep = await r.json();
        log('Réponse reçue de n8n en ' + ((performance.now() - debut) / 1000).toFixed(1).replace('.', ',') + ' s.', 'ok');
        return rep;
    } catch (e) {
        throw new Error(e.name === 'AbortError' ? 'n8n n\'a pas répondu à temps' : e.message);
    } finally {
        clearTimeout(minuteur);
    }
}

async function lancerTest() {
    if (enCours) return;
    enCours = true;
    $('btn-test').disabled = true;
    reinitialiser();
    statut('En cours…', 'run');
    const n = agent.etapes.length;
    log('Test lancé par ' + session.user.email + '.');
    etape(0, 'running');
    await wait(PAS * .6);
    etape(0, 'done');

    // Les étapes avancent pendant que n8n travaille, sans dépasser l'avant-dernière.
    let i = 1;
    let fini = false;
    const appel = appelerN8n().finally(() => { fini = true; });
    while (!fini && i < n - 1) {
        etape(i, 'running');
        await wait(PAS);
        if (fini) break;
        etape(i, 'done');
        i++;
    }
    if (!fini) etape(i, 'running');

    try {
        const rep = await appel;
        if (rep.ok === false) throw new Error(rep.message || 'L\'agent a signalé une erreur');
        for (; i < n; i++) {
            etape(i, 'running');
            await wait(PAS * .5);
            etape(i, 'done');
        }
        (rep.etapes || []).forEach(e => {
            const j = agent.etapes.findIndex(x => x.cle === e.cle);
            log((j >= 0 ? agent.etapes[j].titre + ' : ' : '') + e.message);
        });
        (rep.journal || []).forEach(l => log(l));
        if (rep.resultat) {
            $('resultat').textContent = rep.resultat;
            $('resultat').hidden = false;
        }
        log(rep.simulation ? 'Fin du test (simulation : agent n8n non connecté).' : 'Fin du test.', 'ok');
        statut('Terminé', 'ok');
    } catch (e) {
        etape(Math.min(i, n - 1), 'error');
        log('Erreur : ' + e.message + '.', 'err');
        statut('Échec', 'err');
    }
    $('btn-test').disabled = false;
    enCours = false;
}

/* ---------- Démarrage ---------- */
async function init() {
    session = await exigerCompte();
    $('user-email').textContent = session.user.email;
    $('logout').addEventListener('click', deconnecter);
    if (APERCU) $('back').href = 'espace.html' + location.search.replace(/agent=[^&]*&?/, '').replace(/[?&]$/, '');

    if (!agent) {
        $('agent-nom').textContent = 'Agent introuvable';
        $('agent-intro').textContent = 'Cet agent n\'existe pas ou n\'est pas encore disponible.';
        document.querySelector('.agent-actions').hidden = true;
        document.querySelectorAll('.panel').forEach(p => { p.hidden = true; });
        document.body.classList.remove('loading');
        return;
    }
    document.title = agent.nom + ' | EuphorIA';
    $('agent-icon').textContent = agent.icone;
    $('agent-nom').textContent = agent.nom;
    $('agent-intro').textContent = agent.intro;
    if (APERCU || !agent.webhookUrl) {
        $('apercu-note').innerHTML = '<strong>Mode simulation</strong> — cet agent n\'est pas encore relié à n8n : le test affiche un journal fictif.';
        $('apercu-note').hidden = false;
    }
    construire();
    $('btn-test').addEventListener('click', lancerTest);
    $('btn-clear').addEventListener('click', () => { if (!enCours) { reinitialiser(); statut('Prêt'); } });
    document.body.classList.remove('loading');
}
init().catch(e => { if (e.message !== 'redir') { console.error(e); location.replace('connexion.html?erreur=inconnu'); } });
