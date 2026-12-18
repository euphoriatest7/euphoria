/* EuphorIA — comptes de réseaux sociaux de l'agence, connectés via Zernio (V3)
   ------------------------------------------------------------------
   Le site ne parle qu'à n8n ; n8n parle à Zernio (clé d'API côté n8n uniquement).
   Un profil Zernio par agence ; chaque réseau se connecte séparément.
   Échanges avec le webhook n8n de l'agent (même adresse, champ « action ») :
     reseaux_statut                     → { facebook: { connecte, nom }, instagram: { … }, … }
     reseaux_connexion   + reseau       → { url: '<authUrl renvoyée par Zernio>' }
                                          puis retour sur agent.html?agent=reseaux&reseaux=ok&reseau=<réseau>
     reseaux_deconnexion + reseau       → { ok: true }
*/
const $ = id => document.getElementById(id);

// Réseaux proposés, dans l'ordre d'affichage (clé = nom de plateforme côté Zernio).
export const RESEAUX = {
    facebook: { nom: 'Facebook', aide: 'Page Facebook de l\'agence' },
    instagram: { nom: 'Instagram', aide: 'Compte Instagram professionnel' },
    linkedin: { nom: 'LinkedIn', aide: 'Page LinkedIn de l\'agence' }
};
export const nomReseau = cle => (RESEAUX[cle] && RESEAUX[cle].nom) || cle;

