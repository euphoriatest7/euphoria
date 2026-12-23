/* EuphorIA — espace admin : gestion des comptes (V3) */
import { exigerCompte, deconnecter, listerComptes, enregistrerCompte, supprimerCompte, accesAgent, dateFr, APERCU,
    activiteCompte, oublierDoubleAuth, listerFormules, enregistrerFormule, supprimerFormule } from './auth.js';
import { CATALOGUE, AGENTS } from './agents-config.js';
import { initDisposition } from './disposition.js';
import { creerDiscussion } from './discussion.js';
import { lireCoordonnees, listerErreurs, luParAgence, marquerErreursVues, supprimerErreurs, assignerDemande, prevenirAssigne, toutesNotesDemandes, enregistrerNotesDemande, listerReponsesTypes, enregistrerReponseType, supprimerReponseType, REPONSES_DE_BASE, prevenirAgence, listerPaiements, enregistrerPaiement, supprimerPaiement, communicationStructuree, etatRappels, lancerRappels, inviterCompte, listerFiches, lireFiche, enregistrerFiche, historiquePeriode, sauvegardeComplete, infosSauvegarde, analyserNettoyage, executerNettoyage, NETTOYAGE_MAX, noterSauvegarde, journaliser, lireJournal, ACTIONS_JOURNAL, donneesCompte, supprimerCompteComplet, ecouterNonLues, toutesDemandes, majDemande, supprimerDemande, lireConfig, enregistrerConfig, listerDocuments, enregistrerDocument, supprimerDocument,
    TYPES_DEMANDE, STATUTS_DEMANDE, TYPES_DOCUMENT } from './services.js';

const $ = id => document.getElementById(id);
let moi = null;
let formules = [];          // formules de contrat (Firestore « formules »)
let comptesCache = [];
let activitesCache = {};
const nomCourt = a => a.nom.replace(/^Agent (.)/, (_, l) => l.toUpperCase());
const euros = n => Number(n || 0).toLocaleString('fr-BE') + ' €';
const dureeTexte = m => !m ? 'Sans fin' : m % 12 === 0 ? (m / 12) + (m === 12 ? ' an' : ' ans') : m + ' mois';
/** « il y a 3 h », « il y a 5 j », « jamais ». */
function depuis(iso) {
    const t = Date.parse(iso);
    if (!iso || isNaN(t)) return 'jamais';
    const min = Math.round((Date.now() - t) / 60000);
    if (min < 60) return 'il y a ' + Math.max(1, min) + ' min';
    if (min < 1440) return 'il y a ' + Math.round(min / 60) + ' h';
    const j = Math.round(min / 1440);
    return j < 60 ? 'il y a ' + j + ' j' : 'le ' + new Date(t).toLocaleDateString('fr-BE');
}
function plusMois(n) {
    const d = new Date();
    d.setMonth(d.getMonth() + n);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

function toast(texte, type, duree = 2800) {
    const t = $('toast');
    t.textContent = texte;
    t.className = 'toast show' + (type ? ' ' + type : '');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => t.classList.remove('show'), duree);
}

function cellule(tr, texte, cls) {
    const td = document.createElement('td');
    if (cls) td.className = cls;
    td.textContent = texte;
    tr.appendChild(td);
    return td;
}

/* Comptes : une ligne par agence (nom, pas d'e-mail). Ses utilisateurs supplémentaires sont repliés sous
   « 👥 N utilisateurs » et ne s'affichent (avec leur e-mail) qu'une fois la liste dépliée, ou pendant une recherche. */
const groupesOuverts = new Set();
function basculerGroupe(email) {
    if (groupesOuverts.has(email)) groupesOuverts.delete(email); else groupesOuverts.add(email);
    filtrerComptes();
}
async function afficher() {
    const tbody = $('comptes');
    tbody.innerHTML = '<tr><td colspan="7" class="muted">Chargement…</td></tr>';
    let liste;
    try { liste = await listerComptes(); }
    catch (e) { console.error(e); tbody.innerHTML = '<tr><td colspan="7" class="err">Impossible de charger les comptes (vérifiez les règles Firestore).</td></tr>'; return; }
    comptesCache = liste;
    {   // chaque compte principal est suivi de ses utilisateurs supplémentaires
        const principaux = liste.filter(c => !c.rattache);
        const ordre = [];
        principaux.forEach(p => { ordre.push(p); liste.filter(m => m.rattache === p.email).forEach(m => ordre.push(m)); });
        liste.filter(m => m.rattache && !principaux.some(p => p.email === m.rattache)).forEach(m => ordre.push(m));
        liste = ordre;
    }
    afficherFormules();
    remplirAgencesDocs();
    tbody.innerHTML = '';
    $('count').textContent = liste.length + ' compte' + (liste.length > 1 ? 's' : '');
    if (!liste.length) { tbody.innerHTML = '<tr><td colspan="7" class="muted">Aucun compte pour l\'instant.</td></tr>'; afficherStats([], {}); return; }
    const activites = {};
    const chargements = [];
    liste.forEach(c => {
        const tr = document.createElement('tr');
        const soi = c.email === moi;
        const principal = c.rattache ? liste.find(p => p.email === c.rattache) : null;
        const membres = liste.filter(m => m.rattache === c.email);
        if (c.rattache) tr.classList.add('ligne-membre');
        tr._compte = c;
        const ce = cellule(tr, '');
        ce.dataset.label = 'Agence';
        const bf = document.createElement('button');
        bf.type = 'button';
        bf.className = 'nom-agence';      // au clavier ; à la souris, toute la ligne est cliquable
        // Utilisateur supplémentaire : on montre son e-mail (seul moyen de le reconnaître), sinon le nom de l'agence.
        bf.textContent = c.rattache ? c.email : c.agence || c.email;
        bf.title = 'Ouvrir la fiche de ' + ((principal || c).agence || c.email) + ' · ' + c.email;
        bf.addEventListener('click', () => ouvrirFiche(principal || c));
        ce.appendChild(bf);
        tr.classList.add('ligne-cliquable');
        tr.addEventListener('click', ev => {
            // Les boutons, liens et listes de la ligne gardent leur rôle ; sélectionner du texte n'ouvre rien
            if (ev.target.closest('button, a, select, input, label') || String(getSelection())) return;
            ouvrirFiche(principal || c);
        });
        if (c.rattache) ce.insertAdjacentHTML('beforeend', '<small class="membre-tag">👤 utilisateur supplémentaire</small>');
        else if (c.role === 'admin') ce.insertAdjacentHTML('beforeend', '<small class="membre-tag">' + echapper(c.email) + '</small>');   // plusieurs admins « EuphorIA » : l'e-mail les distingue
        else if (membres.length) {
            // E-mail du compte principal : visible seulement quand la liste est dépliée
            ce.insertAdjacentHTML('beforeend', '<small class="membre-tag email-principal" hidden>👤 ' + echapper(c.email) + ' · principal</small>');
            const t = document.createElement('button');
            t.type = 'button';
            t.className = 'btn-lien membres-toggle';
            t.dataset.groupe = c.email;
            t.setAttribute('aria-expanded', 'false');
            t.textContent = '👥 ' + (membres.length + 1) + ' ▾';
            t.setAttribute('aria-label', (membres.length + 1) + ' utilisateurs : afficher ou masquer la liste');
            t.title = (membres.length + 1) + ' utilisateurs';
            t.addEventListener('click', () => basculerGroupe(c.email));
            ce.appendChild(t);
        }
        const r = cellule(tr, '');
        r.dataset.label = 'Rôle';
        if (soi) {
            // Son propre rôle n'est pas modifiable (évite de se retirer l'accès admin par erreur)
            r.innerHTML = '<span class="pill pill-admin" title="Vous ne pouvez pas changer votre propre rôle">Admin</span>';
        } else {
            const sel = document.createElement('select');
            sel.className = 'role-select ' + (c.role === 'admin' ? 'admin' : 'agence');
            sel.setAttribute('aria-label', 'Rôle de ' + c.email);
            sel.innerHTML = '<option value="agence">Agence</option><option value="admin">Admin</option>';
            sel.value = c.role === 'admin' ? 'admin' : 'agence';
            sel.addEventListener('change', async () => {
                const role = sel.value;
                const msg = role === 'admin'
                    ? 'Donner le rôle Admin à ' + c.email + ' ?\nCette personne pourra gérer tous les comptes, les contrats et les formules.'
                    : 'Repasser ' + c.email + ' en rôle Agence ?\nCette personne n\'aura plus accès à l\'espace admin.';
                if (!confirm(msg)) { sel.value = c.role === 'admin' ? 'admin' : 'agence'; return; }
                sel.disabled = true;
                try { await enregistrerCompte({ ...c, role, ...(role === 'admin' && c.rattache ? { rattache: null } : {}) }); toast('Rôle de ' + c.email + ' : ' + (role === 'admin' ? 'Admin' : 'Agence') + '.'); journaliserEtRecharger('role', c.email, (c.role === 'admin' ? 'Admin' : 'Agence') + ' → ' + (role === 'admin' ? 'Admin' : 'Agence')); }
                catch (e) { console.error(e); toast('Modification refusée.', 'err'); }
                afficher();
            });
            r.appendChild(sel);
        }

        const ag = cellule(tr, '', 'agents-cell');
        ag.dataset.label = 'Agents';
        if (c.rattache) ag.innerHTML = '<small class="muted">Même contrat que l\'agence' + (principal ? ' ' + echapper(principal.agence || principal.email) : ' (compte principal introuvable)') + '</small>';
        else afficherAgentsCompte(ag, c);

        // Activité et sécurité : chargées ensuite (une lecture par compte)
        const act = cellule(tr, '…', 'activite');
        act.dataset.label = 'Activité';
        const sec = cellule(tr, '…', 'securite');
        sec.dataset.label = 'Sécurité';
        chargements.push(activiteCompte(c.email).catch(() => ({})).then(a => {
            activites[c.email] = a;
            act.innerHTML = '';
            const l1 = document.createElement('div');
            l1.textContent = '🕒 ' + depuis(a.derniereConnexion);
            l1.title = a.derniereConnexion ? 'Dernière connexion : ' + new Date(a.derniereConnexion).toLocaleString('fr-BE') + (a.nbConnexions ? ' · ' + a.nbConnexions + ' connexion(s)' : '') : 'Jamais connecté depuis la double authentification';
            const l2 = document.createElement('small');
            l2.className = 'muted';
            l2.textContent = a.publications === null || a.publications === undefined ? '' : a.publications + ' publication' + (a.publications > 1 ? 's' : '') + ' · ' + a.brouillons + ' brouillon' + (a.brouillons > 1 ? 's' : '');
            act.append(l1, l2);
            if (!a.derniereConnexion && !soi) act.appendChild(boutonInvitation(c));
            sec.innerHTML = '';
            const etat = document.createElement('span');
            etat.className = 'pill ' + (a.doubleAuth ? 'pill-ok' : 'pill-attente');
            etat.textContent = a.doubleAuth ? '🔐 2FA active' : '⏳ 2FA à configurer';
            etat.title = a.doubleAuth ? 'Double authentification en place' + (a.fournisseur ? ' · connexion ' + a.fournisseur : '') : 'Sera demandée à la prochaine connexion';
            sec.appendChild(etat);
            if (a.doubleAuth && !soi) {
                const r = document.createElement('button');
                r.type = 'button';
                r.className = 'btn-lien';
                r.textContent = 'Réinitialiser';
                r.setAttribute('aria-label', 'Réinitialiser la double authentification de ' + c.email);
                r.addEventListener('click', () => ouvrir2fa(c));
                sec.appendChild(r);
            }
        }));

        const st = cellule(tr, '');
        st.dataset.label = 'Accès';
        const sw = document.createElement('button');
        sw.type = 'button';
        sw.className = 'switch' + (c.actif !== false ? ' on' : '');
        sw.setAttribute('role', 'switch');
        sw.setAttribute('aria-checked', String(c.actif !== false));
        sw.setAttribute('aria-label', 'Accès de ' + c.email);
        sw.disabled = soi;
        sw.title = soi ? 'Vous ne pouvez pas désactiver votre propre compte' : c.actif === false && !isNaN(dateSuspension(c)) ? 'Accès suspendu depuis le ' + new Date(dateSuspension(c)).toLocaleDateString('fr-BE') : '';
        sw.addEventListener('click', async () => {
            // Confirmation, comme pour le changement de rôle : un clic de trop coupe l'accès d'une agence
            const qui = (c.agence ? c.agence + ' (' + c.email + ')' : c.email);
            const msg = c.actif === false
                ? 'Réactiver l\'accès de ' + qui + ' ?\nCette personne pourra de nouveau se connecter à son espace client.'
                    + (membres.length ? '\nSes ' + membres.length + ' utilisateur(s) supplémentaire(s) seront aussi réactivés.' : '')
                : 'Suspendre l\'accès de ' + qui + ' ?\nCette personne ne pourra plus se connecter à son espace client ni utiliser ses agents.'
                    + (membres.length ? '\nSes ' + membres.length + ' utilisateur(s) supplémentaire(s) seront aussi suspendus.' : '')
                    + '\nSes données sont conservées : vous pourrez réactiver l\'accès à tout moment.';
            if (!confirm(msg)) return;
            sw.disabled = true;
            try {
                await enregistrerCompte({ ...c, actif: c.actif === false, suspenduLe: c.actif === false ? undefined : new Date().toISOString() });
                const n = membres.length ? await synchroniserMembres(c.email) : 0;
                toast((c.actif === false ? 'Accès activé' : 'Accès suspendu') + (n ? ' (et pour ses ' + n + ' utilisateur(s))' : '') + '.'); journaliserEtRecharger('acces', c.email, c.actif === false ? 'Accès activé' : 'Accès suspendu'); }
            catch (e) { console.error(e); toast('Modification refusée.', 'err'); }
            afficher();
        });
        st.appendChild(sw);

        const ac = cellule(tr, '', 'actions');
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'link-danger';
        del.textContent = 'Supprimer';
        del.disabled = soi;
        del.addEventListener('click', () => ouvrirSuppression(c));
        if (c.role !== 'admin' && !c.rattache) {
            const docs = document.createElement('button');
            docs.type = 'button';
            docs.className = 'btn-small';
            docs.textContent = '📄 Documents';
            docs.setAttribute('aria-label', 'Documents de ' + (c.agence || c.email));
            docs.addEventListener('click', () => ouvrirDocuments(c));
            ac.prepend(docs);
        }
        if (!soi) {
            const voir = document.createElement('a');
            voir.className = 'btn-small';
            voir.textContent = '👁️ Voir';
            voir.href = 'espace.html?vue=' + encodeURIComponent(c.email) + (APERCU ? '&apercu=admin' : '');
            voir.title = 'Voir l\'espace de ' + (c.agence || c.email) + ' tel qu\'il le voit (lecture seule)';
            ac.prepend(voir);
        }
        ac.appendChild(del);
        tbody.appendChild(tr);
    });
    activitesCache = activites;
    afficherStats(liste, activites);
    alerterSuspendus(liste);
    remplirFiltreFormules();
    filtrerComptes();
    afficherEcheances();
    Promise.all(chargements).then(() => { afficherStats(liste, activites); filtrerComptes(); });
    chargerCoordonnees();
}

/* ---------- Comptes suspendus depuis 30 jours ou plus (et toujours pas supprimés) ---------- */
// Date de suspension ; pour un compte suspendu avant l'ajout de ce champ : dernière modification du compte
function dateSuspension(c) {
    if (c.suspenduLe) return Date.parse(c.suspenduLe);
    const m = c.misAJourLe;
    return m && typeof m.toDate === 'function' ? m.toDate().getTime() : NaN;
}
const suspenduDepuis30 = c => c.actif === false && dateSuspension(c) <= Date.now() - 30 * 864e5;
/** Comptes à traiter : un utilisateur suspendu avec son agence n'est compté qu'une fois (via l'agence). */
function suspendusAnciens(liste) {
    return liste.filter(c => suspenduDepuis30(c) && !(c.rattache && liste.some(p => p.email === c.rattache && suspenduDepuis30(p))));
}
let suspendusAlertes = false;
/** Notification à l'ouverture de l'admin (une fois par chargement de page). */
function alerterSuspendus(liste) {
    if (suspendusAlertes) return;
    suspendusAlertes = true;
    const l = suspendusAnciens(liste);
    if (!l.length) return;
    const noms = l.slice(0, 3).map(c => c.agence || c.email).join(', ') + (l.length > 3 ? '…' : '');
    toast('🗑️ ' + l.length + ' compte(s) suspendu(s) depuis plus de 30 jours et toujours pas supprimé(s) : ' + noms + '. Cliquez sur la tuile « suspendus depuis 30 j » pour les voir.', 'err', 12000);
}

