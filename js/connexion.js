/* EuphorIA — page de connexion (V3) */
import { connecter, sessionActuelle, messageErreur, APERCU } from './auth.js';
import { FOURNISSEURS } from './firebase-config.js';

const $ = id => document.getElementById(id);
// On retire les boutons des fournisseurs non activés (ex. Microsoft).
document.querySelectorAll('[data-fournisseur]').forEach(b => {
    if (!FOURNISSEURS.includes(b.dataset.fournisseur)) b.remove();
});
const boutons = document.querySelectorAll('[data-fournisseur]');
const suite = () => 'espace.html' + (APERCU ? location.search || '?apercu' : '');

function erreur(code) {
    const box = $('login-error');
    if (!code) { box.hidden = true; return; }
    box.textContent = messageErreur(code);
    box.hidden = false;
}
function occupe(on) {
    boutons.forEach(b => { b.disabled = on; });
    $('login-wait').hidden = !on;
}

const code = new URLSearchParams(location.search).get('erreur');
if (code) erreur(code);
if (APERCU) $('apercu-note').hidden = false;

// Déjà connecté : on passe directement à l'espace.
sessionActuelle().then(s => { if (s) location.replace(suite()); }).catch(() => {});

boutons.forEach(b => b.addEventListener('click', async () => {
    erreur(null);
    occupe(true);
    try {
        await connecter(b.dataset.fournisseur);
        location.replace(suite());
    } catch (e) {
        occupe(false);
        if (e.code !== 'auth/popup-closed-by-user' && e.code !== 'auth/cancelled-popup-request') erreur(e.code || 'inconnu');
    }
}));