export function initReseaux({ agent, cle, session, jetonId, simulation, log, toast, onChange, lectureSeule = false }) {
    const disponibles = (agent.reseauxDisponibles || ['facebook', 'instagram']).filter(r => RESEAUX[r]);
    let etatActuel = null;   // dernier statut connu (null = inconnu)
    const panneau = $('reseaux-panel');
    panneau.hidden = false;
    const etatSimule = {};
    // Chaque appel à n8n compte comme une exécution : le statut est gardé quelques minutes dans l'onglet
    // (sessionStorage) au lieu d'être redemandé à chaque ouverture de la page. Une connexion ou une
    // déconnexion force une nouvelle lecture.
    const CLE_CACHE = 'eu-reseaux-statut:' + session.user.email + ':' + (session.compte.email || '') + ':' + cle;
    const DUREE_CACHE = 5 * 60000;
    let enVol = null;        // appel en cours, partagé si on redemande entre-temps
    const lireCache = () => { try { return JSON.parse(sessionStorage.getItem(CLE_CACHE)); } catch { return null; } };
    const ecrireCache = etat => { try { sessionStorage.setItem(CLE_CACHE, JSON.stringify({ t: Date.now(), etat })); } catch { /* stockage indisponible */ } };

    async function appeler(action, reseau) {
        if (simulation) {
            await new Promise(r => setTimeout(r, 400));
            if (action === 'reseaux_connexion') {
                etatSimule[reseau] = { connecte: true, nom: (reseau === 'instagram' ? '@agence.simulation' : (session.compte.agence || 'Votre agence') + ' (simulation)') };
                return { simulation: true };
            }
            if (action === 'reseaux_deconnexion') { etatSimule[reseau] = { connecte: false }; return { ok: true }; }
            return { ...etatSimule };
        }
        const r = await fetch(agent.webhookUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                action, agent: cle, reseau: reseau || null,
                agence: session.compte.agence || '', email: session.user.email,
                idToken: await jetonId(), source: 'espace-euphoria',
                retour: location.origin + location.pathname + '?agent=' + encodeURIComponent(cle) + (reseau ? '&reseau=' + reseau : '')
            })
        });
        if (!r.ok) throw new Error('Réponse ' + r.status + ' de n8n');
        return r.json();
    }

    function afficher(etat) {
        etatActuel = etat;
        const liste = $('reseaux-liste');
        liste.innerHTML = '';
        disponibles.forEach(rs => {
            const info = (etat && etat[rs]) || {};
            const li = document.createElement('li');
            li.className = 'reseau ' + rs + (info.connecte ? ' on' : '');
            li.innerHTML = '<span class="reseau-logo" aria-hidden="true"></span><div class="reseau-txt"><strong></strong><small></small></div><button type="button" class="reseau-btn"></button>';
            li.querySelector('strong').textContent = RESEAUX[rs].nom;
            li.querySelector('small').textContent = info.connecte ? '✓ ' + (info.nom || 'Compte connecté') : RESEAUX[rs].aide;
            const b = li.querySelector('.reseau-btn');
            b.textContent = info.connecte ? 'Déconnecter' : 'Connecter';
            b.className = 'reseau-btn' + (info.connecte ? ' off' : '');
            b.setAttribute('aria-label', (info.connecte ? 'Déconnecter ' : 'Connecter ') + RESEAUX[rs].nom);
            b.addEventListener('click', () => {
                if (lectureSeule) { toast('Vue admin : lecture seule, rien n\'est modifié.'); return; }
                info.connecte ? deconnecter(rs, b) : connecter(rs, b);
            });
            if (lectureSeule) { b.disabled = true; b.title = 'Lecture seule (vue admin)'; }
            liste.appendChild(li);
        });
        if (onChange) onChange();
    }

    /** age max (ms) d'un statut gardé en mémoire ; 0 = toujours redemander à n8n. */
    async function rafraichir(ageMax = DUREE_CACHE) {
        const c = simulation ? null : lireCache();
        if (c && c.etat && Date.now() - c.t < ageMax) { afficher(c.etat); return; }
        try {
            if (!enVol) enVol = appeler('reseaux_statut').finally(() => { enVol = null; });
            const etat = await enVol;
            if (!simulation) ecrireCache(etat);
            afficher(etat);
        } catch (e) {
            afficher(null);
            log('Statut des réseaux indisponible : ' + e.message + '.', 'err');
        }
    }

    async function connecter(rs, bouton) {
        bouton.disabled = true;
        try {
            const rep = await appeler('reseaux_connexion', rs);
            if (rep.url && /^https:\/\//.test(rep.url)) {
                log('Redirection vers ' + RESEAUX[rs].nom + ' pour autoriser l\'agent…');
                location.href = rep.url;
                return;
            }
            if (!rep.simulation) throw new Error('adresse de connexion manquante');
            log(RESEAUX[rs].nom + ' connecté (simulation).', 'ok');
            toast(RESEAUX[rs].nom + ' connecté (simulation).');
        } catch (e) {
            log('Connexion de ' + RESEAUX[rs].nom + ' impossible : ' + e.message + '.', 'err');
            toast('La connexion à ' + RESEAUX[rs].nom + ' n\'a pas pu démarrer.', 'err');
        }
        rafraichir(0);
    }

    async function deconnecter(rs, bouton) {
        if (!confirm('Déconnecter ' + RESEAUX[rs].nom + ' ? L\'agent ne pourra plus y publier tant que vous ne le reconnectez pas.')) return;
        bouton.disabled = true;
        try {
            await appeler('reseaux_deconnexion', rs);
            log(RESEAUX[rs].nom + ' déconnecté.', 'ok');
            toast(RESEAUX[rs].nom + ' déconnecté.');
        } catch (e) {
            log('Déconnexion de ' + RESEAUX[rs].nom + ' impossible : ' + e.message + '.', 'err');
        }
        rafraichir(0);
    }

    // Retour de la page de connexion : agent.html?agent=reseaux&reseau=facebook&reseaux=ok | erreur
    // Zernio renvoie l'adresse telle quelle en cas de succès, et ajoute « error=… » en cas d'échec.
    const params = new URLSearchParams(location.search.replace(/\?/g, '&').replace(/^&/, '?'));
    const retour = params.get('reseaux');
    const erreur = params.get('error');
    if (retour || erreur) {
        const nom = nomReseau(params.get('reseau') || '') || 'Le compte';
        if (retour === 'ok' && !erreur) { log(nom + ' connecté.', 'ok'); toast(nom + ' est connecté.'); }
        else { log('La connexion de ' + nom + ' a échoué ou a été annulée' + (erreur ? ' (' + erreur + ')' : '') + '.', 'err'); toast('La connexion de ' + nom + ' n\'a pas abouti.', 'err'); }
        ['reseaux', 'reseau', 'error'].forEach(k => params.delete(k));
        history.replaceState(null, '', location.pathname + '?' + params.toString());
    }
    $('reseaux-liste').innerHTML = '<li class="muted">Vérification des comptes…</li>';
    rafraichir(retour || erreur ? 0 : DUREE_CACHE);     // retour de Facebook / Instagram : statut neuf

    return {
        /** Réseaux proposés à l'agence (clés). */
        disponibles,
        /** Dernier statut connu, ou null. */
        etat: () => etatActuel,
        /** Redemande le statut à n8n (avant une validation, par exemple). */
        rafraichir,
        /** Fait défiler jusqu'au bloc et le met en évidence. */
        signaler() {
            panneau.scrollIntoView({ behavior: 'smooth', block: 'center' });
            panneau.classList.remove('alerte');
            void panneau.offsetWidth;
            panneau.classList.add('alerte');
        }
    };
}