/** Bandeau de synthèse au-dessus du tableau. */
function afficherStats(liste, activites) {
    const agences = liste.filter(c => c.role !== 'admin' && !c.rattache);
    const actives = agences.filter(c => c.actif !== false);
    let bientot = 0, expires = 0;
    actives.forEach(c => {
        const acc = CATALOGUE.filter(a => c.agents && c.agents[a.cle] && c.agents[a.cle].actif).map(a => accesAgent(c, a.cle));
        if (acc.some(x => !x.ok)) expires++;
        else if (acc.some(x => x.joursRestants !== undefined && x.joursRestants <= 30)) bientot++;
    });
    const charges = Object.keys(activites).length === liste.length;
    const sans2fa = liste.filter(c => c.actif !== false && activites[c.email] && !activites[c.email].doubleAuth).length;
    // agence inactive = aucun de ses utilisateurs ne s'est connecté depuis 30 jours
    const recent = e => activites[e] && Date.parse(activites[e].derniereConnexion) > Date.now() - 30 * 864e5;
    const inactives = actives.filter(c => activites[c.email] && ![c.email, ...liste.filter(m => m.rattache === c.email).map(m => m.email)].some(recent)).length;
    const anciens = suspendusAnciens(liste).length;
    const mensuel = actives.reduce((t, c) => t + (c.formule ? Number(c.formule.prix) || 0 : 0), 0);
    const tuiles = [
        ['🏢', actives.length + ' / ' + agences.length, 'agences actives', '', 'agences'],
        ['💶', euros(mensuel), 'par mois (formules)', '', ''],
        ['⏰', bientot, 'contrat(s) finissant sous 30 j', bientot ? 'alerte' : '', 'bientot'],
        ['⛔', expires, 'contrat(s) expiré(s)', expires ? 'danger' : '', 'expire'],
        ['🗑️', anciens, 'compte(s) suspendu(s) depuis 30 j', anciens ? 'danger' : '', 'suspendus30'],
        ['🔐', charges ? sans2fa : '…', 'sans double authentification', charges && sans2fa ? 'alerte' : '', 'sans2fa'],
        ['💤', charges ? inactives : '…', 'agence(s) sans connexion depuis 30 j', charges && inactives ? 'alerte' : '', 'inactif'],
        ['🚨', erreursAgents.filter(e => !e.vu).length, 'erreur(s) d\'agent non vue(s)', erreursAgents.some(e => !e.vu) ? 'danger' : '', '#erreurs'],
        ['💸', paiementsCharges ? euros(sommeRetard()) : '…', nbRetard() + ' paiement(s) en retard', nbRetard() ? 'danger' : '', '#paiements'],
        ['📌', demandes.filter(d => d.statut !== 'resolu' && (assignations[d.id] || {}).assigne === moi).length, 'demande(s) ouverte(s) pour moi', '', '#mes-demandes'],
        ['📥', demandes.filter(d => !d.luAdmin).length, 'demande(s) non lue(s)', demandes.some(d => !d.luAdmin) ? 'alerte' : '', '#boite']
    ];
    const box = $('admin-stats');
    box.innerHTML = '';
    tuiles.forEach(([ico, val, lib, cls, cible]) => {
        const d = document.createElement(cible ? 'button' : 'div');
        d.className = 'stat ' + cls + (cible ? ' stat-lien' : '');
        if (cible) {
            d.type = 'button';
            d.title = cible === '#boite' ? 'Voir la boîte de réception' : cible === '#paiements' ? 'Voir les paiements en retard' : 'Afficher ces comptes dans le tableau';
            d.addEventListener('click', () => {
                if (cible === '#paiements') return montrerRetards();
                if (cible === '#erreurs') { $('err-filtre').value = 'nonvues'; afficherErreurs(); const b = $('erreurs'); if (b.classList.contains('replie')) b.querySelector('.bloc-replier').click(); b.scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
                if (cible === '#mes-demandes') { $('boite-assigne').value = 'moi'; $('boite-statut').value = 'ouvertes'; filtreType = ''; afficherBoite(); $('boite').scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
                if (cible !== '#boite') return filtrerDepuisSynthese(cible);
                $('boite-statut').value = 'ouvertes'; filtreType = ''; afficherBoite();
                const b = $('boite'); if (b.classList.contains('replie')) b.querySelector('.bloc-replier').click();
                b.scrollIntoView({ behavior: 'smooth', block: 'start' });
            });
        }
        d.innerHTML = '<span class="stat-ico" aria-hidden="true"></span><strong></strong><small></small>';
        d.querySelector('.stat-ico').textContent = ico;
        d.querySelector('strong').textContent = val;
        d.querySelector('small').textContent = lib;
        box.appendChild(d);
    });
}

/* ---------- Recherche et filtres des comptes ---------- */
let fichesCache = {};
const coordonneesCache = {};          // e-mail du compte principal → informations remplies par l'agence (null = pas encore)
/** Pour la recherche : charge les informations des agences pas encore lues. */
async function chargerCoordonnees() {
    await Promise.all(comptesCache.filter(c => c.role !== 'admin' && !c.rattache && !(c.email in coordonneesCache)).map(async c => {
        try { coordonneesCache[c.email] = await lireCoordonnees(c.email); }
        catch (e) { console.warn('Informations illisibles pour ' + c.email + ' :', e.message); }
    }));
    filtrerComptes();
}
const sansAccents = t => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function etatContrat(c) {
    if (c.role === 'admin') return 'admin';
    const acc = CATALOGUE.filter(a => c.agents && c.agents[a.cle] && c.agents[a.cle].actif).map(a => accesAgent(c, a.cle));
    if (!acc.length) return 'sans-agent';
    if (acc.some(x => !x.ok)) return 'expire';
    if (acc.some(x => x.joursRestants !== undefined && x.joursRestants <= 30)) return 'bientot';
    return 'ok';
}
function correspondFiltre(c, filtre) {
    const a = activitesCache[c.email];
    switch (filtre) {
        case 'agences': return c.role !== 'admin' && !c.rattache;
        case 'admins': return c.role === 'admin';
        case 'suspendus': return c.actif === false;
        case 'suspendus30': return suspenduDepuis30(c);
        case 'bientot': case 'expire': case 'sans-agent': return c.actif !== false && etatContrat(c) === filtre;
        case 'sans2fa': return c.actif !== false && !!a && !a.doubleAuth;
        case 'inactif': return c.actif !== false && !!a && !(Date.parse(a.derniereConnexion) > Date.now() - 30 * 864e5);
        default: return true;
    }
}
function filtrerComptes() {
    const q = sansAccents($('comptes-recherche').value.trim());
    const filtre = $('comptes-filtre').value, formule = $('comptes-formule').value;
    const lignes = [...$('comptes').querySelectorAll('tr')].filter(tr => tr._compte);
    let n = 0;
    lignes.forEach(tr => {
        const c = tr._compte, f = { ...fichesCache[c.rattache || c.email], ...coordonneesCache[c.rattache || c.email] };
        const texte = sansAccents([c.email, c.agence, c.rattache, c.formule && c.formule.nom, f.contact, f.telephone, f.tva, f.adresse, f.site, f.notes].join(' '));
        const ok = (!q || q.split(/\s+/).every(m => texte.includes(m) || texte.replace(/\s/g, '').includes(m)))
            && correspondFiltre(c, filtre)
            && (!formule || (formule === '-' ? c.role !== 'admin' && !c.formule : c.formule && c.formule.id === formule));
        // Utilisateur supplémentaire : caché tant que la liste de son agence est repliée (sauf pendant une recherche)
        const visible = ok && (!c.rattache || !!q || groupesOuverts.has(c.rattache));
        tr.hidden = !visible;
        if (visible) n++;
        const ouvert = !!q || groupesOuverts.has(c.email);
        const t = tr.querySelector('.membres-toggle');
        if (t) {
            t.setAttribute('aria-expanded', String(ouvert));
            t.textContent = t.textContent.replace(/[▾▴]$/, ouvert ? '▴' : '▾');
        }
        const em = tr.querySelector('.email-principal');
        if (em) em.hidden = !ouvert;
    });
    const actif = !!(q || filtre || formule);
    $('comptes-effacer').hidden = !actif;
    $('comptes-resultat').textContent = actif ? n + ' / ' + lignes.length + ' compte' + (lignes.length > 1 ? 's' : '') : '';
    let vide = $('comptes').querySelector('.ligne-vide');
    if (actif && !n && lignes.length) {
        if (!vide) { vide = document.createElement('tr'); vide.className = 'ligne-vide'; vide.innerHTML = '<td colspan="7" class="muted">Aucun compte ne correspond à cette recherche.</td>'; $('comptes').appendChild(vide); }
    } else if (vide) vide.remove();
}
function remplirFiltreFormules() {
    const sel = $('comptes-formule'), avant = sel.value;
    sel.innerHTML = '<option value="">Toutes les formules</option><option value="-">Contrat personnalisé</option>';
    formules.forEach(f => { const o = document.createElement('option'); o.value = f.id; o.textContent = '📦 ' + f.nom; sel.appendChild(o); });
    sel.value = [...sel.options].some(o => o.value === avant) ? avant : '';
}
/** Depuis la synthèse : applique un filtre et montre le tableau. */
function filtrerDepuisSynthese(filtre) {
    $('comptes-recherche').value = '';
    $('comptes-formule').value = '';
    $('comptes-filtre').value = filtre;
    filtrerComptes();
    const bloc = document.querySelector('[data-bloc=comptes]');
    if (bloc.classList.contains('replie')) bloc.querySelector('.bloc-replier').click();
    bloc.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function initFiltres() {
    $('comptes-recherche').addEventListener('input', filtrerComptes);
    $('comptes-filtre').addEventListener('change', filtrerComptes);
    $('comptes-formule').addEventListener('change', filtrerComptes);
    $('comptes-effacer').addEventListener('click', () => { $('comptes-recherche').value = ''; $('comptes-filtre').value = ''; $('comptes-formule').value = ''; filtrerComptes(); $('comptes-recherche').focus(); });
    $('boite-recherche').addEventListener('input', afficherBoite);
    $('boite-agence').addEventListener('change', afficherBoite);
    $('boite-assigne').addEventListener('change', afficherBoite);
    // Raccourci clavier « / » : rechercher un compte
    document.addEventListener('keydown', e => {
        if (e.key !== '/' || e.ctrlKey || e.metaKey || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName) || document.querySelector('dialog[open]')) return;
        e.preventDefault();
        filtrerDepuisSynthese($('comptes-filtre').value);
        $('comptes-recherche').focus();
    });
    listerFiches().then(f => { fichesCache = f || {}; filtrerComptes(); }).catch(e => console.warn('Fiches non chargées pour la recherche :', e.message));
}

/* ---------- Boîte de réception : demandes des agences ---------- */
let demandes = [], filtreType = '', demandeOuverte = null;
const echapper = t => String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const dateHeure = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString('fr-BE', { day: 'numeric', month: 'short' }) + ' · ' + d.toLocaleTimeString('fr-BE', { hour: '2-digit', minute: '2-digit' }); };
async function chargerDemandes() {
    try {
        let suivi;
        [demandes, suivi] = await Promise.all([toutesDemandes(), toutesNotesDemandes().catch(e => { console.warn('Notes internes illisibles (règle « notesDemandes » ?) :', e.message); return {}; })]);
        notesDemandes = Object.fromEntries(Object.entries(suivi).map(([k, v]) => [k, v.notes || []]));
        assignations = Object.fromEntries(Object.entries(suivi).filter(([, v]) => v.assigne).map(([k, v]) => [k, v]));
    }
    catch (e) { console.error(e); $('boite-liste').innerHTML = '<li class="err">Boîte indisponible (vérifiez les règles Firestore).</li>'; return; }
    afficherBoite();
    if (comptesCache.length) afficherStats(comptesCache, activitesCache);
    // Venue de la cloche d'une autre page : ouvrir la demande demandée (une seule fois)
    const p = new URLSearchParams(location.search), id = p.get('demande');
    if (id && !chargerDemandes.ouverte) {
        chargerDemandes.ouverte = true;
        const d = demandes.find(x => x.id === id);
        if (d) ouvrirDemande(d);
        p.delete('demande');
        history.replaceState(null, '', location.pathname + (p.toString() ? '?' + p.toString().replace(/=(&|$)/g, '$1') : '') + location.hash);
    } else if (location.hash === '#boite' && !chargerDemandes.ouverte) {
        chargerDemandes.ouverte = true;
        document.getElementById('boite').scrollIntoView({ block: 'start' });
    }
}
function afficherBoite() {
    const nonLues = demandes.filter(d => !d.luAdmin).length;
    $('boite-nonlues').hidden = !nonLues;
    $('boite-nonlues').textContent = nonLues + ' non lue' + (nonLues > 1 ? 's' : '');
    // Onglets par type, avec compteurs des demandes ouvertes
    const ouvertes = d => d.statut !== 'resolu';
    const box = $('boite-types');
    box.innerHTML = '';
    [['', '📥 Toutes'], ...Object.entries(TYPES_DEMANDE).map(([k, t]) => [k, t.icone + ' ' + t.court + (k === 'contact' ? '' : 's')])].forEach(([k, lib]) => {
        const n = demandes.filter(d => (!k || d.type === k) && ouvertes(d)).length;
        const b = document.createElement('button');
        b.type = 'button'; b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(k === filtreType));
        b.textContent = lib + (n ? ' (' + n + ')' : '');
        b.addEventListener('click', () => { filtreType = k; afficherBoite(); });
        box.appendChild(b);
    });
    // Liste des agences présentes dans les demandes
    const selA = $('boite-agence'), avantA = selA.value;
    const agencesDem = new Map();
    demandes.forEach(d => { const k = d.compte || d.email; if (!agencesDem.has(k)) agencesDem.set(k, d.agence || k); });
    selA.innerHTML = '<option value="">Toutes les agences</option>';
    [...agencesDem].sort((a, b) => a[1].localeCompare(b[1], 'fr')).forEach(([k, nom]) => { const o = document.createElement('option'); o.value = k; o.textContent = nom + (nom !== k ? ' — ' + k : ''); selA.appendChild(o); });
    selA.value = agencesDem.has(avantA) ? avantA : '';
    const q = sansAccents($('boite-recherche').value.trim());
    const st = $('boite-statut').value;
    // Responsables (admins)
    const selR = $('boite-assigne'), avantR = selR.value;
    selR.innerHTML = '<option value="">Tous les responsables</option><option value="moi">📌 Mes demandes</option><option value="-">Sans responsable</option>';
    admins().filter(a => a.email !== moi).forEach(a => { const o = document.createElement('option'); o.value = a.email; o.textContent = '📌 ' + prenomAdmin(a.email); selR.appendChild(o); });
    selR.value = [...selR.options].some(o => o.value === avantR) ? avantR : '';
    const resp = selR.value, assigneDe = d => (assignations[d.id] || {}).assigne || '';
    const liste = demandes.filter(d => (!filtreType || d.type === filtreType) && (st === 'ouvertes' ? ouvertes(d) : !st || d.statut === st)
            && (!selA.value || (d.compte || d.email) === selA.value)
            && (!resp || (resp === 'moi' ? assigneDe(d) === moi : resp === '-' ? !assigneDe(d) : assigneDe(d) === resp))
            && (!q || q.split(/\s+/).every(m => sansAccents([d.sujet, d.message, d.email, d.agence, d.reponse].join(' ')).includes(m))))
        .sort((a, b) => (a.luAdmin - b.luAdmin) || ((b.urgence === 'haute') - (a.urgence === 'haute')) || String(b.maj || b.cree).localeCompare(String(a.maj || a.cree)));
    const ul = $('boite-liste');
    ul.innerHTML = '';
    if (!liste.length) { ul.innerHTML = '<li class="doc-vide">' + (demandes.length ? (q || selA.value ? 'Aucune demande ne correspond à cette recherche.' : 'Aucune demande dans ce classement.') : '📭 Aucune demande pour l\'instant.') + '</li>'; return; }
    liste.forEach(d => {
        const t = TYPES_DEMANDE[d.type] || TYPES_DEMANDE.contact, s2 = STATUTS_DEMANDE[d.statut] || STATUTS_DEMANDE.nouveau;
        const li = document.createElement('li');
        li.className = 'boite-item' + (d.luAdmin ? '' : ' non-lue');
        li.innerHTML = '<button type="button"><span class="boite-point" aria-hidden="true"></span><span class="dem-ico" aria-hidden="true">' + t.icone + '</span>'
            + '<span class="dem-titre"><strong>' + echapper(d.sujet || t.nom) + '</strong><small>' + echapper((d.agence || '') + ' · ' + d.email) + '</small></span>'
            + (d.urgence === 'haute' ? '<span class="pill pill-urgent">🔥 Urgent</span>' : '')
            + (assignations[d.id] ? '<span class="pill pill-assigne' + (assignations[d.id].assigne === moi ? ' moi' : '') + '" title="Responsable : ' + echapper(assignations[d.id].assigne) + '">📌 ' + echapper(prenomAdmin(assignations[d.id].assigne)) + '</span>' : '')
            + ((notesDemandes[d.id] || []).length ? '<span class="pill pill-note" title="Notes internes">🔒 ' + notesDemandes[d.id].length + '</span>' : '')
            + (d.dernierDe === 'agence' && d.statut !== 'resolu' ? '<span class="pill pill-nouveau" title="L\'agence a écrit en dernier">💬 À répondre</span>' : d.reponse ? '<span class="pill pill-repondu" title="Réponse envoyée">↩︎ Répondu</span>' : '')
            + '<span class="pill statut-' + echapper(d.statut || 'nouveau') + '">' + s2.icone + ' ' + s2.nom + '</span>'
            + '<small class="boite-date">' + dateHeure(d.cree) + '</small></button>';
        li.querySelector('button').setAttribute('aria-label', (d.luAdmin ? '' : 'Non lue : ') + t.court + ' de ' + (d.agence || d.email) + ' : ' + (d.sujet || ''));
        li.querySelector('button').addEventListener('click', () => ouvrirDemande(d));
        ul.appendChild(li);
    });
}
function ouvrirDemande(d) {
    demandeOuverte = d;
    const t = TYPES_DEMANDE[d.type] || TYPES_DEMANDE.contact;
    const agent = CATALOGUE.find(a => a.cle === d.agent);
    $('dlg-demande-titre').textContent = t.icone + ' ' + (d.sujet || t.nom);
    $('dlg-demande-meta').textContent = [t.nom, (d.agence || '') + ' (' + d.email + ')', 'le ' + dateHeure(d.cree), agent ? 'agent : ' + agent.nom : '', d.urgence === 'haute' ? '🔥 urgent' : ''].filter(Boolean).join(' · ');
    afficherTraces(d);
    const f = $('form-reponse');
    f.statut.value = d.statut || 'nouveau';
    f.prevenir.checked = true;
    remplirChoixReponses(d);
    afficherNotes(d);
    f.assigne.innerHTML = '<option value="">— Personne —</option>';
    admins().forEach(a => { const o = document.createElement('option'); o.value = a.email; o.textContent = prenomAdmin(a.email) + (a.email === moi ? ' (moi)' : '') + ' — ' + a.email; f.assigne.appendChild(o); });
    f.assigne.value = (assignations[d.id] || {}).assigne || '';
    $('dlg-prevenir-qui').textContent = d.email;
    $('dlg-demande').returnValue = '';
    $('dlg-demande').showModal();
    discussion().ouvrir(d);       // marque aussi la demande comme lue
    discussion().saisir();
    afficherBoite();
}
/* ---------- Discussion avec l'agence (dans la fenêtre de la demande) ---------- */
let chat = null;
function discussion() {
    return chat ||= creerDiscussion({
        cote: 'admin', fil: $('dlg-fil'), zone: $('form-reponse').reponse, bouton: $('dlg-chat-envoyer'), info: $('dlg-chat-info'),
        apresEnvoi: messageEnvoye,
        // L'agence vient d'écrire : une demande résolue est rouverte
        recu: d => { if (d.statut === 'resolu') { d.statut = 'en_cours'; $('form-reponse').statut.value = 'en_cours'; } chargerDemandes(); }
    });
}
const DELAI_EMAIL = 6000;         // le temps de voir si l'agence lit la réponse en direct
function messageEnvoye(d, texte, avant) {
    const f = $('form-reponse'), dire = (t, type) => { if (demandeOuverte && demandeOuverte.id === d.id) discussion().dire(t, type); else toast(t, type, 6000); };
    // Première réponse : « Reçue » est passée à « En cours »
    if (demandeOuverte === d && f.statut.value === (avant.statut || 'nouveau')) f.statut.value = d.statut;
    journaliserEtRecharger('demande_repondue', d.email, (d.sujet || '') + ' — « ' + texte.slice(0, 200) + ' »');
    if (d.statut !== avant.statut) journaliserEtRecharger('demande_statut', d.email, (d.sujet || '') + ' : ' + (STATUTS_DEMANDE[avant.statut] || {}).nom + ' → ' + (STATUTS_DEMANDE[d.statut] || {}).nom);
    chargerDemandes();
    if (!f.prevenir.checked) return;
    setTimeout(async () => {
        try {
            if (await luParAgence(d.id)) return;
            // Un e-mail est déjà parti pour un message précédent, toujours pas lu : pas de doublon
            if (emailsEnvoyes.has(d.id) && !avant.luAgence) return;
            emailsEnvoyes.add(d.id);
            await prevenirAgence(d.id);
            dire('✉️ ' + d.email + ' a été prévenu(e) par e-mail.');
            journaliserEtRecharger('demande_email', d.email, d.sujet || '');
        } catch (e) { emailsEnvoyes.delete(d.id); console.error(e); dire('Message envoyé, mais e-mail non parti : ' + e.message, 'err'); }
    }, DELAI_EMAIL);
}
const emailsEnvoyes = new Set();
/** Problème signalé : les dernières actions de l'agence, de la plus récente à la plus ancienne. */
function afficherTraces(d) {
    const traces = Array.isArray(d.traces) ? d.traces : [];
    $('dlg-traces').hidden = !traces.length;
    if (!traces.length) return;
    $('dlg-traces').open = true;
    $('dlg-traces-nb').textContent = traces.length;
    const PAGES = { espace: 'Espace', agent: 'Agent', statistiques: 'Statistiques', documents: 'Documents', demandes: 'Demandes', informations: 'Informations', connexion: 'Connexion' };
    const ol = $('dlg-traces-liste');
    ol.innerHTML = '';
    traces.slice().reverse().forEach(t => {
        const li = document.createElement('li');
        li.className = t.niveau || '';
        const d2 = new Date(t.t);
        li.innerHTML = '<time></time><span class="trace-page"></span><span class="trace-texte"></span>';
        li.querySelector('time').textContent = isNaN(d2) ? '' : d2.toLocaleDateString('fr-BE', { day: '2-digit', month: '2-digit' }) + ' ' + d2.toLocaleTimeString('fr-BE', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
        li.querySelector('.trace-page').textContent = PAGES[t.page] || t.page || '';
        li.querySelector('.trace-texte').textContent = t.texte || '';
        ol.appendChild(li);
    });
    $('dlg-traces-nav').textContent = d.navigateur ? 'Navigateur : ' + d.navigateur : '';
}
async function fermerDemande() {
    const d = demandeOuverte, rv = $('dlg-demande').returnValue;
    if (!d) return;
    // « Enregistrer » avec un message commencé : il part aussi
    const envoi = rv === 'ok' ? discussion().envoyer() : true;
    const f = $('form-reponse'), statutChoisi = f.statut.value, statutAvant = d.statut || 'nouveau', apresA = f.assigne.value, prevenir = f.prevenir.checked;
    const parti = await envoi;
    // Une autre demande a pu être ouverte pendant l'envoi
    if (demandeOuverte === d) { demandeOuverte = null; discussion().fermer(); }
    if (!parti) toast('Message non envoyé : il est conservé, rouvrez la demande pour réessayer.', 'err', 6000);
    try {
        if (rv === 'supprimer') {
            if (!confirm('Supprimer définitivement cette demande ? Elle disparaîtra aussi de l\'espace de l\'agence.')) return;
            await supprimerDemande(d.id);
            toast('Demande supprimée.');
            journaliserEtRecharger('demande_supprimee', d.email, (TYPES_DEMANDE[d.type] || {}).court + ' : ' + (d.sujet || ''));
        } else if (rv === 'ok') {
            // Statut laissé tel quel : on garde celui de la discussion (une première réponse le passe à « En cours »)
            const statut = statutChoisi === statutAvant ? d.statut || 'nouveau' : statutChoisi;
            const change = statut !== (d.statut || 'nouveau');
            if (change) await majDemande(d.id, { statut }, d);
            const avantA = (assignations[d.id] || {}).assigne || '';
            if (apresA !== avantA) {
                try { await assignerDemande(d.id, apresA); }
                catch (e) {
                    console.error(e);
                    toast('Statut enregistré, mais responsable refusé : ' + (e.code === 'permission-denied' ? 'ajoutez la règle Firestore « notesDemandes »' : e.message) + '.', 'err', 8000);
                    chargerDemandes();
                    return;
                }
                journaliserEtRecharger('demande_assignee', d.email, (d.sujet || '') + ' → ' + (apresA ? prenomAdmin(apresA) + ' (' + apresA + ')' : 'personne'));
                if (apresA && apresA !== moi) prevenirAssigne(d.id, apresA)
                    .then(() => toast('📌 ' + prenomAdmin(apresA) + ' a été prévenu(e) par e-mail.'))
                    .catch(e => { console.error(e); toast('Responsable enregistré, mais e-mail non envoyé : ' + e.message, 'err', 6000); });
            }
            if (change && prevenir) {
                toast('Demande mise à jour. ✉️ Envoi de l\'e-mail à ' + d.email + '…');
                prevenirAgence(d.id)
                    .then(() => { toast('✉️ ' + d.email + ' a été prévenu(e) par e-mail.'); journaliserEtRecharger('demande_email', d.email, d.sujet || ''); })
                    .catch(e => { console.error(e); toast('Demande enregistrée, mais e-mail non envoyé : ' + e.message, 'err', 6000); });
            } else if (parti) toast('Demande mise à jour.');
            if (change) journaliserEtRecharger('demande_statut', d.email, (d.sujet || '') + ' : ' + (STATUTS_DEMANDE[d.statut] || {}).nom + ' → ' + (STATUTS_DEMANDE[statut] || {}).nom);
        }
    } catch (e) { console.error(e); toast('Modification refusée' + (e.code ? ' (' + e.code + ')' : '') + '.', 'err', 6000); }
    chargerDemandes();
}

/* ---------- Notes internes et réponses types ---------- */
let notesDemandes = {}, assignations = {}, reponsesTypes = [], reponseEditee = null;
const admins = () => comptesCache.filter(c => c.role === 'admin' && c.actif !== false);
/** « goran@euphor-ia.be » → « Goran » */
const prenomAdmin = e => { const p = String(e || '').split('@')[0].split(/[._-]/)[0]; return p ? p[0].toUpperCase() + p.slice(1) : e; };
function afficherNotes(d) {
    const notes = notesDemandes[d.id] || [];
    $('notes-nb').textContent = notes.length ? '(' + notes.length + ')' : '';
    $('notes-internes').open = notes.length > 0;
    $('note-texte').value = '';
    const ul = $('notes-liste');
    ul.innerHTML = notes.length ? '' : '<li class="muted">Aucune note pour l\'instant.</li>';
    notes.forEach((n, i) => {
        const li = document.createElement('li');
        li.innerHTML = '<div class="note-texte"></div><small class="muted"></small> <button type="button" class="btn-lien">Supprimer</button>';
        li.querySelector('.note-texte').textContent = n.texte;
        li.querySelector('small').textContent = (n.qui || '') + ' · ' + dateHeure(n.quand);
        li.querySelector('button').addEventListener('click', async () => {
            if (!confirm('Supprimer cette note interne ?')) return;
            await sauverNotes(d, notes.filter((_, j) => j !== i));
        });
        ul.appendChild(li);
    });
}
async function sauverNotes(d, notes, ajout = '') {
    try {
        await enregistrerNotesDemande(d.id, notes);
        notesDemandes[d.id] = notes;
        afficherNotes(d);
        afficherBoite();
        if (ajout) journaliserEtRecharger('note_interne', d.email, (d.sujet || '') + ' — « ' + ajout.slice(0, 150) + ' »');
    } catch (e) { console.error(e); toast('Note refusée (règle Firestore « notesDemandes » ?).', 'err', 5000); }
}
async function ajouterNote() {
    const d = demandeOuverte, texte = $('note-texte').value.trim();
    if (!d || !texte) return;
    $('note-ajouter').disabled = true;
    await sauverNotes(d, [...(notesDemandes[d.id] || []), { texte, qui: moi, quand: new Date().toISOString() }], texte);
    $('note-ajouter').disabled = false;
}
const remplirVariables = (t, d) => String(t).replace(/\{agence\}/g, d.agence || '').replace(/\{sujet\}/g, d.sujet || '').replace(/\{date\}/g, d.cree ? new Date(d.cree).toLocaleDateString('fr-BE') : '');
function remplirChoixReponses(d) {
    const sel = $('rt-choix');
    sel.innerHTML = '<option value="">📋 Insérer une réponse type…</option>';
    const propres = reponsesTypes.filter(r => r.type === d.type), autres = reponsesTypes.filter(r => r.type !== d.type && !r.type), reste = reponsesTypes.filter(r => r.type && r.type !== d.type);
    [[propres, 'Pour ce type de demande'], [autres, 'Toutes les demandes'], [reste, 'Autres']].forEach(([l, nom]) => {
        if (!l.length) return;
        const g = document.createElement('optgroup');
        g.label = nom;
        l.forEach(r => { const o = document.createElement('option'); o.value = r.id; o.textContent = r.titre; g.appendChild(o); });
        sel.appendChild(g);
    });
    if (!reponsesTypes.length) sel.insertAdjacentHTML('beforeend', '<option value="" disabled>Aucune — « ⚙️ Gérer » pour en créer</option>');
}
function insererReponse() {
    const sel = $('rt-choix'), r = reponsesTypes.find(x => x.id === sel.value), d = demandeOuverte;
    sel.value = '';
    if (!r || !d) return;
    const ta = $('form-reponse').reponse, texte = remplirVariables(r.texte, d);
    if (ta.value.trim() && !confirm('Remplacer la réponse déjà écrite ?\n(Annuler = ajouter à la suite)')) ta.value = ta.value.replace(/\s+$/, '') + '\n\n' + texte;
    else ta.value = texte;
    ta.focus();
    discussion().ajuster();
}
async function chargerReponses() {
    try { reponsesTypes = await listerReponsesTypes(); } catch (e) { console.warn('Réponses types illisibles (règle « reponsesTypes » ?) :', e.message); reponsesTypes = []; }
    if (demandeOuverte) remplirChoixReponses(demandeOuverte);
    afficherListeReponses();
}
function afficherListeReponses() {
    const ul = $('rt-liste');
    ul.innerHTML = reponsesTypes.length ? '' : '<li class="muted">Aucune réponse type.</li>';
    $('rt-base').hidden = REPONSES_DE_BASE.every(b => reponsesTypes.some(r => r.titre === b.titre));
    const types = { probleme: '🛠️', modification: '✏️', contact: '💬' };
    reponsesTypes.forEach(r => {
        const li = document.createElement('li');
        li.innerHTML = '<span><strong></strong> <small class="muted"></small></span><span class="rt-actions"><button type="button" class="btn-lien">Modifier</button><button type="button" class="link-danger">Supprimer</button></span>';
        li.querySelector('strong').textContent = (types[r.type] ? types[r.type] + ' ' : '') + r.titre;
        li.querySelector('small').textContent = r.texte.replace(/\s+/g, ' ').slice(0, 90) + (r.texte.length > 90 ? '…' : '');
        const [m, s] = li.querySelectorAll('button');
        m.addEventListener('click', () => editerReponse(r));
        s.addEventListener('click', async () => {
            if (!confirm('Supprimer la réponse type « ' + r.titre + ' » ?')) return;
            try { await supprimerReponseType(r.id); journaliserEtRecharger('reponse_type', 'Supprimée : ' + r.titre); } catch (e) { console.error(e); toast('Suppression refusée.', 'err'); }
            chargerReponses();
        });
        ul.appendChild(li);
    });
}
function editerReponse(r = null, texte = '') {
    reponseEditee = r;
    const f = $('form-rt');
    f.titre.value = r ? r.titre : '';
    f.type.value = r ? r.type || '' : (demandeOuverte && texte ? demandeOuverte.type : '');
    f.texte.value = r ? r.texte : texte;
    $('rt-legende').textContent = r ? 'Modifier « ' + r.titre + ' »' : 'Nouvelle réponse type';
}
function ouvrirReponses(texte = '') {
    editerReponse(null, texte);
    afficherListeReponses();
    $('dlg-reponses').showModal();
    if (texte) setTimeout(() => $('form-rt').titre.focus(), 50);
}
function initReponses() {
    $('rt-choix').addEventListener('change', insererReponse);
    $('rt-gerer').addEventListener('click', () => ouvrirReponses());
    $('rt-sauver').addEventListener('click', () => {
        const d = demandeOuverte, t = $('form-reponse').reponse.value.trim();
        if (!t) { toast('Écrivez d\'abord une réponse.', 'err'); return; }
        // On remet les variables à la place du nom de l'agence et du sujet
        let modele = t;
        if (d && d.sujet) modele = modele.split(d.sujet).join('{sujet}');
        if (d && d.agence) modele = modele.split(d.agence).join('{agence}');
        ouvrirReponses(modele);
    });
    $('rt-nouveau').addEventListener('click', () => editerReponse());
    $('rt-base').addEventListener('click', async () => {
        try {
            for (const b of REPONSES_DE_BASE) if (!reponsesTypes.some(r => r.titre === b.titre)) await enregistrerReponseType(b);
            journaliserEtRecharger('reponse_type', 'Réponses de base ajoutées');
        } catch (e) { console.error(e); toast('Ajout refusé (règle Firestore « reponsesTypes » ?).', 'err', 5000); }
        chargerReponses();
    });
    $('form-rt').addEventListener('submit', async e => {
        e.preventDefault();
        const f = e.target;
        const r = { ...(reponseEditee ? { id: reponseEditee.id } : {}), titre: f.titre.value.trim(), type: f.type.value, texte: f.texte.value.trim() };
        try {
            await enregistrerReponseType(r);
            toast('Réponse type « ' + r.titre + ' » enregistrée.');
            journaliserEtRecharger('reponse_type', (reponseEditee ? 'Modifiée : ' : 'Ajoutée : ') + r.titre);
            editerReponse();
        } catch (err) { console.error(err); toast('Enregistrement refusé (règle Firestore « reponsesTypes » ?).', 'err', 5000); }
        chargerReponses();
    });
    $('note-ajouter').addEventListener('click', ajouterNote);
    $('note-texte').addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); ajouterNote(); } });
    chargerReponses();
}

