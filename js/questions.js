/* EuphorIA — questions de l'agent réseaux sociaux, posées par le site lui-même (V3).
   Le site pose toutes les questions d'un type de publication (propositions + réponse libre), puis envoie
   UNE seule demande à n8n, qui répond tout de suite « reçu ». Le résultat arrive ensuite dans l'historique
   (« En attente », puis « Brouillons ») : le site n'interroge plus n8n en boucle.

   questionLocale(conv, texte) renvoie :
     { rep }   → réponse à afficher, sans appeler n8n (même forme qu'une réponse de n8n) ;
     { envoi } → { etat, texte, donnees } : la demande complète à envoyer à n8n ;
     null      → rien à faire ici (ex. décision sur un aperçu) : on envoie tel quel. */

/** Présentation : nombre de photos du bien (carrousel Instagram : 10 au plus). */
export const PHOTOS_MIN = 4, PHOTOS_MAX = 10;
const sansAccents = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const LIBRE = 'Ou écrivez votre propre réponse…';

/* Propositions de chaque question à choix. valeur = ce que n8n attend. */
const BANNIERES = ['Nouveau', 'Nouveau (sans prix)', 'Vendu', 'Sans bannière'];
const MEUBLES = [{ label: '🛋️ Ajouter des meubles', valeur: 'Ajouter des meubles' }, { label: '📷 Laisser tel quel', valeur: 'Laisser tel quel' }];
const FORMAT_PHOTO = [{ label: '↔️ Avant / Après', valeur: 'Avant / Après' }, { label: '🖼️ Laisser tel quel', valeur: 'Laisser tel quel' }];
const SOURCE_VIDEO = [{ label: '✂️ Raccourcir une vidéo', valeur: 'Raccourcir' }, { label: '🖼️ Créer une vidéo depuis une photo', valeur: 'Photo' }];
const DUREES = ['15', '30', '45', '60', '90'].map(v => ({ label: '⏱️ ' + v + ' s', valeur: v }));
const MUSIQUES = [{ label: '🎵 Dynamique', valeur: 'dynamic' }, { label: '🌿 Calme', valeur: 'calm' }, { label: '💎 Luxe', valeur: 'luxury' }, { label: '💼 Professionnel', valeur: 'professional' },
    { label: '😊 Joyeux', valeur: 'happy' }, { label: '✨ Inspirant', valeur: 'inspiring' }, { label: '🤖 Au choix de l\'IA', valeur: 'auto' }, { label: '🔇 Sans musique', valeur: 'none' }];
const NOMS_MUSIQUE = { dynamic: 'dynamique', calm: 'calme', luxury: 'luxe', professional: 'professionnelle', happy: 'joyeuse', inspiring: 'inspirante', auto: 'choisie par l\'IA', none: 'sans musique' };
const TYPES_AVIS = [{ label: '📸 Story photo', valeur: 'Photo' }, { label: '🎬 Vidéo avis', valeur: 'Video' }];
const DUREES_AVIS = [{ label: '🎞️ Vidéo complète', valeur: '0' }, { label: '⏱️ 30 s', valeur: '30' }, { label: '⏱️ 45 s', valeur: '45' }, { label: '⏱️ 60 s', valeur: '60' }];
const EFFETS = [{ label: '↔️ Avant / Après', valeur: 'Avant / Après' }, { label: '🎞️ Sans avant / après', valeur: 'Sans' }];
const PRECISIONS = [
    { label: '👍 Non, c\'est parfait', valeur: 'Non merci' },
    { label: '💛 Ton chaleureux', remplir: 'Utilise un ton chaleureux et familial.' },
    { label: '🌳 Mettre en avant l\'extérieur', remplir: 'Mets en avant le jardin, la terrasse et le calme du quartier.' },
    { label: '🛋️ Style scandinave', remplir: 'Meubles de style scandinave, bois clair et tons doux.' }
];

