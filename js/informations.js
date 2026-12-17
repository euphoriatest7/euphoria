/* EuphorIA — informations de l'agence (V3) : remplies par le compte principal, lues par l'équipe EuphorIA. */
import { $, ouvrirPage, toast } from './page.js';
import { lireCoordonnees, enregistrerCoordonnees, CHAMPS_COORDONNEES } from './services.js';

const CHAMPS = Object.keys(CHAMPS_COORDONNEES);
const f = $('form-infos');
let modifie = false;

function remplir(infos) {
    CHAMPS.forEach(k => { f[k].value = (infos || {})[k] || ''; });
    $('infos-maj').textContent = infos ? 'Enregistré le ' + new Date(infos.maj).toLocaleString('fr-BE') : '';
    modifie = false;
}
async function enregistrer(e) {
    e.preventDefault();
    const infos = Object.fromEntries(CHAMPS.map(k => [k, f[k].value.trim()]));
    if (!infos.contact) { toast('Indiquez une personne de contact.', 'err'); f.contact.focus(); return; }
    // « www.agence.be » → « https://www.agence.be »
    if (infos.site && !/^https?:\/\//i.test(infos.site)) infos.site = 'https://' + infos.site;
    if (infos.site && !/^https?:\/\/[^\s.]+\.[^\s]+$/i.test(infos.site)) { toast('L\'adresse du site web n\'est pas valide.', 'err'); f.site.focus(); return; }
    if (infos.telephone && infos.telephone.replace(/\D/g, '').length < 8) { toast('Le numéro de téléphone semble incomplet.', 'err'); f.telephone.focus(); return; }
    const btn = $('infos-ok');
    btn.disabled = true;
    try {
        remplir(await enregistrerCoordonnees(infos));
        toast('✅ Vos informations sont enregistrées.');
    } catch (err) {
        console.error(err);
        toast('Enregistrement impossible (' + (err.code || err.message) + '). Réessayez dans un instant.', 'err', 5000);
    }
    btn.disabled = false;
}
async function init() {
    const { compte, vue } = await ouvrirPage();
    const bloque = vue ? 'Vue admin : lecture seule.' : compte.rattache ? 'Seul le compte principal de votre agence (' + compte.rattache + ') peut modifier ces informations.' : '';
    $('infos-note').textContent = bloque;
    if (bloque) f.querySelectorAll('input').forEach(x => { x.readOnly = true; });
    $('infos-ok').hidden = !!bloque;
    f.addEventListener('submit', e => { if (bloque) e.preventDefault(); else enregistrer(e); });
    f.addEventListener('input', () => { modifie = true; });
    window.addEventListener('beforeunload', e => { if (modifie) e.preventDefault(); });
    try { remplir(await lireCoordonnees()); $('infos-ok').disabled = false; }
    catch (e) {
        // Sans les données actuelles, enregistrer risquerait de les effacer : le bouton reste inactif
        console.error(e);
        $('infos-note').textContent = 'Informations indisponibles pour le moment. Rechargez la page.';
    }
}
init().catch(e => { if (e.message !== 'redir') { console.error(e); location.replace('connexion.html?erreur=inconnu'); } });
