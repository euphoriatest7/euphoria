/* EuphorIA — fenêtre de discussion d'une demande (V3), commune à l'agence (demandes.html) et à l'admin (admin.html).
   Affiche les messages en direct et envoie ceux de la zone de saisie. Les textes passent toujours par textContent. */
import { dateHeure } from './page.js';
import { ecouterMessages, envoyerMessage, filDiscussion, luParAgence, marquerLue } from './services.js';

/**
 * @param {object} o
 * @param {'agence'|'admin'} o.cote  de quel côté on écrit
 * @param {HTMLElement} o.fil        liste <ul> des messages
 * @param {HTMLTextAreaElement} o.zone
 * @param {HTMLButtonElement} o.bouton
 * @param {HTMLElement} o.info       ligne d'information (erreurs, e-mail envoyé…) : les « toasts » passent derrière les fenêtres
 * @param {Function} [o.apresEnvoi]  (demande, texte, avant) après chaque message envoyé
 * @param {Function} [o.recu]        (demande) quand l'autre côté écrit pendant que la fenêtre est ouverte
 */
export function creerDiscussion({ cote, fil, zone, bouton, info, apresEnvoi = () => {}, recu = () => {} }) {
    const brouillons = {};                 // texte commencé, gardé si on ferme la fenêtre sans envoyer
    let d = null, messages = [], connus = null, arret = () => {}, enCours = null, lectureRefusee = false;

    const dire = (texte, type = '') => { info.textContent = texte; info.className = 'chat-info' + (type ? ' ' + type : ''); info.hidden = !texte; };
    const ajuster = () => { zone.style.height = 'auto'; zone.style.height = Math.min(zone.scrollHeight + 2, 200) + 'px'; };

    /** Côté admin : quel admin a répondu. Côté agence : toujours « EuphorIA » ; ses utilisateurs par leur adresse. */
    function nomAuteur(m) {
        if (m.de === 'admin') return cote === 'admin' && m.auteur ? m.auteur[0].toUpperCase() + m.auteur.slice(1) : 'EuphorIA';
        return m.auteur || d.email || d.agence;
    }

    function afficher(descendre) {
        const enBas = fil.scrollHeight - fil.scrollTop - fil.clientHeight < 60;
        fil.replaceChildren(...filDiscussion(d, messages).map(m => {
            const li = document.createElement('li');
            li.className = 'bulle ' + (m.de === cote ? 'moi' : 'agent');
            const texte = document.createElement('span'), qui = document.createElement('small');
            texte.textContent = m.texte;
            qui.textContent = nomAuteur(m) + ' · ' + dateHeure(m.cree);
            li.append(texte, qui);
            return li;
        }));
        if (descendre || enBas) fil.scrollTop = fil.scrollHeight;
    }
    /** Lu seulement si la personne a vraiment la fenêtre sous les yeux. */
    function noterLu() {
        const champ = cote === 'admin' ? 'luAdmin' : 'luAgence';
        if (!d || d[champ] || document.hidden || lectureRefusee) return;
        d[champ] = true;
        marquerLue(d.id, cote).catch(e => { lectureRefusee = true; console.warn('Lecture non enregistrée :', e.message); });
    }
    document.addEventListener('visibilitychange', noterLu);

    function ouvrir(demande) {
        fermer();
        d = demande;
        messages = [];
        connus = null;
        dire('');
        zone.value = brouillons[d.id] || '';
        bouton.disabled = false;
        afficher(true);
        noterLu();
        arret = ecouterMessages(d.id, liste => {
            if (!d) return;
            const nouveau = connus && liste.some(m => m.de !== cote && !connus.has(m.id));
            const premier = !connus;
            messages = liste;
            connus = new Set(liste.map(m => m.id));
            afficher(premier);
            if (nouveau) {
                d[cote === 'admin' ? 'luAdmin' : 'luAgence'] = false;
                noterLu();
                recu(d);
            }
        }, e => {
            console.error(e);
            dire(e.code === 'permission-denied' ? 'La suite de la discussion n\'est pas accessible pour le moment.' : 'Discussion interrompue (' + e.message + '). Rechargez la page.', 'err');
        });
        requestAnimationFrame(() => { ajuster(); fil.scrollTop = fil.scrollHeight; });
    }
    function fermer() {
        if (d) { if (zone.value.trim()) brouillons[d.id] = zone.value; else delete brouillons[d.id]; }
        arret();
        arret = () => {};
        d = null;
        zone.value = '';
    }
    /** Envoie le texte de la zone de saisie. Renvoie true si le message est parti (ou s'il n'y avait rien à envoyer). */
    function envoyer() { return enCours ||= envoi().finally(() => { enCours = null; }); }
    async function envoi() {
        const texte = zone.value.trim(), demande = d;
        if (!texte || !demande) { zone.focus(); return true; }
        bouton.disabled = true;
        dire('');
        try {
            // L'agence a-t-elle lu les réponses précédentes ? (décide de l'e-mail)
            if (cote === 'admin') demande.luAgence = await luParAgence(demande.id).catch(() => demande.luAgence);
            const avant = { ...demande };
            const ch = await envoyerMessage(demande, cote, texte, messages);
            Object.assign(demande, ch);
            delete brouillons[demande.id];
            if (d === demande) {
                if (zone.value.trim() === texte) zone.value = '';
                ajuster();
                afficher(true);
                saisir();
            }
            apresEnvoi(demande, texte, avant);
            return true;
        } catch (e) {
            console.error(e);
            dire(e.code === 'lecture-seule' ? 'Vue admin : lecture seule, rien n\'est envoyé.' : 'Message non envoyé (' + (e.code || e.message) + '). Votre texte est conservé, réessayez dans un instant.', 'err');
            return false;
        } finally { bouton.disabled = false; }
    }
    /** La demande a changé ailleurs (statut, lecture par l'autre côté). */
    function actualiser(demande) {
        if (!d || d.id !== demande.id) return;
        Object.assign(d, demande);
        noterLu();
    }
    bouton.addEventListener('click', envoyer);
    zone.addEventListener('input', ajuster);
    // Entrée envoie, Maj+Entrée va à la ligne ; sur un écran tactile, Entrée va toujours à la ligne
    zone.addEventListener('keydown', e => {
        if (e.key !== 'Enter' || e.shiftKey || e.isComposing || matchMedia('(pointer: coarse)').matches) return;
        e.preventDefault();
        envoyer();
    });
    /** Curseur dans la zone de saisie (pas sur un téléphone : le clavier cacherait la discussion). */
    const saisir = () => { if (!matchMedia('(pointer: coarse)').matches) zone.focus(); };
    return { ouvrir, fermer, envoyer, dire, ajuster, actualiser, saisir };
}
