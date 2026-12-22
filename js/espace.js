/* EuphorIA — espace client (V3) */
import { exigerCompte, deconnecter, accesAgent, dateFr, APERCU, bandeauVue } from './auth.js';
import { CATALOGUE } from './agents-config.js';
import { CONTACT_EMAIL } from './firebase-config.js';
import { mesDemandes, lireCoordonnees, journaliser } from './services.js';
import { initTraces, tracer } from './traces.js';
import { installerCloche } from './cloche.js';

const $ = id => document.getElementById(id);

function toast(texte, duree = 2600) {
    const t = $('toast');
    t.textContent = texte;
    t.classList.add('show');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => t.classList.remove('show'), duree);
}

/** Tuiles d'agents : verrouillées si l'agent n'est pas dans le contrat (ou si le contrat est expiré). */
function appliquerContrat(compte) {
    document.querySelectorAll('[data-cle]').forEach(tile => {
        const cle = tile.dataset.cle;
        const nom = (CATALOGUE.find(a => a.cle === cle) || {}).nom || tile.querySelector('h3').textContent;
        const acc = accesAgent(compte, cle);
        let badge = tile.querySelector('.badge');
        if (acc.ok) {
            // Contrat qui se termine bientôt : on le signale (sauf si l'agent est encore « Bientôt »).
            if (acc.joursRestants !== undefined && acc.joursRestants <= 30 && !tile.hasAttribute('data-bientot')) {
                if (!badge) { badge = document.createElement('span'); tile.appendChild(badge); }
                badge.className = 'badge badge-fin';
                badge.textContent = 'Jusqu\'au ' + dateFr(acc.fin);
            }
            return;
        }
        tile.classList.add('tile-verrou');
        tile.removeAttribute('data-bientot');
        tile.removeAttribute('data-agent');
        if (!badge) { badge = document.createElement('span'); tile.appendChild(badge); }
        badge.className = 'badge badge-verrou';
        badge.textContent = acc.raison === 'expire' ? '🔒 Expiré' : '🔒 Non inclus';
        tile.querySelector('p').textContent = acc.raison === 'expire'
            ? 'Votre accès a pris fin le ' + dateFr(acc.fin) + '. Cliquez pour demander le renouvellement.'
            : 'Non inclus dans votre contrat. Cliquez pour demander son activation.';
        const lien = lienDemande(acc.raison === 'expire'
            ? { sujet: 'Renouvellement : ' + nom, message: 'Bonjour,\n\nNotre accès à l\'' + nom + ' a pris fin le ' + dateFr(acc.fin) + '. Nous souhaiterions le renouveler : pourrions-nous en discuter ?\n\nMerci' }
            : { sujet: 'Accès : ' + nom, message: 'Bonjour,\n\nJe voudrais avoir accès à l\'' + nom + ' : pourrions-nous en discuter ?\n\nMerci' });
        if (tile.tagName === 'A') tile.href = lien;
        else tile.addEventListener('click', () => { location.href = lien; });
        tile.setAttribute('aria-label', nom + ' — ' + badge.textContent.replace('🔒 ', '') + ', demander l\'accès');
    });
    // Retour depuis une page d'agent refusée
    const refus = new URLSearchParams(location.search).get('refus');
    if (refus) {
        const nom = (CATALOGUE.find(a => a.cle === refus) || {}).nom || 'Cet agent';
        toast('« ' + nom + ' » n\'est pas accessible avec votre contrat actuel.', 4500);
    }
}

/** « Contacter EuphorIA » pré-rempli (question), en gardant ?apercu / ?vue. */
function lienDemande({ sujet, message }) {
    const p = new URLSearchParams({ type: 'contact', sujet, message });
    const ici = new URLSearchParams(location.search);
    ['apercu', 'vue'].forEach(k => { if (ici.has(k)) p.set(k, ici.get(k)); });
    return 'demandes.html?' + p.toString();
}

function mailto(sujet, compte) {
    const corps = 'Agence : ' + (compte.agence || '') + '\nAdresse du compte : ' + compte.email + '\n\n';
    return 'mailto:' + CONTACT_EMAIL + '?subject=' + encodeURIComponent(sujet) + '&body=' + encodeURIComponent(corps);
}

