/* EuphorIA — statistiques de l'agence (V3)
   Calculées depuis l'historique de l'agent réseaux sociaux (comptes/{email}/historique), sur une période réglable,
   avec les moyennes par jour / semaine et la comparaison avec la période précédente. */
import { $, ouvrirPage, toast } from './page.js';
import { historiquePeriode, lireTauxHoraire, enregistrerTauxHoraire } from './services.js';
import { listerComptes } from './auth.js';
import { TEMPS_GAGNE, TAUX_HORAIRE } from './agents-config.js';

const JOUR = 864e5;
const fr = (n, d = 1) => Number(n).toLocaleString('fr-BE', { maximumFractionDigits: d, minimumFractionDigits: 0 });
const pluriel = (n, mot) => fr(n, 0) + ' ' + mot + (Math.abs(n) > 1 ? 's' : '');
const TYPES = [['presentation', 'Présentation', '🏠'], ['photos', 'Photos', '🖼️'], ['video', 'Vidéo', '🎬'], ['sondage', 'Sondage', '❓'], ['avis', 'Avis clients', '⭐'], ['evenement', 'Événement', '📅']];
const RESEAUX = [['facebook', 'Facebook', '📘'], ['instagram', 'Instagram', '📸']];
const JOURS = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'];
let jours = 30, donnees = [];
// Taux horaire brut utilisé pour chiffrer le temps gagné (null = salaire minimum du secteur)
let tauxPerso = null;
const taux = () => tauxPerso || TAUX_HORAIRE.defaut;
const euros = v => Number(v).toLocaleString('fr-BE', { style: 'currency', currency: 'EUR', maximumFractionDigits: v >= 100 ? 0 : 2 });
// Admin : statistiques des agences (toutes ou une seule), pas les siennes
let modeAdmin = false, agences = [];
const TOUTES = '*';
const cibleAdmin = () => $('stats-agence').value || TOUTES;

function typeDe(h) {
    const p = String(h.parcours || '').toLowerCase();
    if (TYPES.some(t => t[0] === p)) return p;
    const t = String(h.type || '').toLowerCase();
    return t.startsWith('pr') ? 'presentation' : t.startsWith('ph') ? 'photos' : t.startsWith('vi') ? 'video' : t.startsWith('so') ? 'sondage' : t.startsWith('av') ? 'avis' : t.startsWith('év') || t.startsWith('ev') ? 'evenement' : 'presentation';
}
const estPublie = h => h.statut === 'publie' || h.statut === 'programme';
/** Minutes gagnées pour une publication validée (base selon le type + extras). */
function minutesGagnees(h) {
    const t = typeDe(h), G = TEMPS_GAGNE;
    let m = t === 'video' && (h.donnees || {}).source === 'photo' ? G.videoPhoto : (G[t] ?? G.presentation);
    if ((h.reseaux || ['facebook', 'instagram']).length > 1) m += G.deuxReseaux;
    if (h.statut === 'programme') m += G.programmation;
    m += Math.max(0, (Number((h.apercu || {}).version) || 1) - 1) * G.modification;
    return m;
}
function heuresLisibles(min) {
    // Toujours en heures (ex. 12,8 h ; 0,9 h)
    const h = min / 60;
    return fr(h, h >= 10 ? 0 : 1) + ' h';
}
const dans = (h, debut, fin) => { const t = Date.parse(h.cree || h.maj); return t >= debut && t < fin; };

/** Indicateurs d'une liste de publications sur « j » jours. */
function indicateurs(liste, j) {
    const publiees = liste.filter(h => h.statut === 'publie').length;
    const programmees = liste.filter(h => h.statut === 'programme').length;
    const rejetees = liste.filter(h => h.statut === 'rejete').length;
    const brouillons = liste.filter(h => h.statut === 'brouillon').length;
    const validees = publiees + programmees;
    const versions = liste.filter(estPublie).map(h => Math.max(0, (Number((h.apercu || {}).version) || 1) - 1));
    const gagne = liste.filter(estPublie).reduce((s, h) => s + minutesGagnees(h), 0);
    const moy = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : null;
    return {
        total: liste.length, publiees, programmees, rejetees, brouillons, validees,
        parJour: validees / j, parSemaine: validees / j * 7,
        taux: validees + rejetees ? validees / (validees + rejetees) : null,
        modifs: moy(versions), gagne
    };
}
function evolution(a, b) {
    if (!b) return a ? { txt: 'nouveau', cls: 'hausse' } : { txt: '', cls: '' };
    const p = Math.round((a - b) / b * 100);
    return { txt: (p > 0 ? '+' : '') + p + ' % vs période précédente', cls: p > 0 ? 'hausse' : p < 0 ? 'baisse' : '' };
}