/** Lit une réponse écrite à une question à choix. null = pas reconnue. */
function lireChoix(etat, texte) {
    const t = sansAccents(texte);
    const non = /\b(pas|sans|aucun|aucune|non|rien)\b/.test(t);
    switch (etat) {
        case 'presentation_banniere':
            if (/sans prix|pas de prix|prix cache/.test(t)) return 'Nouveau (sans prix)';
            if (/vendu/.test(t)) return 'Vendu';
            if (/nouveau|nouvelle|neuf|new/.test(t)) return 'Nouveau';
            if (/sans|aucune|pas de banniere|rien/.test(t)) return 'Sans bannière';
            return null;
        case 'presentation_meubles':
            if (/tel quel|telles quelles|laisse|pas de meuble|sans meuble|aucun meuble/.test(t)) return 'Laisser tel quel';
            if (/meubl|staging|canape|table|chaise|lit\b|deco|amenag|salon|cuisine|chambre/.test(t) && !/pas de|sans/.test(t)) return 'Ajouter des meubles';
            if (/^(oui|ok|d'accord|ajoute)/.test(t)) return 'Ajouter des meubles';
            if (/^non\b/.test(t)) return 'Laisser tel quel';
            return null;
        case 'photos_format':
            if (/avant|apres|compar/.test(t) && !(non && /avant|apres/.test(t) && /pas d|sans/.test(t))) return 'Avant / Après';
            if (/tel quel|seule|simple|retouch|juste|sans|non/.test(t)) return 'Laisser tel quel';
            return null;
        case 'video_source':
            if (/raccourc|mont|coup|court|existante|ma video|une video/.test(t)) return 'Raccourcir';
            if (/photo|image/.test(t)) return 'Photo';
            return null;
        case 'video_duree': {
            const n = Number((t.match(/\d+/) || [])[0]);
            const m = /minute/.test(t) ? (n || 1) * 60 : n;
            return m >= 10 && m <= 90 ? String(m) : null;
        }
        case 'video_musique':
            // Bouton cliqué : la valeur arrive en anglais (calm, luxury…), elle ne passe pas les mots français ci-dessous.
            if (Object.hasOwn(NOMS_MUSIQUE, t.trim())) return t.trim();
            if (/sans|pas de|aucune|silence|none/.test(t)) return 'none';
            if (/dynami|energi|rythm/.test(t)) return 'dynamic';
            if (/calme|douce|zen|tranquil|relax/.test(t)) return 'calm';
            if (/luxe|chic|elegan|haut de gamme/.test(t)) return 'luxury';
            if (/pro|corporate|serieu/.test(t)) return 'professional';
            if (/joyeu|gai|happy|fun/.test(t)) return 'happy';
            if (/inspir|emoti|epique/.test(t)) return 'inspiring';
            if (/ia|choix|peu importe|auto|tu choisis|comme tu veux/.test(t)) return 'auto';
            return null;
        case 'avis_type':
            if (/vid/.test(t)) return 'Video';
            if (/photo|story|image/.test(t)) return 'Photo';
            return null;
        case 'avis_duree': {
            if (t.trim() === '0' || /complet|entier|tout|sans limite/.test(t)) return '0';   // '0' = bouton « Vidéo complète »
            const n = Number((t.match(/\d+/) || [])[0]);
            const m = /minute/.test(t) ? (n || 1) * 60 : n;
            return m >= 5 && m <= 180 ? String(m) : null;
        }
        case 'video_effet':
            if (/sans|pas d|non/.test(t)) return 'Sans';
            if (/avant|apres|compar|oui/.test(t)) return 'Avant / Après';
            return null;
    }
    return null;
}

/* Questions posées par le site, pour chaque étape. */
function question(etat, d) {
    switch (etat) {
        case 'presentation_banniere':
            return { messages: ['🏠 Mode présentation activé !', 'Quelle bannière faut-il mettre sur la publication ?'], choix: BANNIERES, saisie: LIBRE, etat };
        case 'presentation_meubles':
            return { messages: ['Bannière « ' + d.banniere + ' » notée. Voulez-vous ajouter des meubles sur les photos (home staging virtuel) ou les laisser telles quelles ?'], choix: MEUBLES, saisie: 'Ou décrivez les meubles voulus…', etat };
        case 'presentation_precisions':
            return { messages: ['✍️ Une précision pour l\'IA ? (ton du texte, points à mettre en avant, style des meubles…)', 'Écrivez-la, choisissez une proposition, ou répondez « Non, c\'est parfait ».'], choix: PRECISIONS, saisie: 'Votre précision (facultatif)', etat };
        case 'presentation_photos':
            return {
                messages: ['📸 Ajoutez maintenant les photos du bien (bouton 📎) : de ' + PHOTOS_MIN + ' à ' + PHOTOS_MAX + ' photos. La première sera la première photo affichée sur la publication : vous pourrez changer l\'ordre avant l\'envoi.\n\n✍️ Dans le même message, décrivez le bien : type, commune, surface, chambres, PEB, prix, points forts… L\'IA n\'utilise que ce que vous écrivez.'],
                fichier: 'images', saisie: 'Ex. : Villa 4 chambres à Tournai, 350 m², jardin, PEB B, 598 000 €', etat
            };
        case 'photos_format':
            return { messages: ['🖼️ Mode photo activé !', 'Voulez-vous un montage avant / après avec votre photo, ou seulement la photo retouchée telle quelle ?'], choix: FORMAT_PHOTO, saisie: LIBRE, etat };
        case 'photos_photo':
            return {
                messages: [d.avantApres
                    ? '↔️ C\'est noté, je préparerai un avant / après.\n\n📸 Ajoutez maintenant votre photo (bouton 📎) avec une petite description de ce que vous voulez obtenir, puis envoyez.'
                    : '🖼️ C\'est noté, la photo sera publiée telle quelle.\n\n📸 Ajoutez maintenant votre photo (bouton 📎), avec si vous voulez quelques mots sur le bien pour le texte de la publication, puis envoyez.',
                    TEXTE_IMAGE],
                fichier: 'image', saisie: d.avantApres ? 'Décrivez ce que vous voulez (facultatif)' : 'Quelques mots sur le bien (facultatif)', etat,
                // Photo « telle quelle » : pas de propositions de transformation, elles n'auraient pas de sens.
                choix: d.avantApres ? [
                    { label: '🛋️ Rénover et meubler', remplir: 'Montre à quoi cette pièce pourrait ressembler après rénovation : modernise les murs, le plafond et le sol, puis ajoute quelques meubles pour la rendre chaleureuse et accueillante.' },
                    { label: '☀️ Plus lumineuse', remplir: 'Rends la photo plus lumineuse, avec un ciel bien bleu.' },
                    { label: '🌅 Coucher de soleil', remplir: 'Ajoute une lumière chaude de coucher de soleil.' }
                ] : []
            };
        case 'evenement_photo':
            return {
                messages: ['📅 Mode ' + (d.format === 'video' ? 'vidéo' : 'photo') + ' ' + (d.evenementNom || 'événement') + ' activé !', '📸 Envoyez maintenant une photo du bien (bouton 📎), avec votre demande en légende.',
                    // Photo d'événement : le texte remplace les vœux sous le nom de l'agence
                    ...(d.format === 'video' ? [] : [TEXTE_IMAGE])],
                fichier: 'image', saisie: 'Votre demande (facultatif)', etat,
                choix: [
                    { label: '✨ Ambiance festive', remplir: 'Ajoute une décoration festive discrète aux couleurs de l\'événement.' },
                    { label: '💬 Petit message', remplir: 'Ajoute un petit message de l\'agence pour souhaiter une belle fête.' }
                ]
            };
        case 'sondage_photo':
            return { messages: ['📊 Mode sondage activé !', '📸 Ajoutez une photo du bien (bouton 📎) et écrivez les infos dans la description : le véritable prix, la commune, la surface, le nombre de chambres, le PEB…'], fichier: 'image', saisie: 'Ex. : 598 000 € – villa à Tournai, 350 m², 4 chambres, PEB B', etat };
        case 'avis_photo':
            return { messages: ['📸 Ajoutez la photo des clients devant leur nouvelle maison (bouton 📎) et écrivez en description : Nom, Commune, compte Instagram (facultatif, @ pas nécessaire).\n\nExemple : Sarah & Tom, Tournai, sarahdupont'], fichier: 'image', saisie: 'Nom, Commune, compte Instagram', etat };
        case 'avis_type':
            return { messages: ['⭐ Mode avis clients activé !', 'Que voulez-vous créer ?\n\n📸 Story photo – une story « Félicitations » à partir d\'une photo des clients\n🎬 Vidéo avis – une vidéo « Félicitations » à partir d\'une vidéo des clients (leur voix + musique)'], choix: TYPES_AVIS, saisie: LIBRE, etat };
        case 'avis_duree':
            return { messages: ['🎬 Vidéo avis. Quelle durée maximum ? La vidéo est coupée à la fin d\'une phrase, jamais au milieu.'], choix: DUREES_AVIS, saisie: 'Ou une durée en secondes…', etat };
        case 'avis_video':
            return {
                messages: [(d.duree ? '⏱️ ' + d.duree + ' secondes maximum.' : '🎞️ Vidéo complète.') + '\n\n🎬 Envoyez la vidéo des clients :\n• 📎 en fichier joint (MP4, MOV ou WebM, 500 Mo maximum),\n• ou 🔗 en collant son lien Google Drive (partagé « Tous les utilisateurs disposant du lien »).\n\n✍️ Dans le même message, écrivez : Nom, Commune, compte Instagram (facultatif, @ pas nécessaire)\nExemple : Sarah & Tom, Tournai, sarahdupont\n\n🎵 Facultatif : « musique: calme », « musique: dynamique », « musique: luxe », « musique: professionnel », « musique: joyeux », « musique: inspirant » ou « sans musique ».'],
                fichier: 'video', saisie: 'Nom, Commune, compte Instagram', etat
            };
        case 'video_source':
            return { messages: ['🎬 Mode vidéo activé !', 'Que voulez-vous faire ?'], choix: SOURCE_VIDEO, saisie: LIBRE, etat };
        case 'video_duree':
            return { messages: ['✂️ D\'accord, je vais faire un Reel plus court à partir de votre vidéo. Quelle durée voulez-vous ?'], choix: DUREES, saisie: 'Ou une autre durée (10 à 90 s)…', etat };
        case 'video_musique':
            return { messages: ['⏱️ Reel de ' + d.duree + ' secondes.', '🎵 Quelle musique de fond ? (elle reste toujours sous la voix)'], choix: MUSIQUES, saisie: LIBRE, etat };
        case 'video_lien':
            return {
                messages: ['🎵 Musique : ' + (NOMS_MUSIQUE[d.musiqueChoisie] || 'choisie par l\'IA') + '.\n\n🎬 Envoyez maintenant votre vidéo avec le bouton 📎 (MP4, MOV ou WebM, 500 Mo maximum).\n\n✍️ Ajoutez vos instructions dans le même message si vous voulez (texte à afficher en titre, passages à garder…). Le « Bonjour » du début est toujours gardé.'],
                fichier: 'video', saisie: 'Vos instructions (ex. villa 4 chambres à Tournai, titre : Coup de cœur à Tournai)', etat
            };
        case 'video_effet':
            return { messages: ['🖼️ D\'accord, je vais créer une vidéo à partir de votre photo. Voulez-vous un effet avant / après ?'], choix: EFFETS, saisie: LIBRE, etat };
        case 'video_fichier':
            return {
                messages: [(d.avantApres ? '↔️ C\'est noté, la vidéo montrera l\'avant puis l\'après.' : '🎞️ C\'est noté, sans avant / après.') + '\n\n📸 Ajoutez maintenant votre photo (bouton 📎) avec une petite description de ce que vous voulez, puis envoyez.'],
                fichier: 'image', saisie: 'Décrivez ce que vous voulez (facultatif)', etat,
                choix: [
                    { label: '🛋️ Rénover et meubler', remplir: 'Montre la pièce rénovée et meublée, avec des couleurs chaleureuses.' },
                    { label: '🎥 Caméra lente', remplir: 'Fais un mouvement de caméra lent qui traverse la pièce.' },
                    { label: '🎙️ Voix off', remplir: 'Ajoute une voix off : « La maison de vos rêves vous attend ».' }
                ]
            };
    }
    return null;
}

/** Première question de chaque type de publication. */
const DEBUT = { presentation: 'presentation_banniere', photos: 'photos_format', evenement: 'evenement_photo', sondage: 'sondage_photo', avis: 'avis_type', video: 'video_source' };
/** Étapes où la réponse (photo, vidéo + description) part directement à n8n : c'est la demande complète. */
/** Texte écrit sur l'image (parcours photo) : n8n lit « Texte : … » à la fin de la description ou de la consigne de modification. */
export const TEXTE_IMAGE = '✍️ Pour écrire un texte sur l\'image, ajoutez à la fin de votre description : Texte : suivi de votre texte.\nExemple : « Rends la photo plus lumineuse. Texte : Nouveau à Tournai ! »';

export const ETAPES_FINALES = ['presentation_photos', 'photos_photo', 'evenement_photo', 'sondage_photo', 'avis_photo', 'avis_video', 'video_lien', 'video_fichier'];

const avec = (rep, donnees) => ({ rep: { ...rep, donnees } });
/** Réponse libre non reconnue : on la garde comme précision pour l'IA et on repose la question. */
function precisionPuisQuestion(etat, d, texte) {
    const precisions = [d.precisions, texte].filter(Boolean).join(' — ').slice(0, 5000);
    const q = question(etat, { ...d, precisions });
    return avec({ ...q, messages: ['📝 Noté : « ' + texte + ' » sera transmis à l\'IA.', 'Et pour cette question, que choisissez-vous ?'] }, { precisions });
}

export function questionLocale(conv, texte) {
    const p = conv.parcours, d = conv.donnees || {};
    if (!p || !DEBUT[p]) return null;
    if (!conv.etat) return avec(question(DEBUT[p], d), { precisions: '' });
    switch (conv.etat) {
        case 'presentation_banniere': {
            const v = lireChoix(conv.etat, texte);
            if (!v) return avec({ ...question(conv.etat, d), messages: ['Choisissez une des bannières proposées (le texte d\'une bannière ne peut pas être personnalisé).'] }, {});
            return avec(question('presentation_meubles', { ...d, banniere: v }), { banniere: v });
        }
        case 'presentation_meubles': {
            const v = lireChoix(conv.etat, texte);
            if (!v) return precisionPuisQuestion(conv.etat, d, texte);
            // Une description des meubles voulus est aussi une précision pour l'IA.
            const libre = !MEUBLES.some(m => m.valeur === texte);
            const precisions = libre && v === 'Ajouter des meubles' ? [d.precisions, texte].filter(Boolean).join(' — ') : d.precisions || '';
            return avec(question('presentation_precisions', d), { meubles: v, precisions });
        }
        case 'presentation_precisions': {
            const rien = /^(non( merci)?|rien|c'?est (bon|parfait)|aucune?|ok|parfait)\b/.test(sansAccents(texte));
            const precisions = rien ? d.precisions || '' : [d.precisions, texte].filter(Boolean).join(' — ').slice(0, 5000);
            // Dernière question : les photos du bien et sa description partent ensuite à n8n en une seule demande.
            return avec(question('presentation_photos', { ...d, precisions }), { precisions });
        }
        case 'photos_format': {
            const v = lireChoix(conv.etat, texte);
            if (!v) return precisionPuisQuestion(conv.etat, d, texte);
            return avec(question('photos_photo', { ...d, avantApres: v === 'Avant / Après' }), { avantApres: v === 'Avant / Après' });
        }
        case 'video_source': {
            const v = lireChoix(conv.etat, texte);
            if (!v) return precisionPuisQuestion(conv.etat, d, texte);
            return v === 'Raccourcir'
                ? avec(question('video_duree', d), { source: 'video' })
                : avec(question('video_effet', d), { source: 'photo' });
        }
        case 'video_duree': {
            const v = lireChoix(conv.etat, texte);
            if (!v) return avec({ ...question(conv.etat, d), messages: ['Choisissez une durée, ou écrivez-en une entre 10 et 90 secondes.'] }, {});
            return avec(question('video_musique', { ...d, duree: Number(v) }), { duree: Number(v) });
        }
        case 'video_musique': {
            const v = lireChoix(conv.etat, texte);
            if (!v) return precisionPuisQuestion(conv.etat, d, texte);
            // n8n attend '' quand l'IA choisit la musique
            return avec(question('video_lien', { ...d, musiqueChoisie: v }), { musique: v === 'auto' ? '' : v, musiqueChoisie: v });
        }
        // Avis : pas de précision libre (le texte « Nom, Commune, Instagram » doit rester propre)
        case 'avis_type': {
            const v = lireChoix(conv.etat, texte);
            if (!v) return avec({ ...question(conv.etat, d), messages: ['Choisissez une des deux options : story photo ou vidéo avis.'] }, {});
            return v === 'Photo' ? avec(question('avis_photo', d), { format: 'photo' }) : avec(question('avis_duree', d), { format: 'video' });
        }
        case 'avis_duree': {
            const v = lireChoix(conv.etat, texte);
            if (!v) return avec({ ...question(conv.etat, d), messages: ['Choisissez une durée, ou écrivez un nombre de secondes (ou « vidéo complète »).'] }, {});
            return avec(question('avis_video', { ...d, duree: Number(v) }), { duree: Number(v) });
        }
        case 'video_effet': {
            const v = lireChoix(conv.etat, texte);
            if (!v) return precisionPuisQuestion(conv.etat, d, texte);
            return avec(question('video_fichier', { ...d, avantApres: v === 'Avant / Après' }), { avantApres: v === 'Avant / Après' });
        }
    }
    return null;   // étape finale (photo / vidéo + description) ou décision : envoyée telle quelle à n8n
}