async function init() {
    const { user, compte, vue } = await exigerCompte();
    if (!vue) { initTraces(user.email); tracer('Ouvre son espace client'); }
    if (compte.role === 'admin' && !vue) installerCloche();
    if (vue) {
        bandeauVue(compte, vue);
        // Admin qui regarde l'espace d'une agence : le retour mène à l'admin, pas au site
        const retour = document.querySelector('main > .back');
        if (retour) { retour.textContent = '← Retour à l\'admin'; retour.href = 'admin.html' + (APERCU ? '?apercu=admin' : ''); }
        // Journal admin : consultation de l'espace d'une agence (une fois par onglet et par agence)
        try { if (!sessionStorage.getItem('euphoria-vue-' + compte.email)) { sessionStorage.setItem('euphoria-vue-' + compte.email, '1'); journaliser('vue_espace', compte.email, compte.agence || ''); } } catch { /* rien */ }
    }
    const prenom = (user.displayName || '').split(' ')[0];
    $('hello').textContent = 'Bonjour' + (prenom ? ' ' + prenom : '') + ' 👋';
    $('agence').textContent = compte.agence || 'Votre agence';
    $('user-email').textContent = user.email;
    if (APERCU) $('apercu-note').hidden = false;

    document.querySelectorAll('[data-mail]').forEach(a => { a.href = mailto(a.dataset.mail, compte); });
    appliquerContrat(compte);
    document.querySelectorAll('[data-bientot]').forEach(b => b.addEventListener('click', () => {
        toast('« ' + b.querySelector('h3').textContent + ' » arrive bientôt dans votre espace.');
    }));
    // En mode aperçu, on garde le paramètre ?apercu sur les liens vers les agents.
    if (APERCU) document.querySelectorAll('[data-agent]').forEach(a => {
        a.href += '&' + location.search.slice(1).replace(/(^|&)refus=[^&]*/, '');
    });
    // Vue admin : on garde ?vue= sur les liens vers les agents
    if (vue) document.querySelectorAll('[data-agent]').forEach(a => { if (!/[?&]vue=/.test(a.href)) a.href += '&vue=' + encodeURIComponent(compte.email); });
    // Pages internes (statistiques, documents, demandes) : on garde ?apercu / ?vue
    const garde = new URLSearchParams();
    const p = new URLSearchParams(location.search);
    ['apercu', 'vue'].forEach(k => { if (p.has(k)) garde.set(k, p.get(k)); });
    const suff = garde.toString().replace(/=(&|$)/g, '$1');
    if (suff) document.querySelectorAll('[data-lien]').forEach(a => { a.href += (a.getAttribute('href').includes('?') ? '&' : '?') + suff; });
    // Réponses d'EuphorIA pas encore lues : pastille sur « Contacter EuphorIA »
    mesDemandes().then(l => {
        const n = l.filter(d => !d.luAgence).length;
        if (!n || !$('tile-contact')) return;
        const b = document.createElement('span');
        b.className = 'badge badge-nouveau';
        b.textContent = n > 1 ? n + ' nouvelles réponses' : '1 nouvelle réponse';
        $('tile-contact').appendChild(b);
    }).catch(() => {});
    // Informations de l'agence jamais remplies : on le signale
    if (compte.role !== 'admin') lireCoordonnees().then(c => {
        if (c || !$('tile-infos')) return;
        const b = document.createElement('span');
        b.className = 'badge badge-fin';
        b.textContent = 'À compléter';
        $('tile-infos').appendChild(b);
    }).catch(() => {});
    if (compte.role === 'admin' && !vue) {
        // Admin : pas besoin des tuiles de contact ni des documents de l'agence
        document.querySelectorAll('[data-agence-seulement]').forEach(x => x.remove());
        const a = $('tile-admin');
        a.hidden = false;
        a.href = 'admin.html' + (APERCU ? location.search : '');
    }
    $('logout').addEventListener('click', deconnecter);
    document.body.classList.remove('loading');
}
init().catch(e => { if (e.message !== 'redir') { console.error(e); location.replace('connexion.html?erreur=inconnu'); } });