function afficherKpis(act, prec) {
    const ev = evolution(act.validees, prec.validees);
    const evT = evolution(act.gagne, prec.gagne);
    const tuiles = [
        ['🚀', fr(act.validees, 0), 'publications validées', fr(act.parJour, 2) + ' / jour · ' + fr(act.parSemaine, 1) + ' / semaine', ev],
        ['✅', fr(act.publiees, 0), 'publiées', act.programmees ? fr(act.programmees, 0) + ' programmée(s) en plus' : 'aucune programmée'],
        ['📝', fr(act.brouillons, 0), 'brouillons créés', 'non publiés pour l\'instant'],
        ['❌', fr(act.rejetees, 0), 'rejetées', act.taux === null ? '' : 'taux de validation ' + Math.round(act.taux * 100) + ' %'],
        ['✏️', act.modifs === null ? '—' : fr(act.modifs, 1), 'modifications en moyenne', 'par publication validée'],
        ['⏱️', heuresLisibles(act.gagne), 'temps gagné (estimation)', act.validees ? '≈ ' + heuresLisibles(act.gagne / act.validees) + ' par publication · ' + heuresLisibles(act.gagne / jours * 7) + ' / semaine' : 'aucune publication validée', evT],
        ['💶', euros(act.gagne / 60 * taux()), 'valeur du temps gagné (brut)', 'à ' + euros(taux()) + ' brut / h' + (tauxPerso ? ' (votre taux)' : ' (salaire minimum du secteur)') + (jours === 30 ? '' : ' · ≈ ' + euros(act.gagne / 60 * taux() / jours * 30) + ' / mois'), evT, 'kpi-argent']
    ];
    const box = $('stats-kpis');
    box.innerHTML = '';
    tuiles.forEach(([ico, val, lib, sous, evo, cls]) => {
        const d = document.createElement('div');
        d.className = 'card kpi' + (cls ? ' ' + cls : '');
        d.innerHTML = '<span class="kpi-ico" aria-hidden="true"></span><strong></strong><span class="kpi-lib"></span><small></small>' + (evo && evo.txt ? '<em></em>' : '');
        d.querySelector('.kpi-ico').textContent = ico;
        d.querySelector('strong').textContent = val;
        d.querySelector('.kpi-lib').textContent = lib;
        d.querySelector('small').textContent = sous;
        if (evo && evo.txt) { const e = d.querySelector('em'); e.textContent = evo.txt; e.className = evo.cls; }
        box.appendChild(d);
    });
}

/** Barres jour par jour (ou semaine par semaine au-delà de 90 jours), avec la ligne de moyenne. */
function afficherActivite(liste, act) {
    const pas = jours > 90 ? 7 : 1;
    const n = Math.ceil(jours / pas);
    const fin = new Date(); fin.setHours(24, 0, 0, 0);
    const seaux = Array.from({ length: n }, (_, i) => ({ debut: fin - (n - i) * pas * JOUR, publie: 0, programme: 0, autre: 0 }));
    liste.forEach(h => {
        const i = Math.floor((Date.parse(h.cree) - seaux[0].debut) / (pas * JOUR));
        if (i < 0 || i >= n) return;
        seaux[i][h.statut === 'publie' ? 'publie' : h.statut === 'programme' ? 'programme' : 'autre']++;
    });
    const max = Math.max(1, ...seaux.map(s => s.publie + s.programme + s.autre));
    const moyenne = act.validees / n;
    const box = $('graphe-activite');
    box.innerHTML = '';
    box.style.setProperty('--n', n);
    const fmt = t => new Date(t).toLocaleDateString('fr-BE', { day: 'numeric', month: 'short' });
    seaux.forEach((s, i) => {
        const col = document.createElement('div');
        col.className = 'g-col';
        const total = s.publie + s.programme + s.autre;
        col.title = (pas === 1 ? fmt(s.debut) : 'Semaine du ' + fmt(s.debut)) + ' : ' + s.publie + ' publiée(s), ' + s.programme + ' programmée(s), ' + s.autre + ' brouillon(s)/rejetée(s)';
        [['autre', s.autre], ['programme', s.programme], ['publie', s.publie]].forEach(([k, v]) => {
            if (!v) return;
            const b = document.createElement('i');
            b.className = 'g-' + k;
            b.style.height = (v / max * 100) + '%';
            col.appendChild(b);
        });
        if (!total) col.classList.add('vide');
        const etiquette = n <= 31 ? (i % Math.ceil(n / 8) === 0 || i === n - 1) : (i % Math.ceil(n / 8) === 0);
        if (etiquette) { const l = document.createElement('span'); l.className = 'g-date'; l.textContent = fmt(s.debut); col.appendChild(l); }
        box.appendChild(col);
    });
    const ligne = document.createElement('div');
    ligne.className = 'g-moyenne';
    ligne.style.bottom = Math.min(100, moyenne / max * 100) + '%';
    ligne.title = 'Moyenne : ' + fr(moyenne, 2) + ' publication(s) validée(s) par ' + (pas === 1 ? 'jour' : 'semaine');
    box.appendChild(ligne);
    $('activite-legende').textContent = 'moyenne ' + fr(moyenne, 2) + ' / ' + (pas === 1 ? 'jour' : 'semaine');
}

