/* EuphorIA — traces d'activité de l'agence (V3)
   Les dernières actions sur le site (pages ouvertes, échanges avec l'agent, erreurs) sont gardées
   dans le navigateur, puis jointes à un « Signaler un problème » pour aider EuphorIA à comprendre. */
const MAX = 50;
let cle = null;
const lire = () => { if (!cle) return []; try { return JSON.parse(localStorage.getItem(cle)) || []; } catch { return []; } };

/** À appeler une fois connecté (pas en vue admin). */
export function initTraces(email) {
    if (!email) return;
    cle = 'euphoria-traces-' + String(email).toLowerCase();
    // Erreurs JavaScript de la page : utiles pour un signalement
    window.addEventListener('error', e => tracer('Erreur sur la page : ' + (e.message || 'inconnue'), 'err'));
    window.addEventListener('unhandledrejection', e => tracer('Erreur : ' + ((e.reason && e.reason.message) || e.reason || 'inconnue'), 'err'));
}
/** Ajoute une action. niveau : '' (info), 'ok' ou 'err'. */
export function tracer(texte, niveau = '') {
    if (!cle) return;
    const l = lire();
    const page = location.pathname.split('/').pop().replace('.html', '') || 'index';
    const t = String(texte || '').replace(/\s+/g, ' ').trim().slice(0, 300);
    const der = l[l.length - 1];
    // Pas de doublon immédiat (ex. relances du suivi)
    if (der && der.texte === t && der.page === page && Date.now() - Date.parse(der.t) < 60000) return;
    l.push({ t: new Date().toISOString(), page, texte: t, niveau: niveau || '' });
    try { localStorage.setItem(cle, JSON.stringify(l.slice(-MAX))); } catch { /* stockage plein */ }
}
/** Les « n » dernières actions (de la plus ancienne à la plus récente). */
export function dernieresTraces(n = 20) { return lire().slice(-n); }
