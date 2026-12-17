/* EuphorIA — assistant vocal simulé (mode aperçu / simulation) : aucun appel à n8n ni à OpenAI.
   Le texte écrit est compris avec quelques mots-clés ; la voix, elle, n'est pas transcrite : on le dit. */

export async function repondre({ audio, texte, contexte }) {
    await new Promise(r => setTimeout(r, 400));
    if (audio) return { reponse: '', erreur: 'voix non transcrite (simulation)', message: 'Mode simulation : j\'ai bien reçu votre voix, mais je ne peux pas la comprendre ici. Écrivez votre demande, ou ouvrez la page reliée à n8n pour parler.' };
    const c = contexte || {};
    const t = texte;
    const s = t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    const a = re => re.test(s);
    const d = {
        type: a(/sondage|quiz/) ? 'sondage' : a(/avis|felicitation/) ? 'avis' : a(/presentation/) ? 'presentation' : null,
        avantApres: a(/avant\s*\/?\s*apres/) ? true : a(/tel(le)? quel|sans/) ? false : null,
        sourceVideo: a(/raccourci/) ? 'raccourcir' : null, duree: Number((s.match(/\b(15|30|60)\b/) || [])[1]) || null,
        bienId: (s.match(/\bp\s?\d{2,}\b/) || [null])[0],
        banniere: a(/vendu/) ? 'Vendu' : a(/sans banniere/) ? 'Sans bannière' : a(/nouveau/) ? 'Nouveau' : null,
        meubles: a(/sans meuble/) ? false : a(/meuble/) ? true : null, evenement: null, format: null, description: null
    };
    const ev = (c.evenements || []).find(e => s.includes(e.nom.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')));
    if (ev) { d.type = 'evenement'; d.evenement = ev.cle; }
    if (a(/video/)) { d.format = 'video'; d.type = d.type || 'video'; } else if (a(/photo/)) { d.format = 'photo'; if (!c.etat) d.type = d.type || 'photos'; }
    const envoyer = c.fichierAttendu && a(/^(oui|envoie|ok|rien)/);
    if (!envoyer && (c.fichierAttendu || a(/rends|ajoute/))) d.description = c.fichierAttendu ? t : t.replace(/^.*?(?=rends|ajoute)/i, '').replace(/^./, x => x.toUpperCase());
    const demain = new Date(); demain.setDate(demain.getDate() + 1);
    const p2 = n => String(n).padStart(2, '0');
    const commande = a(/^(stop|merci|arrete)/) ? 'arreter' : a(/recommence|finalement/) && c.etat === 'validation' ? 'recommencer' : envoyer ? 'envoyer'
        : c.etat !== 'validation' ? 'aucune' : a(/programme/) ? 'programmer' : a(/publie/) ? 'publier' : a(/rejette/) ? 'rejeter' : a(/change|rends|ajoute/) ? 'modifier' : 'aucune';
    return {
        transcription: '', commande, demande: d, consigne: commande === 'modifier' ? t : null,
        programmeLe: commande === 'programmer' && a(/demain/) ? demain.getFullYear() + '-' + p2(demain.getMonth() + 1) + '-' + p2(demain.getDate()) + 'T18:30' : null,
        reseaux: null,
        reponse: commande === 'arreter' ? 'D\'accord, à bientôt !' : d.type && !c.etat ? 'D\'accord, je m\'en occupe. (Simulation.)' : 'Dites-moi ce que vous voulez publier : une photo, une vidéo, un sondage, un avis client, un événement ou la présentation d\'un bien.'
    };
}
