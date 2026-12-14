/* EuphorIA — admin : toutes les publications des agences au même endroit.
   Lit comptes/{email}/historique de chaque agence (compte principal) sur la période choisie. */
import { exigerCompte, deconnecter, listerComptes, APERCU } from './auth.js';
import { historiquePeriode } from './services.js';
import { installerCloche } from './cloche.js';
import { initTraces, tracer } from './traces.js';

const $ = id => document.getElementById(id);
const ETIQUETTES = { brouillon: '📝 Brouillon', publie: '✅ Publiée', programme: '🗓 Programmée', rejete: '✕ Rejetée' };
const ICONES = { presentation: '🏠', photos: '📸', sondage: '📊', video: '🎬', evenement: '📅', avis: '⭐' };
const RESEAUX = { facebook: 'Facebook', instagram: 'Instagram', linkedin: 'LinkedIn', tiktok: 'TikTok', google: 'Google' };
const PAR_PAGE = 60;
const ap = APERCU ? '&apercu=admin' : '';

let agences = [], toutes = [], affichees = 0, cleCharge = '';

const echapper = t => String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const sansAccents = t => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const dateH = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString('fr-BE', { day: 'numeric', month: 'short', year: 'numeric' }) + ' · ' + d.toLocaleTimeString('fr-BE', { hour: '2-digit', minute: '2-digit' }); };
const quand = h => h.statut === 'programme' && h.programme ? h.programme : (h.maj || h.cree);
const images = h => ((h.apercu || {}).images || []).map(i => typeof i === 'string' ? i : i && (i.url || i.src)).filter(u => /^https:\/\//.test(u || ''));
const video = h => { const v = (h.apercu || {}).video; const u = v && (typeof v === 'string' ? v : v.url || v.src); return /^https:\/\//.test(u || '') ? u : ''; };
const titre = h => h.titre || (h.apercu || {}).titre || h.type || 'Publication';
const texte = h => String((h.apercu || {}).texte || '');

async function charger() {
    const jours = Number($('f-periode').value) || 30;
    const cle = String(jours);
    if (cle === cleCharge) return filtrer();
    $('pubs').innerHTML = '<p class="muted">Chargement des publications…</p>';
    const parts = await Promise.all(agences.map(c => historiquePeriode(jours, c.email)
        .then(l => l.map(h => ({ ...h, _agence: c })))
        .catch(e => { console.warn('Historique de ' + c.email + ' illisible :', e.message); return []; })));
    toutes = parts.flat().sort((a, b) => String(quand(b)).localeCompare(String(quand(a))));
    cleCharge = cle;
    remplirTypes();
    filtrer();
}
function remplirTypes() {
    const sel = $('f-type'), avant = sel.value;
    const types = [...new Set(toutes.map(h => h.type).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'fr'));
    sel.innerHTML = '<option value="">Tous les types</option>' + types.map(t => '<option>' + echapper(t) + '</option>').join('');
    sel.value = types.includes(avant) ? avant : '';
}
function liste() {
    const ag = $('f-agence').value, st = $('f-statut').value, re = $('f-reseau').value, ty = $('f-type').value;
    const q = sansAccents($('f-recherche').value.trim());
    return toutes.filter(h => (!ag || h._agence.email === ag) && (!st || h.statut === st) && (!re || (h.reseaux || []).includes(re)) && (!ty || h.type === ty)
        && (!q || q.split(/\s+/).every(m => sansAccents([titre(h), texte(h), h._agence.agence, h.type, h.par].join(' ')).includes(m))));
}
function filtrer() {
    const l = liste();
    // Compteurs par statut (sur la sélection, sans le filtre de statut)
    const st = $('f-statut').value;
    $('f-statut').value = '';
    const base = liste();
    $('f-statut').value = st;
    const n = s => base.filter(h => h.statut === s).length;
    $('pub-kpis').innerHTML = [['', '📰', base.length, 'au total'], ['publie', '✅', n('publie'), 'publiées'], ['programme', '🗓', n('programme'), 'programmées'], ['brouillon', '📝', n('brouillon'), 'brouillons'], ['rejete', '✕', n('rejete'), 'rejetées']]
        .map(([k, i, v, lib]) => '<button type="button" class="stat stat-lien' + (st === k ? ' actif' : '') + '" data-statut="' + k + '"><span class="stat-ico" aria-hidden="true">' + i + '</span><strong>' + v + '</strong><small>' + lib + '</small></button>').join('');
    $('pub-kpis').querySelectorAll('[data-statut]').forEach(b => b.addEventListener('click', () => { $('f-statut').value = b.dataset.statut; filtrer(); }));
    affichees = 0;
    $('pubs').innerHTML = '';
    $('pub-resultat').textContent = l.length + ' publication' + (l.length > 1 ? 's' : '') + ' · ' + agences.length + ' agence' + (agences.length > 1 ? 's' : '');
    if (!l.length) { $('pubs').innerHTML = '<p class="doc-vide">Aucune publication ne correspond à ces filtres.</p>'; $('pub-plus').hidden = true; return; }
    afficherSuite(l);
}
function afficherSuite(l = liste()) {
    l.slice(affichees, affichees + PAR_PAGE).forEach(h => $('pubs').appendChild(carte(h)));
    affichees = Math.min(l.length, affichees + PAR_PAGE);
    $('pub-plus').hidden = affichees >= l.length;
    $('pub-plus').textContent = 'Afficher plus (' + (l.length - affichees) + ' restantes)';
}
function carte(h) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pub-carte';
    const img = images(h)[0];
    b.innerHTML = '<span class="pub-vignette" aria-hidden="true"></span><span class="pub-corps"><span class="pub-agence"></span><strong></strong><small class="pub-extrait"></small>'
        + '<span class="pub-pied"><span class="hist-statut"></span><small class="muted"></small></span></span>';
    const v = b.querySelector('.pub-vignette');
    if (img) { const im = document.createElement('img'); im.src = img; im.alt = ''; im.loading = 'lazy'; im.referrerPolicy = 'no-referrer'; v.appendChild(im); }
    else v.textContent = video(h) ? '🎬' : ICONES[h.parcours] || '📝';
    if (images(h).length > 1) v.insertAdjacentHTML('beforeend', '<span class="pub-nb">' + images(h).length + '</span>');
    b.querySelector('.pub-agence').textContent = '🏢 ' + (h._agence.agence || h._agence.email);
    b.querySelector('strong').textContent = titre(h);
    b.querySelector('.pub-extrait').textContent = texte(h).replace(/\s+/g, ' ').slice(0, 120) || (h.type || '');
    const st = b.querySelector('.hist-statut');
    st.className = 'hist-statut ' + h.statut;
    st.textContent = ETIQUETTES[h.statut] || h.statut;
    b.querySelector('.pub-pied small').textContent = dateH(quand(h)) + ((h.reseaux || []).length ? ' · ' + h.reseaux.map(r => RESEAUX[r] || r).join(', ') : '');
    b.addEventListener('click', () => ouvrir(h));
    return b;
}
function ouvrir(h) {
    const c = h._agence;
    $('d-agence').textContent = '🏢 ' + (c.agence || c.email) + ' — ' + c.email;
    $('d-titre').textContent = titre(h);
    const st = $('d-statut');
    st.className = 'hist-statut ' + h.statut;
    st.textContent = ETIQUETTES[h.statut] || h.statut;
    $('d-infos').textContent = [h.type, h.statut === 'programme' && h.programme ? 'programmée pour le ' + dateH(h.programme) : 'mise à jour le ' + dateH(h.maj || h.cree),
        h.par && h.par !== c.email ? 'par ' + h.par : '', (h.reseaux || []).length ? 'réseaux : ' + h.reseaux.map(r => RESEAUX[r] || r).join(', ') : ''].filter(Boolean).join(' · ');
    const m = $('d-media');
    m.innerHTML = '';
    const vid = video(h);
    if (vid) { const el = document.createElement('video'); el.src = vid; el.controls = true; el.preload = 'metadata'; m.appendChild(el); }
    images(h).forEach(u => { const a = document.createElement('a'); a.href = u; a.target = '_blank'; a.rel = 'noopener'; const im = document.createElement('img'); im.src = u; im.alt = ''; im.loading = 'lazy'; im.referrerPolicy = 'no-referrer'; a.appendChild(im); m.appendChild(a); });
    m.hidden = !m.children.length;
    $('d-texte').textContent = texte(h) || '(pas de texte enregistré pour cet élément)';
    $('d-voir').href = 'agent.html?agent=reseaux&vue=' + encodeURIComponent(c.email) + ap;
    $('d-stats').href = 'statistiques.html' + (APERCU ? '?apercu=admin' : '');
    $('dlg-pub').showModal();
}

async function init() {
    const s = await exigerCompte({ admin: true });
    $('user-email').textContent = s.user.email;
    $('logout').addEventListener('click', deconnecter);
    $('back').href = 'admin.html' + (APERCU ? '?apercu=admin' : '');
    if (APERCU) $('apercu-note').hidden = false;
    installerCloche();
    initTraces(s.user.email);
    tracer('Ouvre « Publications des agences »');
    document.body.classList.remove('loading');
    agences = (await listerComptes()).filter(c => c.role !== 'admin' && !c.rattache).sort((a, b) => (a.agence || '').localeCompare(b.agence || '', 'fr'));
    $('f-agence').innerHTML = '<option value="">Toutes les agences</option>' + agences.map(c => '<option value="' + echapper(c.email) + '">' + echapper((c.agence || c.email) + (c.actif === false ? ' (suspendue)' : '')) + '</option>').join('');
    const p = new URLSearchParams(location.search);
    if (p.get('agence') && agences.some(c => c.email === p.get('agence'))) $('f-agence').value = p.get('agence');
    $('f-periode').addEventListener('change', charger);
    ['f-agence', 'f-statut', 'f-reseau', 'f-type'].forEach(id => $(id).addEventListener('change', filtrer));
    $('f-recherche').addEventListener('input', filtrer);
    $('pub-plus').addEventListener('click', () => afficherSuite());
    document.querySelectorAll('[data-fermer]').forEach(b => b.addEventListener('click', () => b.closest('dialog').close()));
    await charger();
}
init().catch(e => { if (e.message !== 'redir') { console.error(e); $('pubs').innerHTML = '<p class="err">Chargement impossible : ' + echapper(e.message) + '</p>'; } });