/* ---------- Cloche : demandes non lues, mises à jour en direct ---------- */
let nonLuesConnues = null;
function initCloche() {
    const btn = $('cloche'), menu = $('cloche-menu');
    const ouvrir = o => { menu.hidden = !o; btn.setAttribute('aria-expanded', String(o)); };
    btn.addEventListener('click', e => { e.stopPropagation(); ouvrir(menu.hidden); });
    document.addEventListener('click', e => { if (!menu.hidden && !e.target.closest('.cloche-zone')) ouvrir(false); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && !menu.hidden) { ouvrir(false); btn.focus(); } });
    $('cloche-tout').addEventListener('click', () => {
        ouvrir(false);
        const bloc = document.querySelector('[data-bloc=boite]');
        if (bloc.classList.contains('replie')) bloc.querySelector('.bloc-replier').click();
        bloc.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    ecouterNonLues(liste => {
        const n = liste.length;
        $('cloche-nb').hidden = !n;
        $('cloche-nb').textContent = n > 99 ? '99+' : String(n);
        btn.classList.toggle('active', n > 0);
        btn.setAttribute('aria-label', n ? 'Notifications : ' + n + ' nouvelle' + (n > 1 ? 's demandes' : ' demande') : 'Notifications : aucune nouvelle demande');
        document.title = (n ? '(' + n + ') ' : '') + document.title.replace(/^\(\d+\+?\) /, '');
        // Nouvelle demande arrivée pendant que la page est ouverte : on secoue la cloche et on met la boîte à jour
        if (nonLuesConnues !== null && liste.some(d => !nonLuesConnues.has(d.id))) {
            const nv = liste.find(d => !nonLuesConnues.has(d.id));
            btn.classList.remove('sonne'); void btn.offsetWidth; btn.classList.add('sonne');
            // Déjà en train de lire cette discussion : pas d'annonce
            if (!(demandeOuverte && demandeOuverte.id === nv.id)) toast((nv.dernierDe ? '💬 Nouveau message de ' : '📥 Nouvelle demande de ') + (nv.agence || nv.email) + ' : ' + (nv.sujet || ''));
            chargerDemandes();
        }
        nonLuesConnues = new Set(liste.map(d => d.id));
        const ul = $('cloche-liste');
        ul.innerHTML = '';
        if (!n) { ul.innerHTML = '<li class="cloche-vide">Aucune nouvelle demande 🎉</li>'; return; }
        liste.slice(0, 8).forEach(d => {
            const t = TYPES_DEMANDE[d.type] || TYPES_DEMANDE.contact;
            const li = document.createElement('li');
            const b = document.createElement('button');
            b.type = 'button';
            b.innerHTML = '<span aria-hidden="true">' + t.icone + '</span><span><strong></strong><small></small></span>' + (d.urgence === 'haute' ? '<em>🔥</em>' : '');
            b.querySelector('strong').textContent = d.sujet || t.nom;
            b.querySelector('small').textContent = (d.agence || d.email) + (d.dernierDe ? ' · nouveau message' : '') + ' · ' + dateHeure(d.maj || d.cree);
            b.addEventListener('click', () => { ouvrir(false); ouvrirDemande(demandes.find(x => x.id === d.id) || d); });
            li.appendChild(b);
            ul.appendChild(li);
        });
        if (n > 8) { const li = document.createElement('li'); li.className = 'cloche-vide'; li.textContent = '+ ' + (n - 8) + ' autre(s)…'; ul.appendChild(li); }
    });
}

/* ---------- Suppression complète d'un compte (RGPD) ---------- */
let compteSuppr = null, donneesSuppr = null, suppressionEnCours = false;
async function ouvrirSuppression(c) {
    const membres = comptesCache.filter(m => m.rattache === c.email);
    if (membres.length) { toast('Supprimez d\'abord ses ' + membres.length + ' utilisateur(s) supplémentaire(s) : ' + membres.map(m => m.email).join(', ') + '.', 'err', 6000); return; }
    compteSuppr = c; donneesSuppr = null;
    const f = $('form-suppr');
    f.reset();
    $('suppr-ok').disabled = true;
    $('suppr-etat').textContent = '';
    $('suppr-pour').textContent = (c.agence || c.email) + ' — ' + c.email + (c.role === 'admin' ? ' · ⚠️ compte ADMIN' : '');
    f.confirmation.placeholder = c.email;
    $('suppr-resume').textContent = 'Inventaire des données…';
    $('dlg-suppr').showModal();
    try {
        donneesSuppr = await donneesCompte(c.email);
        const d = donneesSuppr, n = (x, mot) => x + ' ' + mot + (x > 1 ? 's' : '');
        $('suppr-resume').innerHTML = '<p>Seront supprimés :</p><ul>'
            + '<li>la fiche du compte (accès, contrat' + (c.formule ? ', formule ' + echapper(c.formule.nom) : '') + ', webhook)</li>'
            + '<li>' + n(d.historique.length, 'publication') + ' et brouillon(s) de l\'historique</li>'
            + '<li>' + n(d.documents.length, 'document') + ' (les fichiers sur Drive ne sont pas touchés)</li>'
            + (c.rattache ? '' : '<li>' + n(d.demandes.length, 'demande') + ' envoyée(s) à EuphorIA</li>')
            + '<li>ses réglages, traces de connexion et de double authentification</li>'
            + '<li>son utilisateur de connexion (Firebase Authentication)</li></ul>'
            + (c.rattache ? '<p class="muted">Utilisateur supplémentaire : l\'historique, les documents et les demandes appartiennent à l\'agence et sont conservés.</p>' : '')
            + '<p class="muted">Restent à effacer à la main si besoin : les lignes à son nom dans les Google Sheets de n8n (SITE, UGC Videos, EVENEMENTS_LOCAUX) et ses fichiers sur Drive.</p>';
    } catch (e) { console.error(e); $('suppr-resume').textContent = 'Inventaire impossible (' + e.message + '). La suppression reste possible.'; }
}
function exporterSuppression() {
    if (!donneesSuppr || !compteSuppr) return;
    const blob = new Blob([JSON.stringify(donneesSuppr, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'euphoria-donnees-' + compteSuppr.email.replace(/[^\w.-]+/g, '_') + '-' + new Date().toISOString().slice(0, 10) + '.json';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
async function confirmerSuppression(e) {
    e.preventDefault();
    const c = compteSuppr;
    if (!c || suppressionEnCours || $('form-suppr').confirmation.value.trim().toLowerCase() !== c.email) return;
    suppressionEnCours = true;
    $('suppr-ok').disabled = true;
    const etat = $('suppr-etat');
    try {
        const res = await supprimerCompteComplet(c.email, t => { etat.textContent = t; });
        const d = donneesSuppr;
        journaliserEtRecharger('compte_supprime', c.email, (c.agence || '') + (d ? ' · ' + d.historique.length + ' publication(s), ' + d.documents.length + ' document(s), ' + d.demandes.length + ' demande(s)' : '') + ' · connexion : ' + res.authentification);
        const auth = res.authentification === 'supprime' ? 'utilisateur de connexion supprimé'
            : res.authentification === 'absent' ? 'aucun utilisateur de connexion à supprimer'
            : res.authentification === 'simulation' ? 'connexion : simulation (aperçu)'
            : 'utilisateur de connexion à supprimer à la main dans Firebase → Authentication' + (res.erreurAuth ? ' (' + res.erreurAuth + ')' : '');
        toast('🗑️ Compte ' + c.email + ' supprimé · ' + auth + '.', res.authentification === 'manuel' ? 'err' : '', 7000);
        $('dlg-suppr').close();
    } catch (err) {
        console.error(err);
        etat.textContent = '❌ Suppression interrompue : ' + err.message + '. Vérifiez les règles Firestore puis réessayez.';
    }
    suppressionEnCours = false;
    afficher();
    chargerDemandes();
}

/* ---------- Plusieurs utilisateurs par agence ----------
   Un utilisateur supplémentaire = un compte avec « rattache » = e-mail du compte principal.
   Son contrat (agence, agents, formule, accès) est recopié depuis le compte principal à chaque changement. */
async function synchroniserMembres(emailPrincipal) {
    const tous = await listerComptes();
    const p = tous.find(c => c.email === emailPrincipal);
    if (!p) return 0;
    const membres = tous.filter(c => c.rattache === emailPrincipal);
    await Promise.all(membres.map(m => enregistrerCompte({ ...m, agence: p.agence, actif: p.actif !== false, suspenduLe: p.actif === false ? (p.suspenduLe || new Date().toISOString()) : undefined, agents: p.agents || {}, formule: p.formule || null })));
    return membres.length;
}
/** Fenêtre « Ajouter un compte » ; rattache = e-mail de l'agence pour ajouter directement un utilisateur. */
function ouvrirCompte({ rattache = '' } = {}) {
    const f = $('form-compte');
    f.reset();
    f.rattache.innerHTML = '<option value="">Nouvelle agence (compte principal)</option>';
    comptesCache.filter(c => c.role !== 'admin' && !c.rattache).forEach(c => {
        const o = document.createElement('option');
        o.value = c.email;
        o.textContent = 'Utilisateur de : ' + (c.agence || c.email) + ' — ' + c.email;
        f.rattache.appendChild(o);
    });
    f.rattache.value = rattache;
    f.inviter.checked = true;
    choisirRattache();
    $('dlg-compte').showModal();
    if (rattache) setTimeout(() => f.email.focus(), 50);
}
function choisirRattache() {
    const f = $('form-compte'), p = comptesCache.find(c => c.email === f.rattache.value);
    f.agence.readOnly = !!p;
    f.role.disabled = !!p;
    if (p) { f.agence.value = p.agence || ''; f.role.value = 'agence'; }
    $('compte-aide').textContent = p
        ? 'Cette personne aura sa propre connexion (et sa propre double authentification), mais partagera le contrat, l\'historique des publications, les documents et les demandes de ' + (p.agence || p.email) + '.'
        : 'Si l\'adresse existe déjà, son agence et son rôle sont mis à jour. Pour un nouveau compte, la fenêtre des agents du contrat s\'ouvre ensuite.';
}

/* ---------- Erreurs des agents ---------- */
let erreursAgents = [];
const NOMS_ETAPES = { presentation: 'Présentation', photos: 'Photos', video: 'Vidéo', sondage: 'Sondage', avis: 'Avis clients', evenement: 'Événement' };
async function chargerErreurs() {
    try { erreursAgents = await listerErreurs(30); }
    catch (e) { console.error(e); $('err-liste').innerHTML = '<li class="err">Erreurs illisibles : ajoutez la règle Firestore « erreurs ».</li>'; return; }
    afficherErreurs();
    if (comptesCache.length) afficherStats(comptesCache, activitesCache);
}
function filtreErreurs() {
    const f = $('err-filtre').value, ag = $('err-agence').value;
    return erreursAgents.filter(e => (f !== 'nonvues' || !e.vu) && (!ag || (e.compte || e.email) === ag));
}
function afficherErreurs() {
    const nonVues = erreursAgents.filter(e => !e.vu).length;
    $('err-nb').hidden = !nonVues;
    $('err-nb').textContent = nonVues + ' non vue' + (nonVues > 1 ? 's' : '');
    // Agences présentes
    const sel = $('err-agence'), avant = sel.value, ags = new Map();
    erreursAgents.forEach(e => { const k = e.compte || e.email; if (!ags.has(k)) ags.set(k, e.agence || k); });
    sel.innerHTML = '<option value="">Toutes les agences</option>' + [...ags].map(([k, n]) => '<option value="' + echapper(k) + '">' + echapper(n) + '</option>').join('');
    sel.value = ags.has(avant) ? avant : '';
    const liste = filtreErreurs();
    // Les messages les plus fréquents (30 jours)
    const freq = new Map();
    erreursAgents.forEach(e => { const m = String(e.message).replace(/^Erreur( de suivi)? : /, ''); freq.set(m, (freq.get(m) || 0) + 1); });
    const top = [...freq].sort((a, b) => b[1] - a[1]).filter(([, n]) => n > 1).slice(0, 3);
    $('err-frequentes').innerHTML = top.length ? '🔁 Les plus fréquentes (30 j) : ' + top.map(([m, n]) => '<strong>' + echapper(m) + '</strong> ×' + n).join(' · ') : '';
    const ul = $('err-liste');
    ul.innerHTML = '';
    if (!liste.length) { ul.innerHTML = '<li class="doc-vide">' + (erreursAgents.length ? '✅ Aucune erreur non vue.' : '✅ Aucune erreur d\'agent ces 30 derniers jours.') + '</li>'; return; }
    liste.forEach(e => {
        const li = document.createElement('li');
        li.className = 'err-item' + (e.vu ? ' vue' : '');
        const agentNom = (CATALOGUE.find(a => a.cle === e.agent) || { nom: e.agent || 'Agent' }).nom;
        // Dernières actions : liste attendue
        const traces = Array.isArray(e.traces) ? e.traces.filter(Boolean) : [];
        li.innerHTML = '<div class="err-tete"><span class="err-quand"></span><button type="button" class="lien-fiche"></button><small class="muted"></small><span class="err-actions"></span></div>'
            + '<div class="err-message"></div>'
            + (traces.length ? '<details><summary>🧭 Ses ' + traces.length + ' dernières actions</summary><ol class="traces-liste"></ol></details>' : '');
        li.querySelector('.err-quand').textContent = dateHeure(e.quand);
        const bf = li.querySelector('.lien-fiche'), c = comptesCache.find(x => x.email === (e.compte || e.email));
        bf.textContent = e.agence || e.compte || e.email;
        if (c) bf.addEventListener('click', () => ouvrirFiche(c)); else bf.disabled = true;
        const admin = (comptesCache.find(x => x.email === e.email) || {}).role === 'admin';
        li.querySelector('small').textContent = [agentNom, NOMS_ETAPES[e.etape] || e.etape, e.email !== e.compte ? e.email : '', admin ? '(test admin)' : ''].filter(Boolean).join(' · ');
        li.querySelector('.err-message').textContent = (e.code ? '[' + e.code + '] ' : '') + e.message;
        const ol = li.querySelector('.traces-liste');
        if (ol) traces.slice().reverse().forEach(t => { const x = document.createElement('li'); if (t.niveau === 'err') x.className = 'err'; x.textContent = new Date(t.t).toLocaleTimeString('fr-BE', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) + ' · ' + t.page + ' · ' + t.texte; ol.appendChild(x); });
        const acts = li.querySelector('.err-actions');
        if (!e.vu) {
            const b = document.createElement('button');
            b.type = 'button'; b.className = 'btn-small'; b.textContent = '✓ Vu';
            b.addEventListener('click', async () => { b.disabled = true; try { await marquerErreursVues([e.id]); e.vu = true; } catch (err) { console.error(err); if (err.code === 'not-found') { toast('Erreur déjà effacée de la base : liste mise à jour.'); chargerErreurs(); return; } toast('Refusé' + (err.code ? ' (' + err.code + ')' : '') + (err.code === 'permission-denied' ? ' : règle Firestore « erreurs » à mettre à jour.' : '.'), 'err', 8000); } afficherErreurs(); afficherStats(comptesCache, activitesCache); });
            acts.appendChild(b);
        }
        ul.appendChild(li);
    });
}
function initErreurs() {
    $('err-filtre').addEventListener('change', afficherErreurs);
    $('err-agence').addEventListener('change', afficherErreurs);
    $('err-actualiser').addEventListener('click', chargerErreurs);
    $('err-tout-vu').addEventListener('click', async () => {
        const ids = filtreErreurs().filter(e => !e.vu).map(e => e.id);
        if (!ids.length) return;
        try { await marquerErreursVues(ids); erreursAgents.forEach(e => { if (ids.includes(e.id)) e.vu = true; }); toast(ids.length + ' erreur(s) marquée(s) comme vue(s).'); }
        catch (err) { console.error(err); if (err.code === 'not-found') { toast('Erreur déjà effacée de la base : liste mise à jour.'); chargerErreurs(); return; } toast('Refusé' + (err.code ? ' (' + err.code + ')' : '') + (err.code === 'permission-denied' ? ' : règle Firestore « erreurs » à mettre à jour.' : '.'), 'err', 8000); }
        afficherErreurs(); afficherStats(comptesCache, activitesCache);
    });
    $('err-effacer').addEventListener('click', async () => {
        const ids = erreursAgents.filter(e => e.vu).map(e => e.id);
        if (!ids.length) { toast('Aucune erreur vue à effacer.'); return; }
        if (!confirm('Effacer définitivement ' + ids.length + ' erreur(s) déjà vue(s) ?')) return;
        try { await supprimerErreurs(ids); toast(ids.length + ' erreur(s) effacée(s).'); journaliserEtRecharger('erreurs_effacees', '', ids.length + ' erreur(s)'); }
        catch (err) { console.error(err); toast('Suppression refusée' + (err.code ? ' (' + err.code + ')' : '') + '.', 'err', 8000); }
        chargerErreurs();
    });
    chargerErreurs();
}

/* ---------- Paiements ---------- */
let paiements = [], paiementsCharges = false, paiementOuvert = null;
const ceMois = () => new Date().toISOString().slice(0, 7);
const aujourdhuiIso = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const enRetard = p => p.statut !== 'paye' && !!p.echeance && p.echeance < aujourdhuiIso();
const nbRetard = () => paiements.filter(enRetard).length;
const sommeRetard = () => paiements.filter(enRetard).reduce((s, p) => s + Number(p.montant || 0), 0);
const moisLisible = m => { const d = new Date(m + '-01T12:00:00'); return isNaN(d) ? m : d.toLocaleDateString('fr-BE', { month: 'long', year: 'numeric' }); };
async function chargerPaiements() {
    try { paiements = await listerPaiements(); paiementsCharges = true; }
    catch (e) { console.error(e); $('pai-liste').innerHTML = '<li class="err">Paiements illisibles : ajoutez la règle Firestore « paiements ».</li>'; return; }
    afficherPaiements();
    if (comptesCache.length) afficherStats(comptesCache, activitesCache);
}
function afficherPaiements() {
    const mois = $('pai-mois').value || ceMois(), st = $('pai-statut').value;
    const retards = paiements.filter(enRetard);
    $('pai-retard-nb').hidden = !retards.length;
    $('pai-retard-nb').textContent = retards.length + ' en retard';
    const duMois = paiements.filter(p => p.periode === mois);
    const somme = l => l.reduce((s, p) => s + Number(p.montant || 0), 0);
    const attendu = somme(duMois), recu = somme(duMois.filter(p => p.statut === 'paye'));
    $('pai-totaux').innerHTML = '<span><small>Attendu en ' + echapper(moisLisible(mois)) + '</small><strong>' + euros(attendu) + '</strong></span>'
        + '<span class="ok"><small>Reçu</small><strong>' + euros(recu) + '</strong></span>'
        + '<span><small>Reste à recevoir</small><strong>' + euros(attendu - recu) + '</strong></span>'
        + '<span class="' + (retards.length ? 'danger' : '') + '"><small>En retard (tous les mois)</small><strong>' + euros(somme(retards)) + '</strong></span>';
    const liste = (st === 'retard' ? retards : duMois.filter(p => !st || (st === 'paye' ? p.statut === 'paye' : p.statut !== 'paye')))
        .sort((a, b) => (enRetard(b) - enRetard(a)) || ((a.statut === 'paye') - (b.statut === 'paye')) || String(a.echeance).localeCompare(String(b.echeance)) || String(a.agence).localeCompare(String(b.agence), 'fr'));
    const ul = $('pai-liste');
    ul.innerHTML = '';
    if (!liste.length) {
        ul.innerHTML = '<li class="doc-vide">' + (st === 'retard' ? '✅ Aucun paiement en retard.' : duMois.length ? 'Aucun paiement avec ce statut.' : 'Aucun paiement pour ' + echapper(moisLisible(mois)) + '. Utilisez « ⚡ Créer les paiements du mois ».') + '</li>';
        return;
    }
    liste.forEach(p => {
        const retard = enRetard(p), paye = p.statut === 'paye';
        const li = document.createElement('li');
        li.className = 'pai-item' + (paye ? ' paye' : retard ? ' retard' : '');
        li.innerHTML = '<span class="pai-quoi"><button type="button" class="lien-fiche"></button><small class="muted"></small></span>'
            + '<strong class="pai-montant"></strong><span class="pill"></span><span class="pai-actions"></span>';
        const bf = li.querySelector('.lien-fiche');
        bf.textContent = p.agence || p.compte;
        const c = comptesCache.find(x => x.email === p.compte);
        if (c) bf.addEventListener('click', () => ouvrirFiche(c)); else bf.disabled = true;
        li.querySelector('small').textContent = (p.libelle || '') + (st === 'retard' ? ' · ' + moisLisible(p.periode) : '') + ' · échéance ' + dateFr(p.echeance) + (p.communication ? ' · ' + p.communication : '');
        li.querySelector('.pai-montant').textContent = euros(p.montant);
        const pill = li.querySelector('.pill');
        pill.className = 'pill ' + (paye ? 'pill-ok' : retard ? 'pill-urgent' : 'pill-attente');
        pill.textContent = paye ? '✅ Payé le ' + dateFr(p.payeLe) : retard ? '⚠️ En retard de ' + Math.round((new Date(aujourdhuiIso()) - new Date(p.echeance)) / 864e5) + ' j' : '🕓 À payer';
        const acts = li.querySelector('.pai-actions');
        if (!paye) {
            const b = document.createElement('button');
            b.type = 'button'; b.className = 'btn-small'; b.textContent = '✅ Reçu';
            b.title = 'Marquer comme payé aujourd\'hui (virement)';
            b.addEventListener('click', () => marquerPaye(p, b));
            acts.appendChild(b);
        }
        const m = document.createElement('button');
        m.type = 'button'; m.className = 'btn-lien'; m.textContent = 'Modifier';
        m.addEventListener('click', () => ouvrirPaiement(p));
        acts.appendChild(m);
        ul.appendChild(li);
    });
}
async function marquerPaye(p, b) {
    b.disabled = true;
    try {
        await enregistrerPaiement({ id: p.id, statut: 'paye', payeLe: aujourdhuiIso(), mode: p.mode || 'virement' });
        toast(euros(p.montant) + ' reçus de ' + (p.agence || p.compte) + '.');
        journaliserEtRecharger('paiement_paye', p.compte, (p.libelle || '') + ' · ' + moisLisible(p.periode) + ' · ' + euros(p.montant));
    } catch (e) { console.error(e); toast('Enregistrement refusé.', 'err'); }
    chargerPaiements();
}
/** Un paiement « à payer » pour chaque agence active avec une formule payante, s'il n'existe pas déjà pour ce mois. */
async function genererPaiements() {
    const mois = $('pai-mois').value || ceMois();
    const agences = comptesCache.filter(c => c.role !== 'admin' && !c.rattache && c.actif !== false && c.formule && Number(c.formule.prix) > 0
        && (!c.formule.debut || c.formule.debut.slice(0, 7) <= mois));
    const nouvelles = agences.filter(c => !paiements.some(p => p.compte === c.email && p.periode === mois && p.type === 'abonnement'));
    if (!nouvelles.length) { toast(agences.length ? 'Les paiements de ' + moisLisible(mois) + ' existent déjà.' : 'Aucune agence active avec une formule payante.'); return; }
    if (!confirm('Créer ' + nouvelles.length + ' paiement(s) « à payer » pour ' + moisLisible(mois) + ' ?\n\n' + nouvelles.map(c => '• ' + (c.agence || c.email) + ' — ' + c.formule.nom + ' · ' + euros(c.formule.prix)).join('\n') + '\n\nÉchéance : le 10 du mois.')) return;
    const b = $('pai-generer'); b.disabled = true;
    try {
        for (const c of nouvelles) {
            await enregistrerPaiement({ compte: c.email, agence: c.agence || '', type: 'abonnement', libelle: 'Abonnement ' + c.formule.nom, periode: mois,
                montant: Number(c.formule.prix), echeance: mois + '-10', statut: 'a_payer', communication: communicationStructuree(), note: '' });
        }
        toast(nouvelles.length + ' paiement(s) créé(s) pour ' + moisLisible(mois) + '.');
        journaliserEtRecharger('paiement_cree', moisLisible(mois), nouvelles.length + ' abonnement(s) · ' + euros(nouvelles.reduce((s, c) => s + Number(c.formule.prix), 0)));
    } catch (e) { console.error(e); toast('Création refusée (règle Firestore « paiements » ?).', 'err', 5000); }
    b.disabled = false;
    chargerPaiements();
}
function ouvrirPaiement(p = null, compte = null) {
    paiementOuvert = p;
    const f = $('form-paiement');
    f.reset();
    f.compte.innerHTML = '';
    comptesCache.filter(c => c.role !== 'admin' && !c.rattache).forEach(c => { const o = document.createElement('option'); o.value = c.email; o.textContent = (c.agence || c.email) + ' — ' + c.email; f.compte.appendChild(o); });
    $('dlg-paiement-titre').textContent = p ? '💶 Modifier le paiement' : '💶 Nouveau paiement à recevoir';
    $('pai-supprimer').hidden = !p;
    const c0 = comptesCache.find(c => c.email === ((p && p.compte) || compte)) || comptesCache.find(c => c.email === f.compte.value);
    const mois = $('pai-mois').value || ceMois();
    const v = p || { compte: c0 && c0.email, libelle: c0 && c0.formule ? 'Abonnement ' + c0.formule.nom : '', periode: mois, montant: c0 && c0.formule ? c0.formule.prix : '',
        echeance: mois + '-10', communication: communicationStructuree(), statut: 'a_payer' };
    if (p && !comptesCache.some(c => c.email === p.compte)) { const o = document.createElement('option'); o.value = p.compte; o.textContent = (p.agence || p.compte) + ' (compte supprimé)'; f.compte.appendChild(o); }
    f.compte.value = v.compte || '';
    f.compte.disabled = !!p;
    ['libelle', 'periode', 'montant', 'echeance', 'communication', 'note', 'payeLe'].forEach(k => { f[k].value = v[k] ?? ''; });
    f.paye.checked = v.statut === 'paye';
    f.mode.value = v.mode || 'virement';
    majEncaisse();
    $('dlg-paiement').showModal();
}
function majEncaisse() {
    const f = $('form-paiement');
    f.payeLe.disabled = f.mode.disabled = !f.paye.checked;
    if (f.paye.checked && !f.payeLe.value) f.payeLe.value = aujourdhuiIso();
}
async function enregistrerPaiementDialogue(e) {
    e.preventDefault();
    const f = e.target, c = comptesCache.find(x => x.email === f.compte.value);
    const p = { compte: f.compte.value, agence: c ? c.agence || '' : (paiementOuvert || {}).agence || '', libelle: f.libelle.value.trim(), periode: f.periode.value,
        montant: Math.round(Number(f.montant.value) * 100) / 100, echeance: f.echeance.value, communication: f.communication.value.trim(), note: f.note.value.trim(),
        statut: f.paye.checked ? 'paye' : 'a_payer', payeLe: f.paye.checked ? f.payeLe.value || aujourdhuiIso() : '', mode: f.paye.checked ? f.mode.value : '' };
    if (paiementOuvert) p.id = paiementOuvert.id; else p.type = 'ponctuel';
    try {
        await enregistrerPaiement(p);
        const devientPaye = p.statut === 'paye' && (!paiementOuvert || paiementOuvert.statut !== 'paye');
        journaliserEtRecharger(devientPaye ? 'paiement_paye' : paiementOuvert ? 'paiement_modifie' : 'paiement_cree', p.compte, p.libelle + ' · ' + moisLisible(p.periode) + ' · ' + euros(p.montant));
        toast('Paiement enregistré.');
        $('dlg-paiement').close();
    } catch (err) { console.error(err); toast('Enregistrement refusé (règle Firestore « paiements » ?).', 'err', 5000); }
    chargerPaiements();
}
function montrerRetards() {
    $('pai-statut').value = 'retard';
    afficherPaiements();
    const b = $('paiements');
    if (b.classList.contains('replie')) b.querySelector('.bloc-replier').click();
    b.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function initPaiements() {
    $('pai-mois').value = ceMois();
    $('pai-mois').addEventListener('change', () => { if ($('pai-statut').value === 'retard') $('pai-statut').value = ''; afficherPaiements(); });
    $('pai-statut').addEventListener('change', afficherPaiements);
    $('pai-generer').addEventListener('click', genererPaiements);
    $('pai-ajouter').addEventListener('click', () => ouvrirPaiement());
    $('form-paiement').addEventListener('submit', enregistrerPaiementDialogue);
    $('form-paiement').paye.addEventListener('change', majEncaisse);
    $('form-paiement').compte.addEventListener('change', () => {
        const f = $('form-paiement'), c = comptesCache.find(x => x.email === f.compte.value);
        if (c && c.formule) { f.libelle.value = 'Abonnement ' + c.formule.nom; f.montant.value = c.formule.prix; }
    });
    $('pai-supprimer').addEventListener('click', async () => {
        const p = paiementOuvert;
        if (!p || !confirm('Supprimer ce paiement (' + (p.agence || p.compte) + ' · ' + euros(p.montant) + ') ?')) return;
        try { await supprimerPaiement(p.id); journaliserEtRecharger('paiement_supprime', p.compte, (p.libelle || '') + ' · ' + moisLisible(p.periode) + ' · ' + euros(p.montant)); toast('Paiement supprimé.'); $('dlg-paiement').close(); }
        catch (e) { console.error(e); toast('Suppression refusée.', 'err'); }
        chargerPaiements();
    });
    chargerPaiements();
}

/* ---------- Échéances des contrats et rappels automatiques ---------- */
let configNotif = {};
function joursAvant(fin) {
    const t = new Date(); t.setHours(0, 0, 0, 0);
    return Math.round((new Date(fin + 'T00:00:00') - t) / 864e5);
}
function ajouterMois(iso, n) {
    const d = new Date(iso + 'T12:00:00');
    d.setMonth(d.getMonth() + n);
    return d.toISOString().slice(0, 10);
}
function afficherEcheances() {
    const lignes = [];
    comptesCache.filter(c => c.role !== 'admin' && !c.rattache && c.actif !== false).forEach(c => {
        CATALOGUE.forEach(a => {
            const ag = (c.agents || {})[a.cle];
            if (!ag || !ag.actif || !ag.fin) return;
            const j = joursAvant(ag.fin);
            if (j <= 60) lignes.push({ c, a, fin: ag.fin, j });
        });
    });
    lignes.sort((x, y) => x.j - y.j);
    const ul = $('ech-liste');
    ul.innerHTML = '';
    const urgentes = lignes.filter(l => l.j <= 30).length;
    $('ech-nb').textContent = lignes.length ? '· ' + lignes.length + ' sous 60 j' + (urgentes ? ' dont ' + urgentes + ' sous 30 j' : '') : '';
    if (!lignes.length) { ul.innerHTML = '<li class="doc-vide">✅ Aucun contrat ne se termine dans les 60 prochains jours.</li>'; return; }
    lignes.forEach(l => {
        const li = document.createElement('li');
        li.className = 'ech-item ' + (l.j < 0 ? 'expire' : l.j <= 7 ? 'urgent' : l.j <= 30 ? 'bientot' : '');
        const etat = l.j < 0 ? 'Expiré depuis ' + (-l.j) + ' j' : l.j === 0 ? 'Dernier jour' : 'Dans ' + l.j + ' j';
        li.innerHTML = '<span class="ech-jours"></span><span class="ech-quoi"><button type="button" class="lien-fiche"></button><small class="muted"></small></span><span class="ech-actions"></span>';
        li.querySelector('.ech-jours').textContent = etat;
        li.querySelector('button').textContent = l.c.agence || l.c.email;
        li.querySelector('button').addEventListener('click', () => ouvrirFiche(l.c));
        li.querySelector('small').textContent = l.a.icone + ' ' + l.a.nom + ' · fin le ' + dateFr(l.fin);
        const acts = li.querySelector('.ech-actions');
        [[12, '⏩ +1 an'], [1, '+1 mois']].forEach(([n, lib]) => {
            const b = document.createElement('button');
            b.type = 'button'; b.className = n === 12 ? 'btn-small' : 'btn-lien'; b.textContent = lib;
            b.addEventListener('click', () => prolonger(l, n, b));
            acts.appendChild(b);
        });
        const g = document.createElement('button');
        g.type = 'button'; g.className = 'btn-lien'; g.textContent = 'Gérer';
        g.addEventListener('click', () => ouvrirAgents(l.c));
        acts.appendChild(g);
        ul.appendChild(li);
    });
}
/** Prolonge un agent de n mois, à partir de la date de fin (ou d'aujourd'hui si elle est dépassée). */
async function prolonger(l, n, bouton) {
    const depart = l.j < 0 ? new Date().toISOString().slice(0, 10) : l.fin;
    const nouvelle = ajouterMois(depart, n);
    if (!confirm('Prolonger « ' + l.a.nom + ' » pour ' + (l.c.agence || l.c.email) + ' ?\nFin actuelle : ' + dateFr(l.fin) + '\nNouvelle fin : ' + dateFr(nouvelle))) return;
    bouton.disabled = true;
    try {
        const agents = JSON.parse(JSON.stringify(l.c.agents || {}));
        agents[l.a.cle] = { ...agents[l.a.cle], actif: true, fin: nouvelle };
        await enregistrerCompte({ ...l.c, agents });
        await synchroniserMembres(l.c.email);
        toast(l.a.nom + ' prolongé jusqu\'au ' + dateFr(nouvelle) + '.');
        journaliserEtRecharger('prolongation', l.c.email, l.a.nom + ' : ' + dateFr(l.fin) + ' → ' + dateFr(nouvelle));
    } catch (e) { console.error(e); toast('Prolongation refusée.', 'err'); }
    afficher();
}
const PALIERS_DEFAUT = [30, 7, 0];
function texteRappels() {
    const r = configNotif.rappels || {};
    const paliers = (r.paliers && r.paliers.length ? r.paliers : PALIERS_DEFAUT).slice().sort((a, b) => b - a)
        .map(p => p === 0 ? 'dernier jour' : p === 1 ? 'veille' : 'J-' + p).join(', ');
    return r.actif === false ? '⏸️ Rappels automatiques désactivés.' : '📧 Rappels automatiques : ' + paliers + (r.agences ? ' · agences prévenues' : ' · admin seulement');
}
async function afficherEtatRappels() {
    const el = $('rappels-etat');
    let txt = texteRappels();
    try {
        const e = await etatRappels();
        if (e.passage) {
            const h = (Date.now() - Date.parse(e.passage)) / 36e5;
            txt += ' · dernière vérification ' + new Date(e.passage).toLocaleString('fr-BE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
            el.classList.toggle('alerte', h > 36 && (configNotif.rappels || {}).actif !== false);
            if (h > 36 && (configNotif.rappels || {}).actif !== false) txt += ' ⚠️ (plus d\'un jour : le déclencheur est-il installé ?)';
        } else {
            txt += ' · ⚠️ jamais vérifié : lancez « installerRappels » une fois dans Apps Script.';
            el.classList.add('alerte');
        }
    } catch (e) { console.warn(e); }
    el.textContent = txt;
}
function ouvrirRappels() {
    const f = $('form-rappels'), r = configNotif.rappels || {};
    const paliers = r.paliers && r.paliers.length ? r.paliers.map(Number) : PALIERS_DEFAUT;
    f.actif.checked = r.actif !== false;
    f.agences.checked = !!r.agences;
    f.querySelectorAll('[name=palier]').forEach(c => { c.checked = paliers.includes(Number(c.value)); });
    $('rappels-adresse').textContent = configNotif.emailAdmin || 'non réglée — voir 📧 dans la boîte de réception';
    $('dlg-rappels').showModal();
}
function initEcheances() {
    $('rappels-ouvrir').addEventListener('click', ouvrirRappels);
    $('form-rappels').addEventListener('submit', async e => {
        e.preventDefault();
        const f = e.target;
        const paliers = [...f.querySelectorAll('[name=palier]:checked')].map(c => Number(c.value));
        if (f.actif.checked && !paliers.length) { toast('Cochez au moins un palier.', 'err'); return; }
        const rappels = { actif: f.actif.checked, paliers, agences: f.agences.checked };
        try {
            await enregistrerConfig({ rappels });
            configNotif.rappels = rappels;
            journaliserEtRecharger('rappels', '', texteRappels());
            toast('Rappels enregistrés.');
            $('dlg-rappels').close();
            afficherEtatRappels();
        } catch (err) { console.error(err); toast('Enregistrement refusé.', 'err'); }
    });
    $('rappels-tester').addEventListener('click', async e => {
        const b = e.target;
        b.disabled = true; b.textContent = '⏳ Vérification…';
        try {
            const r = await lancerRappels();
            toast(r.envoyes ? r.envoyes + ' rappel(s) envoyé(s)' + (r.agences ? ', dont ' + r.agences + ' aux agences' : '') + '.' : 'Aucun nouveau rappel à envoyer aujourd\'hui (' + r.prochains + ' échéance(s) sous 60 j).', '', 5000);
            afficherEtatRappels();
        } catch (err) { console.error(err); toast('Vérification impossible : ' + err.message, 'err', 6000); }
        b.disabled = false; b.textContent = '▶ Vérifier maintenant';
    });
}

/* ---------- Invitations par e-mail ---------- */
async function envoyerInvitation(c, message = '') {
    toast('✉️ Envoi de l\'invitation à ' + c.email + '…', '', 2000);
    try {
        const info = await inviterCompte(c.email, message);
        c.invitation = info;
        const cache = comptesCache.find(x => x.email === c.email);
        if (cache) cache.invitation = info;
        toast('✉️ Invitation envoyée à ' + c.email + '.');
        journaliserEtRecharger('invitation', c.email, message ? 'Avec un mot personnel' : '');
        return true;
    } catch (e) { console.error(e); toast('Invitation non envoyée : ' + e.message, 'err', 6000); return false; }
}
/** Lien « Envoyer / Renvoyer l'invitation » (comptes jamais connectés). */
function boutonInvitation(c) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn-lien btn-invit';
    const maj = () => {
        const inv = (comptesCache.find(x => x.email === c.email) || c).invitation;
        b.textContent = inv ? '✉️ Renvoyer l\'invitation' : '✉️ Inviter';   // libellé court (la date est dans l'infobulle) : le tableau ne déborde pas
        b.title = inv ? 'Dernière invitation : ' + new Date(inv.envoyeeLe).toLocaleString('fr-BE') + ' par ' + inv.par : 'Envoyer le lien de connexion et les étapes à ' + c.email;
    };
    maj();
    b.addEventListener('click', async () => {
        if (c.actif === false) { toast('Accès suspendu : réactivez le compte avant de l\'inviter.', 'err'); return; }
        const inv = (comptesCache.find(x => x.email === c.email) || c).invitation;
        if (inv && !confirm('Renvoyer l\'invitation à ' + c.email + ' ?\nDernier envoi : ' + new Date(inv.envoyeeLe).toLocaleString('fr-BE'))) return;
        b.disabled = true;
        await envoyerInvitation(c);
        b.disabled = false;
        maj();
    });
    return b;
}

/* ---------- Fiche agence : tout sur une agence au même endroit ---------- */
let compteFiche = null;
/** Coordonnées remplies par l'agence : affichées, jamais modifiables ici. */
function afficherCoordonnees(c, infos, fiche) {
    const dl = $('fiche-coord'), maj = $('fiche-coord-maj');
    $('fiche-bloc-coord').hidden = c.role === 'admin';
    dl.replaceChildren();
    if (infos === undefined) { maj.textContent = 'Informations indisponibles pour le moment.'; return; }
    // L'agence n'a encore rien rempli : on montre ce qu'un admin avait noté auparavant
    const v = infos || fiche || {};
    [['contact', 'Personne de contact'], ['telephone', 'Téléphone'], ['adresse', 'Adresse'], ['tva', 'N° d\'entreprise / TVA'], ['site', 'Site web']].forEach(([k, nom]) => {
        const dt = document.createElement('dt'), dd = document.createElement('dd'), texte = String(v[k] || '');
        const lien = k === 'telephone' && texte ? 'tel:' + texte.replace(/[^\d+]/g, '') : k === 'site' && /^https?:\/\//i.test(texte) ? texte : '';
        dt.textContent = nom;
        if (lien) {
            const a = document.createElement('a');
            a.href = lien;
            a.textContent = texte;
            if (k === 'site') { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
            dd.append(a);
        } else dd.textContent = texte || '—';
        dl.append(dt, dd);
    });
    maj.textContent = infos ? 'Rempli par ' + (infos.majPar || 'l\'agence') + ' le ' + new Date(infos.maj).toLocaleString('fr-BE') + '.'
        : 'L\'agence n\'a pas encore rempli ses informations.' + (['contact', 'telephone', 'adresse', 'tva', 'site'].some(k => v[k]) ? ' Ci-dessus : les anciennes coordonnées notées par EuphorIA.' : '');
}
function carteFiche(titre, lignes) {
    return '<div class="fiche-carte"><h4>' + titre + '</h4>' + lignes.filter(Boolean).map(l => '<div>' + l + '</div>').join('') + '</div>';
}
async function ouvrirFiche(c) {
    if (c.rattache) c = comptesCache.find(p => p.email === c.rattache) || c;
    compteFiche = c;
    const f = $('form-fiche');
    f.reset();
    $('fiche-titre').textContent = '🗂️ ' + (c.agence || c.email);
    $('fiche-email').textContent = c.email;
    $('fiche-ecrire').href = 'mailto:' + c.email;
    $('fiche-publications').href = 'publications.html?agence=' + encodeURIComponent(c.email) + (APERCU ? '&apercu=admin' : '');
    $('fiche-publications').hidden = c.role === 'admin';
    $('fiche-voir').href = 'espace.html?vue=' + encodeURIComponent(c.email) + (APERCU ? '&apercu=admin' : '');
    $('fiche-voir').hidden = c.email === moi;
    $('fiche-docs').hidden = c.role === 'admin';
    $('fiche-agents').hidden = c.role === 'admin';
    $('fiche-maj').textContent = '';
    $('fiche-resume').innerHTML = '<p class="muted">Chargement…</p>';
    $('fiche-bloc-coord').hidden = true;
    $('fiche-demandes').innerHTML = '';
    $('fiche-documents').innerHTML = '';
    $('dlg-fiche').showModal();

    const a = activitesCache[c.email] || {};
    const pills = [
        '<span class="pill ' + (c.role === 'admin' ? 'pill-admin' : 'pill-agence') + '">' + (c.role === 'admin' ? 'Admin' : 'Agence') + '</span>',
        '<span class="pill ' + (c.actif === false ? 'pill-attente' : 'pill-ok') + '">' + (c.actif === false ? '⛔ Accès suspendu' : '✅ Accès actif') + '</span>',
        '<span class="pill ' + (a.doubleAuth ? 'pill-ok' : 'pill-attente') + '">' + (a.doubleAuth ? '🔐 2FA active' : '⏳ 2FA à configurer') + '</span>'];
    $('fiche-pills').innerHTML = pills.join(' ');

    const [fiche, coord, hist, docs] = await Promise.all([
        lireFiche(c.email).catch(e => { console.warn(e); return null; }),
        c.role === 'admin' ? null : lireCoordonnees(c.email).catch(e => { console.warn(e); return undefined; }),
        historiquePeriode(30, c.email, true).catch(() => null),
        c.role === 'admin' ? [] : listerDocuments(c.email).catch(() => null)]);
    if (compteFiche !== c) return;   // une autre fiche a été ouverte entre-temps
    if (fiche === null) toast('Fiche illisible : ajoutez la règle Firestore « fiches ».', 'err', 5000);
    f.notes.value = (fiche || {}).notes || '';
    if (coord !== undefined) coordonneesCache[c.email] = coord;
    afficherCoordonnees(c, coord, fiche);
    if (fiche && fiche.maj) $('fiche-maj').textContent = 'Notes modifiées le ' + new Date(fiche.maj).toLocaleString('fr-BE') + ' par ' + fiche.majPar;

    // Résumé
    const agents = Object.entries(c.agents || {}).filter(([, v]) => v && v.actif);
    const nomAgent = k => echapper((CATALOGUE.find(x => x.cle === k) || { nom: k }).nom);
    const contrat = c.role === 'admin' ? ['Compte administrateur'] : [
        c.formule ? '<strong>' + echapper(c.formule.nom) + '</strong> · ' + euros(c.formule.prix) + '/mois' : '<strong>Contrat personnalisé</strong>',
        c.formule && c.formule.debut ? 'Depuis le ' + new Date(c.formule.debut).toLocaleDateString('fr-BE') : '',
        agents.length ? agents.map(([k, v]) => nomAgent(k) + (v.fin ? (new Date(v.fin + 'T23:59:59') < new Date() ? ' <small class="fiche-expire">⚠️ expiré le ' : ' <small class="muted">jusqu\'au ') + new Date(v.fin).toLocaleDateString('fr-BE') + '</small>' : ' <small class="muted">sans fin</small>')).join('<br>') : '<span class="muted">Aucun agent actif</span>'];
    const activite = [
        '🕒 Dernière connexion : <strong>' + depuis(a.derniereConnexion) + '</strong>',
        Number(a.nbConnexions) > 0 ? Number(a.nbConnexions) + ' connexion(s) au total' : '',
        a.publications != null ? a.publications + ' publication(s) · ' + a.brouillons + ' brouillon(s) au total' : ''];
    let pub = ['<span class="muted">Indisponible</span>'];
    if (hist) {
        const n = s => hist.filter(h => h.statut === s).length;
        pub = ['<strong>' + n('publie') + '</strong> publiée(s) · ' + n('programme') + ' programmée(s)', n('brouillon') + ' brouillon(s) · ' + n('rejete') + ' refusée(s)'];
    }
    // Utilisateurs de l'agence
    const membres = comptesCache.filter(m => m.rattache === c.email);
    const uu = $('fiche-utilisateurs');
    uu.innerHTML = '';
    [c, ...membres].forEach(u => {
        const au = activitesCache[u.email] || {};
        const li = document.createElement('li');
        li.innerHTML = '<span><strong></strong> <small class="muted"></small></span><small></small>';
        li.querySelector('strong').textContent = u.email;
        li.querySelector('small.muted').textContent = u === c ? 'compte principal' : 'utilisateur supplémentaire' + (u.actif === false ? ' · suspendu' : '');
        li.lastChild.textContent = '🕒 ' + depuis(au.derniereConnexion) + ' · ' + (au.doubleAuth ? '🔐 2FA' : '⏳ 2FA à configurer');
        if (!au.derniereConnexion && u.email !== moi) li.appendChild(boutonInvitation(u));
        if (u !== c) {
            const r = document.createElement('button');
            r.type = 'button'; r.className = 'link-danger'; r.textContent = 'Retirer';
            r.setAttribute('aria-label', 'Retirer ' + u.email + ' de l\'agence');
            r.addEventListener('click', () => { $('dlg-fiche').close(); ouvrirSuppression(u); });
            li.appendChild(r);
        }
        uu.appendChild(li);
    });
    $('fiche-bloc-utilisateurs').hidden = c.role === 'admin';

    const emailsAgence = new Set([c.email, ...membres.map(m => m.email)]);
    const sesDemandes = demandes.filter(d => d.compte === c.email || emailsAgence.has(d.email));
    const ouvertes = sesDemandes.filter(d => d.statut !== 'resolu');
    const dem = [ '<strong>' + ouvertes.length + '</strong> en cours · ' + sesDemandes.length + ' au total'];
    const sesPaiements = paiements.filter(p => p.compte === c.email);
    const ouvertsP = sesPaiements.filter(p => p.statut !== 'paye'), retardP = ouvertsP.filter(enRetard);
    const dernierP = sesPaiements.filter(p => p.statut === 'paye').sort((a, b) => String(b.payeLe).localeCompare(String(a.payeLe)))[0];
    const pai = sesPaiements.length ? [
        ouvertsP.length ? '<strong>' + euros(ouvertsP.reduce((s, p) => s + Number(p.montant || 0), 0)) + '</strong> à recevoir' : '✅ Tout est payé',
        retardP.length ? '<span class="fiche-expire">⚠️ ' + retardP.length + ' en retard (' + euros(retardP.reduce((s, p) => s + Number(p.montant || 0), 0)) + ')</span>' : '',
        dernierP ? 'Dernier reçu le ' + dateFr(dernierP.payeLe) : ''] : ['<span class="muted">Aucun paiement suivi</span>'];
    $('fiche-resume').innerHTML = carteFiche('📦 Contrat', contrat) + carteFiche('📈 Activité', activite) + carteFiche('📝 Publications (30 j)', pub) + carteFiche('💬 Demandes', dem)
        + (c.role === 'admin' ? '' : carteFiche('💶 Paiements', pai));

    // Dernières demandes
    const ul = $('fiche-demandes');
    if (!sesDemandes.length) ul.innerHTML = '<li class="muted">Aucune demande.</li>';
    sesDemandes.slice(0, 5).forEach(d => {
        const li = document.createElement('li');
        const s = STATUTS_DEMANDE[d.statut] || {};
        li.innerHTML = '<button type="button" class="lien-fiche"></button> <small class="muted"></small>';
        li.querySelector('button').textContent = ((TYPES_DEMANDE[d.type] || {}).icone || '') + ' ' + (d.sujet || '(sans sujet)');
        li.querySelector('small').textContent = (s.icone || '') + ' ' + (s.nom || d.statut) + ' · ' + dateHeure(d.cree);
        li.querySelector('button').addEventListener('click', () => { $('dlg-fiche').close(); ouvrirDemande(d); });
        ul.appendChild(li);
    });
    // Documents
    const ud = $('fiche-documents');
    $('fiche-bloc-docs').hidden = c.role === 'admin';
    if (docs === null) ud.innerHTML = '<li class="muted">Impossible de charger les documents.</li>';
    else if (!docs.length) ud.innerHTML = '<li class="muted">Aucun document.</li>';
    else docs.slice(0, 5).forEach(d => {
        const li = document.createElement('li');
        li.innerHTML = '<a target="_blank" rel="noopener"></a> <small class="muted"></small>';
        li.querySelector('a').href = d.url || '#';
        li.querySelector('a').textContent = ((TYPES_DOCUMENT[d.type] || {}).icone || '📄') + ' ' + (d.titre || 'Document');
        li.querySelector('small').textContent = [d.date ? new Date(d.date).toLocaleDateString('fr-BE') : '', d.montant ? euros(d.montant) : ''].filter(Boolean).join(' · ');
        ud.appendChild(li);
    });
    if (docs && docs.length > 5) ud.insertAdjacentHTML('beforeend', '<li class="muted">… et ' + (docs.length - 5) + ' autre(s)</li>');
}
async function enregistrerFicheDialogue(e) {
    e.preventDefault();
    if (!compteFiche) return;
    const f = e.target, btn = $('fiche-ok');
    btn.disabled = true;
    try {
        const r = await enregistrerFiche(compteFiche.email, { notes: f.notes.value.trim() });
        fichesCache[compteFiche.email] = { ...fichesCache[compteFiche.email], ...r };
        $('fiche-maj').textContent = 'Notes modifiées le ' + new Date(r.maj).toLocaleString('fr-BE') + ' par ' + r.majPar;
        toast('Notes sur ' + (compteFiche.agence || compteFiche.email) + ' enregistrées.');
        journaliserEtRecharger('fiche', compteFiche.email);
        $('dlg-fiche').close();
    } catch (err) { console.error(err); toast('Enregistrement refusé (règle Firestore « fiches » ?).', 'err', 5000); }
    btn.disabled = false;
}
function initFiche() {
    $('form-fiche').addEventListener('submit', enregistrerFicheDialogue);
    $('fiche-fermer').addEventListener('click', () => $('dlg-fiche').close());
    $('fiche-docs').addEventListener('click', () => { $('dlg-fiche').close(); ouvrirDocuments(compteFiche); });
    $('fiche-agents').addEventListener('click', () => { $('dlg-fiche').close(); ouvrirAgents(compteFiche); });
    $('fiche-ajouter-utilisateur').addEventListener('click', () => { $('dlg-fiche').close(); ouvrirCompte({ rattache: compteFiche.email }); });
}

/* ---------- Sauvegarde et exports ---------- */
function telecharger(nom, contenu, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([contenu], { type }));
    a.download = nom;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}
const aujourdhui = () => new Date().toISOString().slice(0, 10);
/** CSV pour Excel (séparateur « ; », BOM UTF-8 pour les accents). */
function versCsv(entetes, lignes) {
    const c = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
    return '\ufeff' + [entetes.map(c).join(';'), ...lignes.map(l => l.map(c).join(';'))].join('\r\n');
}
async function afficherEtatSauvegarde() {
    try {
        const i = await infosSauvegarde();
        const t = Date.parse(i.derniere);
        const jours = isNaN(t) ? null : Math.floor((Date.now() - t) / 864e5);
        const el = $('sauv-etat');
        el.textContent = jours === null ? '⚠️ Aucune sauvegarde enregistrée pour l\'instant.'
            : 'Dernière sauvegarde : ' + new Date(t).toLocaleDateString('fr-BE') + ' (' + (jours === 0 ? 'aujourd\'hui' : 'il y a ' + jours + ' j') + ') par ' + i.par + (i.resume ? ' · ' + i.resume : '');
        el.classList.toggle('alerte', jours === null || jours > 30);
    } catch (e) { $('sauv-etat').textContent = 'Dernière sauvegarde : inconnue (' + e.message + ').'; }
}
async function lancerSauvegarde() {
    const btn = $('sauv-complete'), prog = $('sauv-progression');
    btn.disabled = true;
    try {
        const d = await sauvegardeComplete(t => { prog.textContent = t; });
        const nbHist = d.comptes.reduce((s, c) => s + (c.historique || []).length, 0), nbDocs = d.comptes.reduce((s, c) => s + (c.documents || []).length, 0);
        const resume = d.comptes.length + ' comptes, ' + nbHist + ' publications, ' + nbDocs + ' documents, ' + d.demandes.length + ' demandes';
        telecharger('euphoria-sauvegarde-' + aujourdhui() + '.json', JSON.stringify(d, null, 2), 'application/json');
        await noterSauvegarde(resume);
        journaliserEtRecharger('sauvegarde', 'Sauvegarde complète', resume);
        prog.textContent = '✅ ' + resume + '.';
        afficherEtatSauvegarde();
    } catch (e) { console.error(e); prog.textContent = '❌ Sauvegarde impossible : ' + e.message; }
    btn.disabled = false;
}
async function exporter(quoi) {
    const nomAgent = cle => (CATALOGUE.find(a => a.cle === cle) || { nom: cle }).nom;
    let csv = '';
    if (quoi === 'comptes') {
        csv = versCsv(['E-mail', 'Agence', 'Utilisateur supplémentaire de', 'Rôle', 'Accès', 'Formule', 'Prix (€/mois)', 'Depuis le', 'Agents et fin de contrat', 'Dernière connexion', 'Double authentification', 'Publications', 'Brouillons'],
            comptesCache.map(c => {
                const a = activitesCache[c.email] || {};
                return [c.email, c.agence || '', c.rattache || '', c.role === 'admin' ? 'Admin' : 'Agence', c.actif === false ? 'Suspendu' : 'Actif',
                    c.formule ? c.formule.nom : '', c.formule ? c.formule.prix : '', c.formule ? c.formule.debut || '' : '',
                    Object.entries(c.agents || {}).filter(([, v]) => v && v.actif).map(([k, v]) => nomAgent(k) + (v.fin ? ' (jusqu\'au ' + v.fin + ')' : ' (sans fin)')).join(', '),
                    a.derniereConnexion ? new Date(a.derniereConnexion).toLocaleString('fr-BE') : '', a.doubleAuth ? 'Oui' : 'Non', a.publications ?? '', a.brouillons ?? ''];
            }));
    } else if (quoi === 'demandes') {
        csv = versCsv(['Reçue le', 'Agence', 'E-mail', 'Type', 'Urgence', 'Sujet', 'Message', 'Statut', 'Réponse', 'Répondu le'],
            demandes.map(d => [new Date(d.cree).toLocaleString('fr-BE'), d.agence || '', d.email, (TYPES_DEMANDE[d.type] || {}).court || d.type, d.urgence === 'haute' ? 'Urgente' : 'Normale',
                d.sujet || '', d.message || '', (STATUTS_DEMANDE[d.statut] || {}).nom || d.statut, d.reponse || '', d.reponduLe ? new Date(d.reponduLe).toLocaleString('fr-BE') : '']));
    } else if (quoi === 'documents') {
        const lignes = [];
        for (const c of comptesCache.filter(x => x.role !== 'admin' && !x.rattache)) {
            try { (await listerDocuments(c.email)).forEach(d => lignes.push([c.agence || '', c.email, (TYPES_DOCUMENT[d.type] || {}).nom || d.type, d.titre || '', d.date || '', d.montant ?? '', d.url || ''])); }
            catch (e) { console.warn(e); }
        }
        csv = versCsv(['Agence', 'E-mail', 'Type', 'Titre', 'Date', 'Montant (€)', 'Lien'], lignes);
    } else if (quoi === 'paiements') {
        const modes = { virement: 'Virement', domiciliation: 'Domiciliation', carte: 'Carte', especes: 'Espèces', autre: 'Autre' };
        csv = versCsv(['Agence', 'E-mail', 'Libellé', 'Mois', 'Montant (€)', 'Échéance', 'Statut', 'Reçu le', 'Mode', 'Communication', 'Note'],
            paiements.slice().sort((a, b) => String(a.periode).localeCompare(String(b.periode)) || String(a.agence).localeCompare(String(b.agence)))
                .map(p => [p.agence || '', p.compte, p.libelle || '', p.periode || '', p.montant, p.echeance || '', p.statut === 'paye' ? 'Payé' : enRetard(p) ? 'En retard' : 'À payer',
                    p.payeLe || '', p.statut === 'paye' ? modes[p.mode] || p.mode || '' : '', p.communication || '', p.note || '']));
    } else if (quoi === 'formules') {
        csv = versCsv(['Formule', 'Prix (€/mois)', 'Durée (mois)', 'Agents inclus', 'Description', 'Agences'],
            formules.map(f => [f.nom, f.prix, f.dureeMois || 'sans fin', (f.agents || []).map(nomAgent).join(', '), f.description || '', comptesCache.filter(c => !c.rattache && c.formule && c.formule.id === f.id).length]));
    }
    telecharger('euphoria-' + quoi + '-' + aujourdhui() + '.csv', csv, 'text/csv;charset=utf-8');
    journaliserEtRecharger('export', 'Export ' + quoi);
}
function initSauvegarde() {
    $('sauv-complete').addEventListener('click', lancerSauvegarde);
    initNettoyage();
    document.querySelectorAll('[data-export]').forEach(b => b.addEventListener('click', () => exporter(b.dataset.export)));
    afficherEtatSauvegarde();
}

/* ---------- Nettoyage de la base (quota gratuit Firestore) ---------- */
let planNettoyage = null;
const NOMS_NETTOYAGE = { erreurs: 'erreur(s) d\'agent', historique: 'élément(s) d\'historique en échec, rejetés ou en attente', demandes: 'demande(s) résolue(s)', journal: 'ligne(s) de journal' };
function initNettoyage() {
    const etat = $('net-etat'), suppr = $('net-supprimer');
    const oublier = () => { planNettoyage = null; suppr.disabled = true; suppr.textContent = '🗑 Supprimer'; };
    ['net-erreurs', 'net-historique', 'net-demandes', 'net-journal', 'net-jours'].forEach(id => $(id).addEventListener('change', () => { oublier(); etat.textContent = ''; }));
    $('net-analyser').addEventListener('click', async () => {
        oublier();
        const quoi = { erreurs: $('net-erreurs').checked, historique: $('net-historique').checked, demandes: $('net-demandes').checked, journal: $('net-journal').checked };
        if (!Object.values(quoi).some(Boolean)) { etat.textContent = 'Cochez au moins une catégorie.'; return; }
        $('net-analyser').disabled = true;
        etat.textContent = 'Recherche…';
        try {
            const plan = await analyserNettoyage(Number($('net-jours').value), quoi);
            const total = Object.values(plan).reduce((s, l) => s + l.length, 0);
            const detail = Object.entries(plan).filter(([, l]) => l.length).map(([k, l]) => l.length + ' ' + NOMS_NETTOYAGE[k]).join(', ');
            etat.textContent = total ? 'À supprimer : ' + detail + '.' + (total > NETTOYAGE_MAX ? ' (' + NETTOYAGE_MAX + ' au plus par passage : relancez ensuite.)' : '') : '✅ Rien à supprimer.';
            if (total) { planNettoyage = plan; suppr.disabled = false; suppr.textContent = '🗑 Supprimer (' + Math.min(total, NETTOYAGE_MAX) + ')'; }
        } catch (e) { console.error(e); etat.textContent = '❌ Recherche impossible : ' + e.message; }
        $('net-analyser').disabled = false;
    });
    suppr.addEventListener('click', async () => {
        if (!planNettoyage || !confirm('Supprimer définitivement ces données ?\n\n' + etat.textContent + '\n\nAvez-vous fait une sauvegarde ?')) return;
        suppr.disabled = true;
        try {
            const n = await executerNettoyage(planNettoyage, t => { etat.textContent = t; });
            etat.textContent = '✅ ' + n + ' document(s) supprimé(s).';
            toast(n + ' document(s) supprimé(s).');
            journaliserEtRecharger('nettoyage', 'Plus vieux que ' + $('net-jours').selectedOptions[0].textContent, n + ' document(s)');
            if (planNettoyage.erreurs.length) chargerErreurs();
        } catch (e) { console.error(e); etat.textContent = '❌ Suppression interrompue : ' + e.message + (/permission/i.test(e.message) ? ' (règles Firestore à publier)' : ''); }
        oublier();
    });
}

/* ---------- Journal des actions admin ---------- */
let journal = [];
const GROUPES_JOURNAL = { comptes: '👥 Comptes', contrats: '📦 Contrats et formules', paiements: '💶 Paiements', documents: '📄 Documents', demandes: '💬 Demandes', securite: '🔐 Sécurité', reglages: '⚙️ Réglages' };
async function chargerJournal() {
    try { journal = await lireJournal(300); }
    catch (e) { console.error(e); $('journal-liste').innerHTML = '<li class="err">Journal indisponible (vérifiez les règles Firestore).</li>'; return; }
    const qui = $('journal-qui'), avant = qui.value;
    qui.innerHTML = '<option value="">Tous les admins</option>';
    [...new Set(journal.map(l => l.qui))].sort().forEach(q => { const o = document.createElement('option'); o.value = q; o.textContent = q; qui.appendChild(o); });
    qui.value = [...qui.options].some(o => o.value === avant) ? avant : '';
    afficherJournal();
}
function lignesJournalFiltrees() {
    const qui = $('journal-qui').value, groupe = $('journal-type').value, txt = $('journal-recherche').value.trim().toLowerCase();
    return journal.filter(l => (!qui || l.qui === qui)
        && (!groupe || (ACTIONS_JOURNAL[l.action] || {}).groupe === groupe)
        && (!txt || [l.cible, l.details, l.qui, (ACTIONS_JOURNAL[l.action] || {}).nom].join(' ').toLowerCase().includes(txt)));
}
function afficherJournal() {
    const ul = $('journal-liste');
    const liste = lignesJournalFiltrees();
    $('journal-nb').textContent = journal.length ? '(' + liste.length + (liste.length !== journal.length ? ' / ' + journal.length : '') + ')' : '';
    ul.innerHTML = '';
    if (!liste.length) { ul.innerHTML = '<li class="doc-vide">' + (journal.length ? 'Aucune action ne correspond.' : 'Aucune action enregistrée pour l\'instant.') + '</li>'; return; }
    liste.slice(0, 200).forEach(l => {
        const a = ACTIONS_JOURNAL[l.action] || { nom: l.action, icone: '•' };
        const li = document.createElement('li');
        li.innerHTML = '<time></time><span class="j-qui"></span><span class="j-action"></span><span class="j-cible"></span><span class="j-details"></span>';
        const d = new Date(l.quand);
        li.querySelector('time').textContent = isNaN(d) ? '' : d.toLocaleDateString('fr-BE', { day: '2-digit', month: '2-digit', year: '2-digit' }) + ' ' + d.toLocaleTimeString('fr-BE', { hour: '2-digit', minute: '2-digit' });
        li.querySelector('.j-qui').textContent = l.qui;
        li.querySelector('.j-action').textContent = a.icone + ' ' + a.nom;
        li.querySelector('.j-cible').textContent = l.cible || '';
        li.querySelector('.j-details').textContent = l.details || '';
        ul.appendChild(li);
    });
}
function exporterJournal() {
    const csv = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
    const lignes = [['Date', 'Admin', 'Action', 'Cible', 'Détails'].map(csv).join(';')]
        .concat(lignesJournalFiltrees().map(l => [new Date(l.quand).toLocaleString('fr-BE'), l.qui, (ACTIONS_JOURNAL[l.action] || {}).nom || l.action, l.cible, l.details].map(csv).join(';')));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\ufeff' + lignes.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    a.download = 'euphoria-journal-admin-' + new Date().toISOString().slice(0, 10) + '.csv';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
// Chaque action enregistrée recharge le journal un peu après
function journaliserEtRecharger(...a) { return journaliser(...a).then(() => chargerJournal()); }
function initJournal() {
    const sel = $('journal-type');
    Object.entries(GROUPES_JOURNAL).forEach(([k, v]) => { const o = document.createElement('option'); o.value = k; o.textContent = v; sel.appendChild(o); });
    ['journal-qui', 'journal-type'].forEach(id => $(id).addEventListener('change', afficherJournal));
    $('journal-recherche').addEventListener('input', afficherJournal);
    $('journal-exporter').addEventListener('click', exporterJournal);
    $('journal-actualiser').addEventListener('click', chargerJournal);
    chargerJournal();
}

/* ---------- Documents d'une agence ---------- */
let compteDocs = null;
/** Liste des agences dans le bloc « Gestion des documents ». */
function remplirAgencesDocs() {
    const sel = $('gdoc-agence'), avant = sel.value;
    sel.innerHTML = '<option value="">— Choisir une agence —</option>';
    comptesCache.filter(c => c.role !== 'admin' && !c.rattache).forEach(c => {
        const o = document.createElement('option');
        o.value = c.email;
        o.textContent = (c.agence || c.email) + ' — ' + c.email;
        sel.appendChild(o);
    });
    sel.value = comptesCache.some(c => c.email === avant) ? avant : '';
}
function choisirAgenceDocs() {
    compteDocs = comptesCache.find(c => c.email === $('gdoc-agence').value) || null;
    $('gdoc-ajout').disabled = !compteDocs;
    $('gdoc-aide').textContent = compteDocs
        ? 'Documents visibles dans « Mes documents » de ' + (compteDocs.agence || compteDocs.email) + '. Le lien doit être accessible à l\'agence (Google Drive : « Tous les utilisateurs disposant du lien »).'
        : 'Choisissez une agence pour voir ses documents et en ajouter. Ils apparaissent dans « Mes documents » de son espace.';
    const f = $('form-doc');
    if (!f.date.value) f.date.value = new Date().toISOString().slice(0, 10);
    if (!compteDocs) { $('gdoc-liste').innerHTML = '<li class="doc-vide">Aucune agence choisie.</li>'; $('gdoc-nb').textContent = ''; return; }
    afficherDocs();
}
/** Bouton « 📄 Documents » d'une ligne du tableau : ouvre le bloc sur cette agence. */
function ouvrirDocuments(c) {
    const bloc = $('bloc-documents');
    if (bloc.classList.contains('replie')) bloc.querySelector('.bloc-replier').click();
    $('gdoc-agence').value = c.email;
    choisirAgenceDocs();
    bloc.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setTimeout(() => $('form-doc').titre.focus({ preventScroll: true }), 400);
}
async function afficherDocs() {
    const ul = $('gdoc-liste');
    if (!compteDocs) return;
    ul.innerHTML = '<li class="muted">Chargement…</li>';
    let liste;
    try { liste = await listerDocuments(compteDocs.email); }
    catch (e) { console.error(e); ul.innerHTML = '<li class="err">Documents indisponibles (vérifiez les règles Firestore).</li>'; return; }
    ul.innerHTML = '';
    $('gdoc-nb').textContent = liste.length ? '(' + liste.length + ')' : '';
    if (!liste.length) { ul.innerHTML = '<li class="doc-vide">Aucun document pour cette agence.</li>'; return; }
    liste.forEach(d => {
        const t = TYPES_DOCUMENT[d.type] || TYPES_DOCUMENT.autre;
        const li = document.createElement('li');
        li.className = 'doc';
        li.innerHTML = '<span class="doc-ico" aria-hidden="true">' + t.icone + '</span><div class="doc-infos"><strong></strong><small></small></div>';
        li.querySelector('strong').textContent = d.titre || t.nom;
        li.querySelector('small').textContent = [t.nom, d.date ? dateFr(d.date) : '', d.montant ? Number(d.montant).toLocaleString('fr-BE') + ' €' : ''].filter(Boolean).join(' · ');
        const a = document.createElement('a');
        a.className = 'btn-small'; a.href = d.url; a.target = '_blank'; a.rel = 'noopener'; a.textContent = 'Ouvrir ↗';
        const x = document.createElement('button');
        x.type = 'button'; x.className = 'link-danger'; x.textContent = 'Retirer';
        x.addEventListener('click', async () => {
            if (!confirm('Retirer « ' + (d.titre || t.nom) + ' » de l\'espace de l\'agence ? (le fichier lui-même n\'est pas supprimé)')) return;
            try { await supprimerDocument(compteDocs.email, d.id); toast('Document retiré.'); journaliserEtRecharger('document_retire', compteDocs.email, (d.titre || '') + ' (' + (d.type || '') + ')'); } catch (e) { console.error(e); toast('Suppression refusée.', 'err'); }
            afficherDocs();
        });
        li.append(a, x);
        ul.appendChild(li);
    });
}
async function ajouterDoc() {
    const f = $('form-doc');
    const titre = f.titre.value.trim(), url = f.url.value.trim();
    if (!titre) { toast('Indiquez un titre.', 'err'); f.titre.focus(); return; }
    if (!/^https:\/\/\S+/.test(url)) { toast('Indiquez un lien qui commence par https://', 'err'); f.url.focus(); return; }
    $('doc-ajouter').disabled = true;
    try {
        await enregistrerDocument(compteDocs.email, { titre, url, type: f.type.value, date: f.date.value, montant: f.montant.value });
        journaliserEtRecharger('document_ajoute', compteDocs.email, titre + ' (' + f.type.value + (f.montant.value ? ', ' + f.montant.value + ' €' : '') + ')');
        toast('Document ajouté pour ' + (compteDocs.agence || compteDocs.email) + '.');
        const type = f.type.value;
        f.reset(); f.type.value = type; f.date.value = new Date().toISOString().slice(0, 10);
    } catch (e) { console.error(e); toast('Ajout refusé.', 'err'); }
    $('doc-ajouter').disabled = false;
    afficherDocs();
}

/* ---------- Agencement en blocs : replier / déplier (mémorisé dans le navigateur) ---------- */
const CLE_BLOCS = 'euphoria-admin-blocs';
function initBlocs() {
    let etat = {};
    try { etat = JSON.parse(localStorage.getItem(CLE_BLOCS)) || {}; } catch { /* rien */ }
    const sauver = () => { try { localStorage.setItem(CLE_BLOCS, JSON.stringify(etat)); } catch { /* rien */ } };
    document.querySelectorAll('.bloc').forEach(bloc => {
        const id = bloc.dataset.bloc;
        const corps = bloc.querySelector('.bloc-corps');
        corps.id = corps.id || 'corps-' + id;
        const replier = document.createElement('button');
        replier.type = 'button';
        replier.className = 'bloc-bouton bloc-replier';
        replier.setAttribute('aria-controls', corps.id);
        const boutons = document.createElement('div');
        boutons.className = 'bloc-boutons';
        boutons.appendChild(replier);
        bloc.querySelector('.bloc-tete').appendChild(boutons);
        const appliquer = ouvert => {
            bloc.classList.toggle('replie', !ouvert);
            corps.hidden = !ouvert;
            replier.setAttribute('aria-expanded', String(ouvert));
            replier.textContent = ouvert ? '▾' : '▸';
            replier.title = ouvert ? 'Replier' : 'Déplier';
            replier.setAttribute('aria-label', (ouvert ? 'Replier' : 'Déplier') + ' le bloc');
        };
        appliquer(etat[id] !== 'replie');
        const basculer = () => {
            const ouvert = bloc.classList.contains('replie');
            appliquer(ouvert);
            etat[id] = ouvert ? 'ouvert' : 'replie';
            sauver();
        };
        replier.addEventListener('click', basculer);
        // Un clic sur le bandeau (hors boutons et menus) replie ou déplie aussi le bloc
        bloc.querySelector('.bloc-tete').addEventListener('click', e => {
            if (e.target.closest('button, a, select, input, label, textarea')) return;
            basculer();
        });
    });
    initDisposition($('blocs'), { compte: moi });
}

/* ---------- Double authentification : réinitialisation (téléphone perdu) ---------- */
let compte2fa = null;
function ouvrir2fa(c) {
    compte2fa = c;
    $('dlg-2fa-pour').textContent = (c.agence || c.email) + ' — ' + c.email;
    $('dlg-2fa-email').textContent = c.email;
    $('dlg-2fa').returnValue = '';
    $('dlg-2fa').showModal();
}

/* ---------- Formules de contrat ---------- */
async function chargerFormules() {
    try { formules = await listerFormules(); }
    catch (e) { console.error(e); formules = []; $('formules').innerHTML = '<tr><td colspan="6" class="err">Impossible de charger les formules (vérifiez les règles Firestore).</td></tr>'; return; }
    afficherFormules();
}
function afficherFormules() {
    const tbody = $('formules');
    tbody.innerHTML = '';
    if (!formules.length) { tbody.innerHTML = '<tr><td colspan="6" class="muted">Aucune formule. Créez-en une avec « Nouvelle formule ».</td></tr>'; return; }
    formules.forEach(f => {
        const tr = document.createElement('tr');
        const n = cellule(tr, '');
        n.dataset.label = 'Formule';
        n.innerHTML = '<strong></strong><small class="muted formule-desc"></small>';
        n.querySelector('strong').textContent = f.nom;
        n.querySelector('small').textContent = f.description || '';
        cellule(tr, euros(f.prix) + ' / mois').dataset.label = 'Prix';
        cellule(tr, dureeTexte(f.dureeMois)).dataset.label = 'Durée';
        cellule(tr, CATALOGUE.filter(a => (f.agents || []).includes(a.cle)).map(a => a.icone + ' ' + nomCourt(a)).join(', ') || '—').dataset.label = 'Agents';
        cellule(tr, String(comptesCache.filter(c => !c.rattache && c.formule && c.formule.id === f.id).length)).dataset.label = 'Agences';
        const ac = cellule(tr, '', 'actions');
        const m = document.createElement('button');
        m.type = 'button'; m.className = 'btn-small'; m.textContent = 'Modifier';
        m.addEventListener('click', () => ouvrirFormule(f));
        const s = document.createElement('button');
        s.type = 'button'; s.className = 'link-danger'; s.textContent = 'Supprimer';
        s.addEventListener('click', async () => {
            const n = comptesCache.filter(c => !c.rattache && c.formule && c.formule.id === f.id).length;
            if (!confirm('Supprimer la formule « ' + f.nom + ' » ?' + (n ? '\n' + n + ' agence(s) l\'utilisent : leur contrat actuel est conservé.' : ''))) return;
            try { await supprimerFormule(f.id); toast('Formule supprimée.'); journaliserEtRecharger('formule_supprimee', f.nom, euros(f.prix) + ' / mois'); } catch (e) { console.error(e); toast('Suppression refusée.', 'err'); }
            chargerFormules();
        });
        ac.append(m, s);
        tbody.appendChild(tr);
    });
}
function ouvrirFormule(f = {}) {
    const form = $('form-formule');
    form.reset();
    form.id.value = f.id || '';
    form.nom.value = f.nom || '';
    form.prix.value = f.prix ?? '';
    form.dureeMois.value = f.dureeMois ?? 12;
    form.description.value = f.description || '';
    $('dlg-formule-titre').textContent = f.id ? '📦 Modifier la formule' : '📦 Nouvelle formule';
    const box = $('formule-agents');
    box.innerHTML = '';
    CATALOGUE.forEach(a => {
        const l = document.createElement('label');
        l.className = 'agent-coche';
        l.innerHTML = '<input type="checkbox"/><span class="agent-ico" aria-hidden="true"></span><span></span>';
        const cb = l.querySelector('input');
        cb.value = a.cle;
        cb.checked = (f.agents || []).includes(a.cle);
        l.querySelector('.agent-ico').textContent = a.icone;
        l.querySelector('span:last-child').textContent = a.nom;
        box.appendChild(l);
    });
    $('dlg-formule').returnValue = '';
    $('dlg-formule').showModal();
}
async function enregistrerFormuleDialogue() {
    const form = $('form-formule');
    const agents = [...$('formule-agents').querySelectorAll('input:checked')].map(i => i.value);
    try {
        await enregistrerFormule({ id: form.id.value, nom: form.nom.value, prix: form.prix.value, dureeMois: form.dureeMois.value, agents, description: form.description.value });
        journaliserEtRecharger('formule_enregistree', form.nom.value.trim(), (form.id.value ? 'Modifiée' : 'Créée') + ' · ' + form.prix.value + ' € / mois · ' + dureeTexte(Number(form.dureeMois.value)) + ' · ' + (agents.join(', ') || 'aucun agent'));
        toast('Formule « ' + form.nom.value.trim() + ' » enregistrée.');
    } catch (e) { console.error(e); toast('Enregistrement refusé.', 'err'); }
    chargerFormules();
}

/* ---------- Agents du contrat ---------- */
function afficherAgentsCompte(td, c) {
    const box = document.createElement('div');
    box.className = 'agents-chips';
    if (c.role === 'admin') {
        // Un admin a accès à tous les agents ; on montre quand même son workflow de test s'il en a un
        box.innerHTML = '<span class="muted">Tous (admin)</span>';
        CATALOGUE.filter(a => /^https:\/\//.test(String(((c.agents || {})[a.cle] || {}).webhook || ''))).forEach(a => {
            const chip = document.createElement('span');
            chip.className = 'agent-chip';
            chip.textContent = '🔗 ' + a.icone + ' ' + a.nom.replace(/^Agent (.)/, (_, l) => l.toUpperCase()) + ' · workflow propre';
            chip.title = 'Choisissable dans « Agent utilisé pour les tests » sur la page de l\'agent';
            box.appendChild(chip);
        });
        td.appendChild(box);
        const g = document.createElement('button');
        g.type = 'button';
        g.className = 'btn-small btn-agents';
        g.textContent = 'Gérer';
        g.title = 'Régler le workflow de test de ce compte admin';
        g.setAttribute('aria-label', 'Gérer les agents de ' + c.email);
        g.addEventListener('click', () => ouvrirAgents(c));
        td.appendChild(g);
        return;
    }
    if (c.formule && c.formule.nom) {
        const p = document.createElement('span');
        p.className = 'pill pill-formule';
        p.textContent = '📦 ' + c.formule.nom + (c.formule.prix ? ' · ' + euros(c.formule.prix) + '/mois' : '');
        p.title = c.formule.debut ? 'Depuis le ' + dateFr(c.formule.debut) : '';
        box.appendChild(p);
    }
    const inclus = CATALOGUE.filter(a => c.agents && c.agents[a.cle] && c.agents[a.cle].actif);
    if (!inclus.length) box.insertAdjacentHTML('beforeend', '<span class="err">Aucun agent</span>');
    inclus.forEach(a => {
        const acc = accesAgent(c, a.cle);
        const fin = c.agents[a.cle].fin;
        const chip = document.createElement('span');
        chip.className = 'agent-chip' + (!acc.ok ? ' expire' : acc.joursRestants !== undefined && acc.joursRestants <= 30 ? ' bientot' : '');
        chip.textContent = a.icone + ' ' + a.nom.replace(/^Agent (.)/, (_, l) => l.toUpperCase()) + (fin ? (acc.ok ? ' · jusqu\'au ' : ' · expiré le ') + dateFr(fin) : '');
        chip.title = !acc.ok ? 'Contrat expiré' : acc.joursRestants !== undefined ? 'Fin dans ' + acc.joursRestants + ' jour(s)' : 'Sans date de fin';
        box.appendChild(chip);
    });
    td.appendChild(box);
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn-small btn-agents';
    b.textContent = 'Gérer';
    b.setAttribute('aria-label', 'Gérer les agents de ' + c.email);
    b.addEventListener('click', () => ouvrirAgents(c));
    td.appendChild(b);
}

let compteAgents = null;
function ouvrirAgents(c) {
    compteAgents = c;
    $('dlg-agents-pour').textContent = (c.agence || c.email) + ' — ' + c.email;
    const sel = $('agents-formule');
    sel.innerHTML = '<option value="">Personnalisé (sans formule)</option>';
    formules.forEach(f => { const o = document.createElement('option'); o.value = f.id; o.textContent = f.nom + ' — ' + euros(f.prix) + '/mois · ' + dureeTexte(f.dureeMois); sel.appendChild(o); });
    sel.value = c.formule && formules.some(f => f.id === c.formule.id) ? c.formule.id : '';
    sel.onchange = () => appliquerFormule(sel.value);
    const ul = $('agents-contrat');
    ul.innerHTML = '';
    CATALOGUE.forEach(a => {
        const actuel = (c.agents || {})[a.cle] || {};
        const li = document.createElement('li');
        li.className = 'agent-contrat';
        li.innerHTML = '<label class="agent-coche"><input type="checkbox"/><span class="agent-ico" aria-hidden="true"></span><strong></strong></label>'
            + '<label class="agent-fin">Jusqu\'au <input type="date"/></label>'
            + '<label class="agent-webhook">Webhook n8n <input type="url" pattern="https://.+" spellcheck="false" autocomplete="off"/></label>'
            + '<small class="agent-webhook-aide"></small>';
        const cb = li.querySelector('input[type=checkbox]');
        const fin = li.querySelector('input[type=date]');
        li.dataset.cle = a.cle;
        li.querySelector('.agent-ico').textContent = a.icone;
        li.querySelector('strong').textContent = a.nom;
        cb.checked = !!actuel.actif;
        fin.value = actuel.fin || '';
        fin.disabled = !cb.checked;
        fin.setAttribute('aria-label', 'Date de fin pour ' + a.nom);
        // Adresse du workflow n8n propre à cette agence (vide = adresse par défaut du site)
        const wh = li.querySelector('input[type=url]'), aide = li.querySelector('.agent-webhook-aide');
        const parDefaut = (AGENTS[a.cle] || {}).webhookUrl || '';
        wh.value = actuel.webhook || '';
        wh.placeholder = parDefaut ? 'Par défaut : …' + parDefaut.slice(-24) : 'https://…/webhook/…';
        wh.title = parDefaut ? 'Laisser vide pour utiliser l\'adresse par défaut : ' + parDefaut : 'Adresse de production du nœud Webhook n8n';
        wh.setAttribute('aria-label', 'Adresse webhook n8n pour ' + a.nom);
        const verifier = () => {
            const v = wh.value.trim();
            aide.textContent = /\/webhook-test\//.test(v) ? '⚠️ Adresse de TEST : elle ne marche que quand n8n écoute. Utilisez l\'adresse de production (/webhook/).' : '';
        };
        wh.addEventListener('input', verifier);
        verifier();
        const majEtat = () => { fin.disabled = wh.disabled = !cb.checked; };
        cb.addEventListener('change', majEtat);
        majEtat();
        ul.appendChild(li);
    });
    $('dlg-agents').returnValue = '';
    $('dlg-agents').showModal();
}
/** Formule choisie : coche ses agents et met la date de fin (aujourd'hui + durée). */
function appliquerFormule(id) {
    const f = formules.find(x => x.id === id);
    if (!f) return;
    const fin = f.dureeMois ? plusMois(f.dureeMois) : '';
    $('agents-contrat').querySelectorAll('li').forEach(li => {
        const cb = li.querySelector('input[type=checkbox]');
        cb.checked = (f.agents || []).includes(li.dataset.cle);
        cb.dispatchEvent(new Event('change'));
        li.querySelector('input[type=date]').value = cb.checked ? fin : '';
    });
}
async function enregistrerAgents() {
    const c = compteAgents;
    if (!c) return;
    const idF = $('agents-formule').value, f = formules.find(x => x.id === idF);
    const formule = f ? { id: f.id, nom: f.nom, prix: f.prix, debut: c.formule && c.formule.id === f.id && c.formule.debut ? c.formule.debut : plusMois(0) } : null;
    const agents = {};
    $('agents-contrat').querySelectorAll('li').forEach(li => {
        const cb = li.querySelector('input[type=checkbox]');
        const fin = li.querySelector('input[type=date]').value;
        const webhook = li.querySelector('input[type=url]').value.trim();
        if (cb.checked) agents[li.dataset.cle] = { actif: true, fin: fin || null, ...(webhook ? { webhook } : {}) };
    });
    try {
        await enregistrerCompte({ ...c, agents, formule });
        if (!c.rattache) await synchroniserMembres(c.email);
        journaliserEtRecharger('contrat', c.email, (formule ? 'Formule ' + formule.nom + ' · ' : 'Sans formule · ') + (Object.entries(agents).map(([k, v]) => k + (v.fin ? ' jusqu\'au ' + v.fin : ' sans fin') + (v.webhook ? ' (webhook propre)' : '')).join(', ') || 'aucun agent'));
        const noms = CATALOGUE.filter(a => agents[a.cle]).map(a => a.nom);
        toast(noms.length ? 'Contrat mis à jour : ' + noms.join(', ') + '.' : 'Plus aucun agent pour ' + (c.agence || c.email) + '.');
    } catch (e) { console.error(e); toast('Enregistrement refusé.', 'err'); }
    afficher();
}

async function init() {
    const { user } = await exigerCompte({ admin: true });
    moi = user.email.toLowerCase();
    $('user-email').textContent = user.email;
    if (APERCU) {
        $('apercu-note').hidden = false; $('back').href = 'espace.html' + location.search;
        $('lien-publications').href += '?apercu=admin'; $('lien-statistiques').href += '?apercu=admin';
    }
    $('logout').addEventListener('click', deconnecter);

    $('form-compte').addEventListener('submit', async e => {
        e.preventDefault();
        const f = e.target;
        const btn = f.querySelector('button[type=submit]');
        btn.disabled = true;
        try {
            const email = f.email.value.trim().toLowerCase();
            const tous = await listerComptes();
            const existait = tous.some(c => c.email === email);
            const p = f.rattache.value ? tous.find(c => c.email === f.rattache.value) : null;
            if (p && p.email === email) { toast('Un compte ne peut pas être son propre utilisateur supplémentaire.', 'err'); btn.disabled = false; return; }
            if (p && tous.some(c => c.rattache === email)) { toast(email + ' est le compte principal d\'une agence avec des utilisateurs : impossible de le rattacher.', 'err', 5000); btn.disabled = false; return; }
            if (p && moi === email) { toast('Vous ne pouvez pas rattacher votre propre compte admin.', 'err'); btn.disabled = false; return; }
            const compte = p
                ? { email, agence: p.agence || '', role: 'agence', actif: p.actif !== false, agents: p.agents || {}, formule: p.formule || null, rattache: p.email }
                : { email, agence: f.agence.value, role: f.role.value, actif: true };
            await enregistrerCompte(compte);
            toast(p ? email + ' peut maintenant se connecter à l\'espace de ' + (p.agence || p.email) + '.' : 'Accès enregistré pour ' + email + '.');
            if (p) journaliserEtRecharger('utilisateur', email, 'Utilisateur de ' + (p.agence || '') + ' (' + p.email + ')');
            else journaliserEtRecharger(existait ? 'compte_modifie' : 'compte_cree', email, compte.agence.trim() + ' · ' + (compte.role === 'admin' ? 'Admin' : 'Agence'));
            if (!p && existait && tous.some(c => c.rattache === email)) await synchroniserMembres(email);
            if (f.inviter.checked && !existait) envoyerInvitation({ ...compte, email }, f.message.value);
            f.reset();
            $('dlg-compte').close();
            await afficher();
            // Nouveau compte agence : on choisit tout de suite les agents de son contrat.
            if (!existait && !p && compte.role !== 'admin') ouvrirAgents({ ...compte, agence: compte.agence.trim(), agents: {} });
        } catch (err) { console.error(err); toast('Enregistrement refusé.', 'err'); }
        btn.disabled = false;
    });
    $('dlg-agents').addEventListener('close', () => { if ($('dlg-agents').returnValue === 'ok') enregistrerAgents(); });
    $('formule-ajouter').addEventListener('click', () => ouvrirFormule());
    $('dlg-formule').addEventListener('close', () => { if ($('dlg-formule').returnValue === 'ok') enregistrerFormuleDialogue(); });
    $('dlg-2fa').addEventListener('close', async () => {
        if ($('dlg-2fa').returnValue !== 'ok' || !compte2fa) return;
        try { await oublierDoubleAuth(compte2fa.email); toast('Double authentification réinitialisée pour ' + compte2fa.email + '.'); journaliserEtRecharger('mfa_reinit', compte2fa.email); }
        catch (e) { console.error(e); toast('Enregistrement refusé.', 'err'); }
        afficher();
    });
    initBlocs();
    initCloche();
    initJournal();
    initSauvegarde();
    initFiche();
    initFiltres();
    initEcheances();
    initPaiements();
    initReponses();
    initErreurs();
    $('form-suppr').confirmation.addEventListener('input', e => { $('suppr-ok').disabled = !compteSuppr || e.target.value.trim().toLowerCase() !== compteSuppr.email; });
    $('form-suppr').addEventListener('submit', confirmerSuppression);
    $('suppr-exporter').addEventListener('click', exporterSuppression);
    $('dlg-suppr').addEventListener('cancel', e => { if (suppressionEnCours) e.preventDefault(); });
    // Boîte de réception
    $('boite-statut').addEventListener('change', afficherBoite);
    $('dlg-demande').addEventListener('close', fermerDemande);
    $('doc-ajouter').addEventListener('click', ajouterDoc);
    $('gdoc-agence').addEventListener('change', choisirAgenceDocs);
    $('form-doc').addEventListener('submit', e => { e.preventDefault(); ajouterDoc(); });
    $('form-notif').addEventListener('submit', async e => {
        e.preventDefault();
        try {
            await enregistrerConfig({ emailAdmin: e.target.emailAdmin.value });
            journaliserEtRecharger('notif_email', e.target.emailAdmin.value.trim());
            toast('Les nouvelles demandes seront envoyées à ' + e.target.emailAdmin.value.trim() + '.');
            $('notif-adresse').textContent = e.target.emailAdmin.value.trim();
            configNotif.emailAdmin = e.target.emailAdmin.value.trim();
            $('dlg-notif').close();
        } catch (err) { console.error(err); toast('Enregistrement refusé.', 'err'); }
    });
    lireConfig().then(c => {
        configNotif = c || {};
        afficherEtatRappels();
        $('form-notif').emailAdmin.value = c.emailAdmin || '';
        if (c.emailAdmin) $('notif-adresse').textContent = c.emailAdmin;
    }).catch(() => {});
    $('compte-ajouter').addEventListener('click', () => ouvrirCompte());
    $('form-compte').rattache.addEventListener('change', choisirRattache);
    $('notif-ouvrir').addEventListener('click', () => $('dlg-notif').showModal());
    document.querySelectorAll('[data-fermer]').forEach(b => b.addEventListener('click', () => b.closest('dialog').close()));
    document.body.classList.remove('loading');
    await chargerFormules();
    chargerDemandes();
    afficher();
}
init().catch(e => { if (e.message !== 'redir') { console.error(e); location.replace('connexion.html?erreur=inconnu'); } });