function barres(id, lignes, unite) {
    const box = $(id);
    box.innerHTML = '';
    const max = Math.max(1, ...lignes.map(l => l.v));
    const total = lignes.reduce((s, l) => s + l.v, 0);
    if (!total) { box.innerHTML = '<p class="muted">Aucune donnée sur cette période.</p>'; return; }
    lignes.forEach(l => {
        const d = document.createElement('div');
        d.className = 'barre' + (l.top ? ' meilleur' : '');
        d.innerHTML = '<span class="b-nom"></span><span class="b-piste"><i></i></span><span class="b-val"></span><small></small>';
        d.querySelector('.b-nom').textContent = l.nom;
        d.querySelector('i').style.width = (l.v / max * 100) + '%';
        d.querySelector('.b-val').textContent = fr(l.v, 0);
        d.querySelector('small').textContent = Math.round(l.v / total * 100) + ' %' + (unite ? ' · ' + unite(l.v) : '');
        box.appendChild(d);
    });
}

function calculer() {
    const fin = Date.now(), debut = fin - jours * JOUR, debutPrec = debut - jours * JOUR;
    const act = donnees.filter(h => dans(h, debut, fin + 1));
    const prec = donnees.filter(h => dans(h, debutPrec, debut));
    const ia = indicateurs(act, jours), ip = indicateurs(prec, jours);
    $('periode-texte').textContent = 'Du ' + new Date(debut).toLocaleDateString('fr-BE') + ' au ' + new Date(fin).toLocaleDateString('fr-BE')
        + ' · ' + pluriel(act.length, 'élément') + ' analysé' + (act.length > 1 ? 's' : '') + ' · comparé aux ' + jours + ' jours d\'avant.';
    afficherKpis(ia, ip);
    afficherActivite(act, ia);
    afficherParAgence(act);
    const valides = act.filter(estPublie);
    const parSem = v => fr(v / jours * 7, 1) + ' / sem.';
    barres('par-type', TYPES.map(([k, nom, ico]) => ({ nom: ico + ' ' + nom, v: valides.filter(h => typeDe(h) === k).length })).filter(l => l.v || l.nom.includes('Présentation')).sort((a, b) => b.v - a.v), parSem);
    barres('par-reseau', RESEAUX.map(([k, nom, ico]) => ({ nom: ico + ' ' + nom, v: valides.filter(h => (h.reseaux || ['facebook', 'instagram']).map(String).map(x => x.toLowerCase()).includes(k)).length })), parSem);
    const parJ = JOURS.map((nom, i) => ({ nom, v: valides.filter(h => (new Date(h.cree).getDay() + 6) % 7 === i).length }));
    const meilleur = Math.max(...parJ.map(l => l.v));
    parJ.forEach(l => { l.top = meilleur > 0 && l.v === meilleur; });
    barres('par-jour', parJ, null);
}

