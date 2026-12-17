/* EuphorIA — micro et voix du navigateur (V3)
   ------------------------------------------------------------------
   ecouter() enregistre une phrase et s'arrête tout seul après un silence ; dire() lit un texte à voix haute.
   Le micro n'est ouvert que pendant l'écoute, et seulement après un clic de l'utilisateur.
   Rappel : les navigateurs n'autorisent le micro qu'en HTTPS ou sur 127.0.0.1 / localhost. */

const SILENCE = 1800;        // silence qui termine la phrase (ms)
const ATTENTE = 8000;        // personne ne parle : on abandonne (ms)
const DUREE_MAX = 60000;     // une prise de parole dure 60 s au plus
const FORMATS = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];

export function microPossible() {
    return !!(window.isSecureContext && navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder);
}
/** Phrase claire pour l'utilisateur quand le micro ne s'ouvre pas. */
export function raisonMicro(e) {
    if (!window.isSecureContext) return 'Le micro ne marche que sur le site en https (ou sur http://127.0.0.1 pour les tests). Vous pouvez écrire votre demande.';
    if (!microPossible()) return 'Ce navigateur ne permet pas d\'utiliser le micro. Vous pouvez écrire votre demande.';
    if (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')) return 'Le micro est bloqué. Autorisez-le avec l\'icône à gauche de l\'adresse du site, puis réessayez. Vous pouvez aussi écrire votre demande.';
    if (e && e.name === 'NotFoundError') return 'Aucun micro trouvé sur cet appareil. Vous pouvez écrire votre demande.';
    return 'Le micro ne s\'ouvre pas (il est peut-être utilisé par un autre programme). Vous pouvez écrire votre demande.';
}

let contexteAudio = null;
let prise = null;            // écoute en cours : { terminer(garder) }

/** À appeler dans le clic : certains navigateurs refusent le son et le micro sinon. */
export function preparer() {
    const C = window.AudioContext || window.webkitAudioContext;
    if (!contexteAudio && C) contexteAudio = new C();
    if (contexteAudio && contexteAudio.state === 'suspended') contexteAudio.resume().catch(() => {});
}

/** Enregistre une phrase. Renvoie { base64, type, duree }, ou null si personne n'a parlé ou si c'est annulé. */
export async function ecouter({ surNiveau = () => {} } = {}) {
    if (prise) return null;
    let annule = false;
    prise = { terminer: () => { annule = true; } };       // arrêt demandé pendant la question « Autoriser le micro ? »
    let flux;
    try {
        flux = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch (e) { prise = null; throw e; }
    if (annule) { flux.getTracks().forEach(t => t.stop()); prise = null; return null; }

    const format = FORMATS.find(f => MediaRecorder.isTypeSupported(f)) || '';
    const morceaux = [];
    let source = null, minuteur = null;
    try {
        preparer();
        const enreg = new MediaRecorder(flux, { ...(format ? { mimeType: format } : {}), audioBitsPerSecond: 32000 });
        enreg.ondataavailable = e => { if (e.data && e.data.size) morceaux.push(e.data); };
        const debut = performance.now();
        const garder = await new Promise((ok, ko) => {
            let fini = false;
            const terminer = g => {
                if (fini) return;
                fini = true;
                enreg.onstop = () => ok(g);
                if (enreg.state === 'inactive') ok(g); else enreg.stop();
            };
            prise = { terminer };
            enreg.onerror = e => ko(e.error || new Error('enregistrement interrompu'));
            flux.getAudioTracks()[0].onended = () => terminer(false);
            enreg.start();

            // Détection de la parole : le volume doit dépasser nettement le bruit de fond de la pièce.
            let analyseur = null, mesures = null;
            if (contexteAudio) {
                source = contexteAudio.createMediaStreamSource(flux);
                analyseur = contexteAudio.createAnalyser();
                analyseur.fftSize = 1024;
                mesures = new Float32Array(analyseur.fftSize);
                source.connect(analyseur);
            }
            let bruit = 0.01, suite = 0, aParle = false, dernier = debut;
            minuteur = setInterval(() => {
                const t = performance.now();
                if (t - debut > DUREE_MAX) return terminer(true);
                if (!analyseur || contexteAudio.state !== 'running') return;   // pas de mesure : l'utilisateur termine lui-même
                analyseur.getFloatTimeDomainData(mesures);
                let somme = 0;
                for (const v of mesures) somme += v * v;
                const volume = Math.sqrt(somme / mesures.length);
                bruit = volume < bruit ? bruit * 0.8 + volume * 0.2 : Math.min(0.02, bruit * 1.002);
                const parle = volume > Math.min(0.05, Math.max(0.012, bruit * 3));
                suite = parle ? suite + 1 : 0;
                if (suite >= 3) { aParle = true; dernier = t; }
                surNiveau(Math.min(1, volume * 8));
                if (aParle && t - dernier > SILENCE) terminer(true);
                else if (!aParle && t - debut > ATTENTE) terminer(false);
            }, 50);
        });
        if (!garder || !morceaux.length) return null;
        const blob = new Blob(morceaux, { type: (enreg.mimeType || format || 'audio/webm').split(';')[0] });
        if (performance.now() - debut < 500 || blob.size < 500) return null;
        return { base64: await enBase64(blob), type: blob.type, duree: Math.round((performance.now() - debut) / 1000) };
    } finally {
        clearInterval(minuteur);
        if (source) source.disconnect();
        flux.getTracks().forEach(t => t.stop());           // le voyant du micro s'éteint
        prise = null;
        surNiveau(0);
    }
}
/** garder = true : la phrase est terminée, on l'envoie ; false : on jette l'enregistrement. */
export function arreterEcoute(garder) { if (prise) prise.terminer(!!garder); }

function enBase64(blob) {
    return new Promise((ok, ko) => {
        const r = new FileReader();
        r.onload = () => ok(String(r.result).split(',')[1] || '');
        r.onerror = () => ko(new Error('enregistrement illisible'));
        r.readAsDataURL(blob);
    });
}

/* ---------- Lecture à voix haute ---------- */
/** On préfère une voix installée sur l'appareil : le texte lu ne part alors chez personne. */
function voixFrancaise() {
    const fr = speechSynthesis.getVoices().filter(v => /^fr/i.test(v.lang));
    return fr.find(v => v.localService && /BE|FR/i.test(v.lang)) || fr.find(v => v.localService) || fr[0] || null;
}
/** Retire les émojis, liens et puces : ils seraient lus à voix haute. */
export function pourLaVoix(texte) {
    return String(texte || '')
        .replace(/https?:\/\/\S+/g, '')
        .replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}️‍•«»]/gu, ' ')
        .replace(/\s*\n+\s*/g, '. ')
        .replace(/\s+/g, ' ').replace(/\s+([.,])/g, '$1').replace(/([.!?:…])\s*\.(?=\s|$)/g, '$1')
        .replace(/^[.\s]+/, '').trim();
}
export function dire(texte) {
    const t = pourLaVoix(texte).slice(0, 400);
    if (!t || !window.speechSynthesis) return Promise.resolve();
    return new Promise(ok => {
        const u = new SpeechSynthesisUtterance(t);
        const v = voixFrancaise();
        if (v) u.voice = v;
        u.lang = v ? v.lang : 'fr-FR';
        u.rate = 1.05;
        // Certains navigateurs n'annoncent pas la fin : on n'attend jamais indéfiniment.
        const garde = setTimeout(() => { speechSynthesis.cancel(); ok(); }, 4000 + t.length * 95);
        u.onend = u.onerror = () => { clearTimeout(garde); ok(); };
        speechSynthesis.cancel();
        speechSynthesis.speak(u);
    });
}
export function seTaire() { if (window.speechSynthesis) speechSynthesis.cancel(); }
if (window.speechSynthesis) speechSynthesis.getVoices();   // lance le chargement des voix