/** Admin, « Toutes les agences » : classement des agences sur la période. */
function afficherParAgence(act) {
    const box = $('par-agence');
    box.hidden = !(modeAdmin && cibleAdmin() === TOUTES);
    if (box.hidden) return;
    const tbody = $('par-agence-lignes');
    tbody.innerHTML = '';
    const lignes = agences.map(c => {
        const l = act.filter(h => h._agence === c.email);
        return { c, i: indicateurs(l, jours), derniere: l.reduce((m, h) => String(h.maj || h.cree) > m ? String(h.maj || h.cree) : m, '') };
    }).sort((a, b) => b.i.validees - a.i.validees || b.i.total - a.i.total);
    if (!lignes.length) { tbody.innerHTML = '<tr><td colspan="9" class="muted">Aucune agence.</td></tr>'; return; }
    const max = Math.max(1, ...lignes.map(l => l.i.validees));
    lignes.forEach(({ c, i, derniere }) => {
        const tr = document.createElement('tr');
        tr.tabIndex = 0;
        tr.className = 'ligne-agence';
        tr.title = 'Voir les statistiques de ' + (c.agence || c.email);
        const cell = (txt, label) => { const td = document.createElement('td'); td.textContent = txt; td.dataset.label = label; tr.appendChild(td); return td; };
        const n = cell('', 'Agence');
        n.innerHTML = '<strong></strong><small class="muted"></small>';
        n.querySelector('strong').textContent = c.agence || c.email;
        n.querySelector('small').textContent = c.email;
        const v = cell('', 'Validées');
        v.innerHTML = '<span class="mini-barre"><i></i></span><b></b>';
        v.querySelector('i').style.width = (i.validees / max * 100) + '%';
        v.querySelector('b').textContent = fr(i.validees, 0);
        cell(fr(i.parJour, 2), 'Par jour');
        cell(fr(i.parSemaine, 1), 'Par semaine');
        cell(fr(i.brouillons, 0), 'Brouillons');
        cell(fr(i.rejetees, 0), 'Rejetées');
        cell(i.taux === null ? '—' : Math.round(i.taux * 100) + ' %', 'Taux');
        cell(heuresLisibles(i.gagne), 'Temps gagné');
        cell(derniere ? new Date(derniere).toLocaleDateString('fr-BE') : 'aucune', 'Dernière activité');
        const ouvrir = () => { $('stats-agence').value = c.email; changerAgence(); };
        tr.addEventListener('click', ouvrir);
        tr.addEventListener('keydown', e => { if (e.key === 'Enter') ouvrir(); });
        tbody.appendChild(tr);
    });
}
async function lireDonnees() {
    if (!modeAdmin) return historiquePeriode(jours * 2, undefined, true);
    const cible = cibleAdmin();
    const liste = cible === TOUTES ? agences : agences.filter(c => c.email === cible);
    const parts = await Promise.all(liste.map(c => historiquePeriode(jours * 2, c.email, true)
        .then(l => l.map(h => ({ ...h, _agence: c.email })))
        .catch(e => { console.warn('Statistiques de ' + c.email + ' indisponibles :', e.message); return []; })));
    return parts.flat();
}
function changerAgence() {
    try { localStorage.setItem('euphoria-stats-agence', cibleAdmin()); } catch { /* rien */ }
    const c = agences.find(x => x.email === cibleAdmin());
    document.querySelector('.welcome h1').textContent = '📊 ' + (c ? 'Statistiques : ' + (c.agence || c.email) : 'Statistiques des agences');
    charger();
}
async function charger() {
    $('stats-kpis').innerHTML = '<p class="muted">Chargement…</p>';
    try { donnees = await lireDonnees(); }
    catch (e) { console.error(e); $('stats-kpis').innerHTML = '<p class="err">Statistiques indisponibles (' + e.message + ').</p>'; return; }
    calculer();
}
/* ---------- Taux horaire brut ---------- */
function afficherTaux(admin, vue) {
    const perso = !!tauxPerso;
    $('taux-actuel').textContent = 'Taux utilisé : ' + euros(taux()) + ' brut / h' + (perso ? ' (le vôtre)' : '');
    $('taux-explication').textContent = (admin
        ? 'Pour toutes les agences, le temps gagné est chiffré au salaire minimum d\'un employé d\'agence immobilière en Belgique : '
        : 'Par défaut, le temps gagné est chiffré au salaire minimum d\'un employé d\'agence immobilière en Belgique : ')
        + TAUX_HORAIRE.mensuel.toLocaleString('fr-BE', { style: 'currency', currency: 'EUR' }) + ' brut par mois pour un temps plein (' + TAUX_HORAIRE.source + '), soit ' + euros(TAUX_HORAIRE.defaut) + ' brut de l\'heure.'
        + (admin || vue ? '' : ' Indiquez votre propre taux horaire brut pour une estimation plus juste : il n\'est visible que par vous.');
    $('form-taux').hidden = admin || !!vue;
    $('taux-horaire').value = perso ? tauxPerso : '';
    $('taux-horaire').placeholder = String(TAUX_HORAIRE.defaut).replace('.', ',');
    $('taux-defaut').hidden = !perso;
}
async function changerTaux(valeur) {
    try {
        tauxPerso = await enregistrerTauxHoraire(valeur);
        toast(tauxPerso ? '✅ Taux enregistré : ' + euros(tauxPerso) + ' brut / h.' : 'Retour au salaire minimum du secteur.');
    } catch (e) { console.error(e); toast('Enregistrement impossible (' + (e.code || e.message) + ').', 'err', 6000); return; }
    afficherTaux(false, false);
    if (donnees.length) calculer();
}
function initTaux(admin, vue) {
    afficherTaux(admin, vue);
    $('form-taux').addEventListener('submit', e => {
        e.preventDefault();
        const v = Number(String($('taux-horaire').value).replace(',', '.'));
        if (!(v >= 1 && v <= 500)) { toast('Indiquez un taux horaire brut entre 1 et 500 €.', 'err'); $('taux-horaire').focus(); return; }
        changerTaux(v);
    });
    $('taux-defaut').addEventListener('click', () => changerTaux(null));
}

function choisir(j) {
    jours = Math.min(730, Math.max(1, Math.round(j) || 30));
    document.querySelectorAll('#periode-choix button').forEach(b => b.setAttribute('aria-checked', String(Number(b.dataset.jours) === jours)));
    $('periode-jours').value = jours;
    try { localStorage.setItem('euphoria-stats-jours', jours); } catch { /* rien */ }
    charger();
}

async function init() {
    const s = await ouvrirPage();
    if (s.compte.role === 'admin' && !s.vue) {
        modeAdmin = true;
        document.querySelector('.welcome .eyebrow').textContent = 'Espace admin';
        try { agences = (await listerComptes()).filter(c => c.role !== 'admin' && !c.rattache); } catch (e) { console.error(e); agences = []; }
        const sel = $('stats-agence');
        sel.innerHTML = '<option value="' + TOUTES + '">🏢 Toutes les agences (' + agences.length + ')</option>';
        agences.forEach(c => { const o = document.createElement('option'); o.value = c.email; o.textContent = (c.agence || c.email) + ' — ' + c.email + (c.actif === false ? ' (suspendue)' : ''); sel.appendChild(o); });
        let memo = TOUTES;
        try { memo = localStorage.getItem('euphoria-stats-agence') || TOUTES; } catch { /* rien */ }
        sel.value = agences.some(c => c.email === memo) ? memo : TOUTES;
        sel.addEventListener('change', changerAgence);
        $('stats-agence-champ').hidden = false;
        document.querySelector('.welcome .lead').textContent = 'Ce que les agents ont produit pour vos agences, avec les moyennes sur la période choisie.';
        const c = agences.find(x => x.email === sel.value);
        document.querySelector('.welcome h1').textContent = '📊 ' + (c ? 'Statistiques : ' + (c.agence || c.email) : 'Statistiques des agences');
    }
    if (!modeAdmin) { try { tauxPerso = await lireTauxHoraire(); } catch (e) { console.warn('Taux horaire illisible :', e.message); } }
    initTaux(modeAdmin, s.vue);
    document.querySelectorAll('#periode-choix button').forEach(b => b.addEventListener('click', () => choisir(Number(b.dataset.jours))));
    let minuteur;
    $('periode-jours').addEventListener('input', e => { clearTimeout(minuteur); minuteur = setTimeout(() => { if (Number(e.target.value) > 0) choisir(Number(e.target.value)); }, 500); });
    let j = 30;
    try { j = Number(localStorage.getItem('euphoria-stats-jours')) || 30; } catch { /* rien */ }
    choisir(j);
}
init().catch(e => { if (e.message !== 'redir') { console.error(e); location.replace('connexion.html?erreur=inconnu'); } });
