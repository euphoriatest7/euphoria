/* EuphorIA — agents testables depuis l'espace client (V3)
   ------------------------------------------------------------------
   Chaque agent a sa page : agent.html?agent=<clé>.
   webhookUrl : URL de PRODUCTION du nœud Webhook n8n de l'agent.
                Vide = mode simulation (journal fictif, aucun appel).
   Deux modes :
     - mode 'conversation' : échange type Telegram (voir js/agent.js) ;
     - sinon, mode « test » : étapes animées + journal.
   Réponse attendue de n8n en mode « test » (JSON) :
     { "ok": true,
       "journal": ["ligne 1", "ligne 2", ...],          // facultatif
       "etapes": [{ "cle": "analyse", "message": "..." }],  // facultatif
       "resultat": "Texte final affiché sous le journal" }
*/
/* Catalogue des agents vendus dans les contrats.
   L'admin coche, pour chaque agence, les agents inclus dans son contrat (avec une date de fin facultative).
   « cle » = identifiant stocké dans Firestore (comptes/{email}.agents.{cle}) et utilisé par agent.html?agent={cle}. */
/* Temps gagné estimé (en minutes) par publication validée, par rapport à un travail fait à la main
   (Canva, Facebook / Instagram, montage…). Utilisé par la page Statistiques ; à ajuster si besoin. */
export const TEMPS_GAGNE = {
    presentation: 35,       // texte, hashtags, bandeau, carrousel, publication
    photos: 80,             // avant / après (home staging virtuel)
    evenement: 27,          // visuel et texte aux couleurs de l'événement
    sondage: 17,            // question, 4 réponses, story
    video: 60,              // raccourcir une vidéo en reel
    videoPhoto: 85,         // vidéo créée à partir d'une photo
    avis: 15,               // story « Félicitations »
    deuxReseaux: 5,         // publié sur Facebook ET Instagram au bon format
    programmation: 5,       // publication programmée
    modification: 5         // chaque version modifiée par l'agent
};

export const CATALOGUE = [
    { cle: 'email', nom: 'Agent e-mail', icone: '🤖' },
    { cle: 'reseaux', nom: 'Agent réseaux sociaux', icone: '📣' },
    { cle: 'rdv', nom: 'Agent rendez-vous', icone: '📅' }
];

/** Simulation du sondage : lit le prix dans la description (« 598 000 € », « 598.000 », « 598k »…)
 *  et fabrique 4 réponses dont la bonne, à une place au hasard. Même logique que le nœud Code proposé pour n8n. */
function sondagePrix(texte) {
    const t = String(texte || '').replace(/\u00a0/g, ' ');
    // On garde le plus grand montant trouvé (≥ 10 000), pour ne pas prendre « 350 m² » pour le prix.
    let best = null;
    for (const m of t.matchAll(/(\d{1,3}(?:[ .’']\d{3})+|\d+(?:[.,]\d+)?)\s*(k\b)?\s*(€|euros?\b|eur\b)?/gi)) {
        let v = Number(m[1].replace(/[ .’']/g, '').replace(',', '.'));
        if (m[2]) v *= 1000;
        if (v >= 10000 && (!best || v > best.v)) best = { v, brut: m[0] };
    }
    if (!best) return null;
    const prix = best.v;
    const arrondi = v => Math.round(v / 5000) * 5000;
    const fmt = v => '€ ' + v.toLocaleString('de-DE');
    // Place de la bonne réponse tirée au hasard (A, B, C ou D) : autant de faux prix en dessous qu'au-dessus selon le tirage.
    const dessous = Math.floor(Math.random() * 4);
    const faux = [0.88, 0.78, 0.70].slice(0, dessous).concat([1.09, 1.17, 1.27].slice(0, 3 - dessous)).map(k => arrondi(prix * k));
    const options = [...new Set([prix, ...faux])].sort((a, b) => a - b);
    const detail = t.replace(best.brut, ' ').replace(/\b(le )?(vrai |véritable )?prix( demandé)?\s*(est|:)?/gi, ' ')
        .replace(/\s+/g, ' ').replace(/^[\s,;:–-]+|[\s,;:–-]+$/g, '');
    return {
        question: 'Selon vous, quel est le prix demandé ?',
        detail: detail.length > 3 ? detail.charAt(0).toUpperCase() + detail.slice(1) : '',
        options: options.map(fmt), bonne: options.indexOf(prix), prix
    };
}

export const AGENTS = {
    // Agent réseaux sociaux = agent de prospection (un seul agent n8n).
    // Mode « conversation » : remplace le bot Telegram (start → choix → questions).
    reseaux: {
        nom: 'Agent réseaux sociaux',
        icone: '📣',
        intro: 'Choisissez le type de publication ou parlez à Euphoria, puis répondez à ses questions.',
        mode: 'conversation',
        // Bloc « Comptes connectés » : réseaux connectés via Zernio (géré par n8n).
        reseauxSociaux: true,
        // Réseaux proposés aux agences (clés Zernio) : 'facebook', 'instagram', 'linkedin'.
        reseauxDisponibles: ['facebook', 'instagram'],
        // Assistant vocal « Parler à Euphoria » (js/assistant.js) : demande la branche « assistant » dans le workflow n8n.
        assistantVocal: true,
        // Boutons affichés en haut de la page. « valeur » est le texte envoyé à n8n
        // (il remplace le « start » + menu de Telegram).
        actions: [
            { valeur: 'Présentation', parcours: 'presentation', icone: '🏠', detail: 'Présenter un bien' },
            { valeur: 'Photos', parcours: 'photos', icone: '📸', detail: 'Publier des photos' },
            { valeur: 'Sondage', parcours: 'sondage', icone: '📊', detail: 'Lancer un sondage' },
            { valeur: 'Vidéo', parcours: 'video', icone: '🎬', detail: 'Publier une vidéo' },
            { valeur: 'Avis clients', parcours: 'avis', icone: '⭐', detail: 'Story « Félicitations »' }
        ],
        // Événements (calendrier belge, comme le calendrier de l'agent de Rahul) : la page affiche les « nbEvenements » prochains,
        // recalculés chaque jour, avec un bouton « Voir tous » pour les 12 prochains mois.
        // Date fixe : mois + jour. Date variable : regle = 'paques' (+ decalage en jours), 'dimanche' (n-ième dimanche du mois),
        // 'lundi-perdu' (1er lundi après le 6 janvier) ou 'black-friday' (lendemain du 4e jeudi de novembre).
        // « souhait » : phrase écrite sur la photo après le nom de l'agence (si l'agent ne la connaît pas déjà).
        // Un clic envoie donnees.evenement (clé), evenementNom, icone, format ('photo' | 'video'), date, voeux et souhait.
        evenements: [
            { cle: 'jour-de-l-an', nom: 'Jour de l\'An', icone: '🎆', mois: 1, jour: 1, voeux: 'Bonne année ! Que cette nouvelle année vous mène vers la maison de vos rêves. 🎆', souhait: 'vous souhaite une Bonne Année !' },
            { cle: 'epiphanie', nom: 'Épiphanie', icone: '👑', mois: 1, jour: 6, voeux: 'Belle Épiphanie ! Qui aura la fève cette année ? 👑', souhait: 'vous souhaite une joyeuse Épiphanie !' },
            { cle: 'lundi-perdu', nom: 'Lundi perdu', icone: '🐰', regle: 'lundi-perdu', voeux: 'Joyeux Lundi perdu ! Bon appétit pour le lapin et les galettes. 🐰', souhait: 'vous souhaite un joyeux Lundi Perdu !' },
            { cle: 'chandeleur', nom: 'Chandeleur', icone: '🥞', mois: 2, jour: 2, voeux: 'Joyeuse Chandeleur ! Une crêpe pour fêter votre future maison ? 🥞', souhait: 'vous souhaite une joyeuse Chandeleur !' },
            { cle: 'saint-valentin', nom: 'Saint-Valentin', icone: '💝', mois: 2, jour: 14, voeux: 'Bonne Saint-Valentin ! Trouvez le nid douillet idéal à deux. 💝', souhait: 'vous souhaite une joyeuse Saint-Valentin !' },
            { cle: 'mardi-gras', nom: 'Mardi gras (carnaval)', icone: '🎭', regle: 'paques', decalage: -47, voeux: 'Joyeux carnaval ! 🎭', souhait: 'vous souhaite un joyeux Mardi Gras !' },
            { cle: 'printemps', nom: 'Printemps', icone: '🌷', mois: 3, jour: 20, voeux: 'Le printemps est là : la saison idéale pour visiter ! 🌷', souhait: 'vous souhaite un beau printemps !' },
            { cle: 'paques', nom: 'Pâques', icone: '🐣', regle: 'paques', voeux: 'Joyeuses Pâques de la part de toute l\'équipe ! 🐣', souhait: 'vous souhaite de Joyeuses Pâques !' },
            { cle: 'fete-travail', nom: 'Fête du Travail', icone: '🛠️', mois: 5, jour: 1, voeux: 'Belle Fête du Travail à tous ! 🛠️', souhait: 'vous souhaite une belle Fête du Travail !' },
            { cle: 'fete-iris', nom: 'Fête de l\'Iris (Bruxelles)', icone: '🌸', mois: 5, jour: 8, voeux: 'Belle Fête de l\'Iris à tous les Bruxellois ! 🌸', souhait: 'vous souhaite une belle Fête de l\'Iris !' },
            { cle: 'fete-meres', nom: 'Fête des mères', icone: '💐', regle: 'dimanche', mois: 5, n: 2, voeux: 'Bonne fête à toutes les mamans ! 💐', souhait: 'souhaite une bonne fête à toutes les mamans !' },
            { cle: 'fete-peres', nom: 'Fête des pères', icone: '👔', regle: 'dimanche', mois: 6, n: 2, voeux: 'Bonne fête à tous les papas ! 👔', souhait: 'souhaite une bonne fête à tous les papas !' },
            { cle: 'fete-flandre', nom: 'Fête de la Communauté flamande', icone: '🦁', mois: 7, jour: 11, voeux: 'Belle fête de la Communauté flamande ! 🦁', souhait: 'vous souhaite une belle Fête de la Communauté flamande !' },
            { cle: 'fete-nationale', nom: 'Fête nationale', icone: '🇧🇪', mois: 7, jour: 21, voeux: 'Bonne fête nationale ! 🇧🇪', souhait: 'vous souhaite une belle Fête nationale !' },
            { cle: 'assomption', nom: 'Assomption', icone: '🌻', mois: 8, jour: 15, voeux: 'Belle fête du 15 août ! 🌻', souhait: 'vous souhaite une belle fête de l\'Assomption !' },
            { cle: 'rentree', nom: 'Rentrée', icone: '🎒', mois: 9, jour: 1, voeux: 'Bonne rentrée ! Et si c\'était l\'année du déménagement ? 🎒', souhait: 'vous souhaite une bonne rentrée !' },
            { cle: 'fetes-wallonie', nom: 'Fêtes de Wallonie', icone: '🎊', regle: 'dimanche', mois: 9, n: 3, voeux: 'Bonnes Fêtes de Wallonie ! 🎊', souhait: 'vous souhaite de belles Fêtes de Wallonie !' },
            { cle: 'fete-federation', nom: 'Fête de la Fédération Wallonie-Bruxelles', icone: '🐓', mois: 9, jour: 27, voeux: 'Belle fête de la Fédération Wallonie-Bruxelles ! 🐓', souhait: 'vous souhaite une belle Fête de la Fédération Wallonie-Bruxelles !' },
            { cle: 'octobre-rose', nom: 'Octobre rose', icone: '🎀', mois: 10, jour: 1, voeux: 'En octobre, notre agence soutient la lutte contre le cancer du sein. 🎀', souhait: 'soutient Octobre Rose' },
            { cle: 'halloween', nom: 'Halloween', icone: '🎃', mois: 10, jour: 31, voeux: 'Joyeux Halloween ! Ici, les seules maisons hantées sont celles qu\'on n\'a pas encore vendues. 🎃', souhait: 'vous souhaite un joyeux Halloween !' },
            { cle: 'toussaint', nom: 'Toussaint', icone: '🕯️', mois: 11, jour: 1, voeux: 'En ce jour de Toussaint, nous avons une pensée pour vous et vos proches. 🕯️', souhait: 'pense à vous en ce jour de Toussaint' },
            { cle: 'armistice', nom: 'Armistice', icone: '🌺', mois: 11, jour: 11, voeux: '11 novembre : nous nous souvenons. 🌺', souhait: 'se souvient – 11 novembre' },
            { cle: 'fete-roi', nom: 'Fête du Roi', icone: '👑', mois: 11, jour: 15, voeux: 'Belle Fête du Roi ! 👑', souhait: 'vous souhaite une belle Fête du Roi !' },
            { cle: 'fete-germanophone', nom: 'Fête de la Communauté germanophone', icone: '🎗️', mois: 11, jour: 15, voeux: 'Belle fête de la Communauté germanophone ! 🎗️', souhait: 'vous souhaite une belle Fête de la Communauté germanophone !' },
            { cle: 'black-friday', nom: 'Black Friday', icone: '🛍️', regle: 'black-friday', voeux: 'Black Friday : et si la meilleure affaire de l\'année était une maison ? 🛍️', souhait: 'vous souhaite un excellent Black Friday !' },
            { cle: 'saint-nicolas', nom: 'Saint-Nicolas', icone: '🎅', mois: 12, jour: 6, voeux: 'Joyeuse Saint-Nicolas ! 🎅', souhait: 'vous souhaite une joyeuse Saint-Nicolas !' },
            { cle: 'noel', nom: 'Noël', icone: '🎄', mois: 12, jour: 25, voeux: 'Toute l\'équipe vous souhaite un joyeux Noël ! 🎄', souhait: 'vous souhaite un Joyeux Noël !' },
            { cle: 'nouvel-an', nom: 'Réveillon du Nouvel An', icone: '🥂', mois: 12, jour: 31, voeux: 'Bon réveillon ! Que la nouvelle année vous mène vers la maison de vos rêves. 🥂', souhait: 'vous souhaite un excellent Réveillon !' }
        ],
        nbEvenements: 3,
        // Événements locaux (carnaval, ducasse, braderie…) trouvés par l'IA selon la commune de l'agence :
        // gérés par le même workflow que l'agent (actions evenements_lister / _chercher / _ajouter / _retirer).
        // Laisser vide pour utiliser webhookUrl ; sinon, adresse d'un workflow séparé.
        evenementsWebhookUrl: '',
        webhookUrl: 'https://goran-ia.app.n8n.cloud/webhook/f4df2577-c42a-44f5-849e-ebe72423ac40', // URL de production (workflow publié)
        // Simulation (si webhookUrl est vide ou en mode aperçu) : reproduit le début du bot Telegram.
        conversationSimulee: {
            // Photos : comme sur Telegram (« Photo mode on! »), une photo + une petite description de ce qu'on veut obtenir.
            // Avis clients : une photo des clients devant leur nouvelle maison + « Nom, Commune, @instagram ».
            'Avis clients': {
                messages: ['⭐ Mode avis clients activé !', '📸 Ajoutez la photo des clients devant leur nouvelle maison (bouton 📎) et écrivez en description : Nom, Commune, @instagram (facultatif).\n\nExemple : Sarah & Tom, Tournai, @sarahdupont'],
                fichier: 'image',
                saisie: 'Nom, Commune, @instagram',
                etat: 'avis_photo'
            },
            avis_photo: (texte, d, fichier) => {
                const parties = texte.replace(/@[A-Za-z0-9._]+/g, '').split(/[,;\n]/).map(x => x.trim()).filter(Boolean);
                const tags = texte.match(/@[A-Za-z0-9._]+/g) || [];
                const manque = [!fichier && 'la photo', !parties[0] && 'le nom des clients', !parties[1] && 'la commune'].filter(Boolean);
                if (manque.length) return { messages: ['⚠️ Il manque : ' + manque.join(', ') + '. Renvoyez la photo avec : Nom, Commune, @instagram (facultatif).'], fichier: 'image', saisie: 'Nom, Commune, @instagram', etat: 'avis_photo' };
                return {
                    messages: ['✅ Votre story « Félicitations » est prête. (Simulation : la story n\'a pas été dessinée.)'],
                    apercu: {
                        texte: 'FÉLICITATIONS ' + parties[0] + ' pour votre nouvelle maison à ' + parties[1] + ' ! ' + tags.join(' '),
                        images: [{ url: fichier.dataUrl, legende: 'Story' }],
                        contenu: ['1 story (visible 24 h)'],
                        banniere: 'Sans bannière',
                        reseaux: ['Facebook', 'Instagram']
                    },
                    etat: 'validation'
                };
            },
            // Vidéo : 1) source (raccourcir une vidéo / créer depuis une photo),
            // 2a) durée du montage puis la vidéo, ou 2b) avant / après ? puis la photo, 3) aperçu.
            'Vidéo': {
                messages: ['🎬 Mode vidéo activé !', 'Que voulez-vous faire ?'],
                choix: [{ label: '✂️ Raccourcir une vidéo', valeur: 'Raccourcir' }, { label: '🖼️ Créer une vidéo depuis une photo', valeur: 'Photo' }],
                etat: 'video_source'
            },
            video_source: texte => texte === 'Raccourcir'
                ? {
                    messages: ['✂️ D\'accord, je vais faire un montage plus court de votre vidéo. Quelle durée voulez-vous ?'],
                    choix: [{ label: '⏱️ 15 s', valeur: '15' }, { label: '⏱️ 30 s', valeur: '30' }, { label: '⏱️ 60 s', valeur: '60' }],
                    etat: 'video_duree',
                    donnees: { source: 'video' }
                }
                : texte === 'Photo'
                    ? {
                        messages: ['🖼️ D\'accord, je vais créer une vidéo à partir de votre photo. Voulez-vous un effet avant / après ?'],
                        choix: [{ label: '↔️ Avant / Après', valeur: 'Avant / Après' }, { label: '🎞️ Sans avant / après', valeur: 'Sans' }],
                        etat: 'video_effet',
                        donnees: { source: 'photo' }
                    }
                    : { messages: ['Choisissez une des deux options.'], choix: [{ label: '✂️ Raccourcir une vidéo', valeur: 'Raccourcir' }, { label: '🖼️ Créer une vidéo depuis une photo', valeur: 'Photo' }], etat: 'video_source' },
            video_duree: texte => ['15', '30', '60'].includes(texte)
                ? {
                    messages: ['⏱️ Montage de ' + texte + ' secondes.\n\n🎬 Envoyez maintenant votre vidéo avec le bouton 📎 (MP4, MOV ou WebM, 500 Mo maximum).\n\n✍️ Ajoutez vos instructions dans le même message (texte à afficher, ambiance de la musique…).'],
                    fichier: 'video',
                    saisie: 'Vos instructions (ex. villa 4 chambres à Tournai, musique dynamique)',
                    etat: 'video_lien',
                    donnees: { duree: Number(texte) }
                }
                : { messages: ['Choisissez une durée.'], choix: [{ label: '⏱️ 15 s', valeur: '15' }, { label: '⏱️ 30 s', valeur: '30' }, { label: '⏱️ 60 s', valeur: '60' }], etat: 'video_duree' },
            video_lien: (texte, d, fichier) => fichier || /https?:\/\/drive\.google\.com\/\S+/i.test(texte)
                ? {
                    messages: ['Voici votre montage de ' + d.duree + ' secondes' + (fichier ? '' : ' à partir de votre lien Google Drive') + '. (Simulation : aucune vidéo n\'a été montée.)'],
                    apercu: {
                        texte: '🎬 Visite express de ce bien !\n📩 Contactez-nous pour organiser une visite.\n#Immobilier #Visite #Reel',
                        images: [],
                        ...(fichier ? { video: { url: fichier.dataUrl, legende: '▶ Montage ' + d.duree + ' s' } } : {}),
                        contenu: ['1 reel de ' + d.duree + ' secondes'],
                        banniere: 'Sans bannière',
                        reseaux: ['Facebook', 'Instagram']
                    },
                    etat: 'validation'
                }
                : { messages: ['🎬 Il me faut votre vidéo : ajoutez-la avec le bouton 📎, avec vos instructions si vous voulez.'], fichier: 'video', saisie: 'Vos instructions', etat: 'video_lien' },
            video_effet: texte => ['Avant / Après', 'Sans'].includes(texte)
                ? {
                    messages: [(texte === 'Sans' ? '🎞️ C\'est noté, sans avant / après.' : '↔️ C\'est noté, la vidéo montrera l\'avant puis l\'après.')
                        + '\n\n📸 Ajoutez maintenant votre photo (bouton 📎) avec une petite description de ce que vous voulez, puis envoyez.'],
                    fichier: 'image',
                    saisie: 'Décrivez ce que vous voulez (facultatif)',
                    choix: [
                        { label: '🛋️ Rénover et meubler', remplir: 'Montre la pièce rénovée et meublée, avec des couleurs chaleureuses.' },
                        { label: '🎥 Caméra lente', remplir: 'Fais un mouvement de caméra lent qui traverse la pièce.' },
                        { label: '🎙️ Voix off', remplir: 'Ajoute une voix off : « La maison de vos rêves vous attend ».' }
                    ],
                    etat: 'video_fichier',
                    donnees: { avantApres: texte === 'Avant / Après' }
                }
                : { messages: ['Choisissez une des deux options.'], choix: [{ label: '↔️ Avant / Après', valeur: 'Avant / Après' }, { label: '🎞️ Sans avant / après', valeur: 'Sans' }], etat: 'video_effet' },
            video_fichier: (texte, d, fichier) => {
                const depuisVideo = d.source === 'video';
                if (!fichier) return { messages: [depuisVideo ? 'Il me faut votre vidéo : cliquez sur 📎 pour l\'ajouter.' : 'Il me faut une photo : cliquez sur 📎 pour l\'ajouter.'], fichier: depuisVideo ? 'video' : 'image', saisie: 'Description (facultatif)', etat: 'video_fichier' };
                return depuisVideo
                    ? {
                        messages: ['Voici votre montage de ' + d.duree + ' secondes. (Simulation : la vidéo n\'a pas été raccourcie.)'],
                        apercu: {
                            texte: '🎬 Visite express de ce bien !\n📩 Contactez-nous pour organiser une visite.\n#Immobilier #Visite #Reel',
                            video: { url: fichier.dataUrl, legende: '▶ Montage ' + d.duree + ' s' },
                            contenu: ['1 reel de ' + d.duree + ' secondes'],
                            banniere: 'Sans bannière',
                            reseaux: ['Facebook', 'Instagram']
                        },
                        etat: 'validation'
                    }
                    : {
                        messages: ['Voici votre vidéo' + (d.avantApres ? ' avec l\'avant / après' : '') + '. (Simulation : la photo n\'a pas été animée.)'],
                        apercu: {
                            texte: '✨ Découvrez ce que cette pièce pourrait devenir !\n📩 Contactez-nous pour un devis gratuit.\n#Rénovation #Immobilier #AvantAprès',
                            images: [{ url: fichier.dataUrl, legende: d.avantApres ? '▶ Vidéo avant / après (aperçu)' : '▶ Vidéo (aperçu)' }],
                            contenu: ['1 reel de 15 secondes' + (d.avantApres ? ' avec effet avant / après' : '')],
                            banniere: 'Sans bannière',
                            reseaux: ['Facebook', 'Instagram']
                        },
                        etat: 'validation'
                    };
            },
            // Sondage (quiz « Devinez le prix » en story) : une photo du bien + son véritable prix dans la description.
            // L'agent fabrique 4 réponses (A-D) dont la bonne, puis l'aperçu.
            'Sondage': {
                messages: ['📊 Mode sondage activé !', '📸 Ajoutez une photo du bien (bouton 📎) et indiquez son véritable prix dans la description (vous pouvez ajouter quelques infos : ville, surface…), puis envoyez.'],
                fichier: 'image',
                saisie: 'Le véritable prix, ex. : 598 000 € – villa à Tournai, 350 m²',
                etat: 'sondage_photo'
            },
            sondage_photo: (texte, d, fichier) => {
                const redemander = msg => ({ messages: [msg], fichier: 'image', saisie: 'Le véritable prix, ex. : 598 000 €', etat: 'sondage_photo' });
                if (!fichier) return redemander('Il me faut une photo du bien : cliquez sur 📎 pour l\'ajouter, avec le prix en description.');
                const sondage = sondagePrix(texte);
                if (!sondage) return redemander('Je n\'ai pas trouvé de prix dans votre description. Renvoyez la photo avec le prix, par exemple « 598 000 € ».');
                return {
                    messages: ['Voici votre sondage : la question en story, puis la réponse 1 minute après. (Simulation.)'],
                    apercu: {
                        texte: '🏡 Petit jeu du jour : devinez le prix de ce bien !\n👉 Votez en story, la réponse arrive dans 1 minute.\n#Immobilier #Quiz #DevinezLePrix',
                        images: [{ url: fichier.dataUrl, legende: '' }],
                        sondage,
                        contenu: ['2 stories (la question, puis la réponse 1 minute après)', '1 carrousel (2 visuels + légende)'],
                        banniere: 'Sans bannière',
                        reseaux: ['Facebook', 'Instagram']
                    },
                    etat: 'validation',
                    donnees: { prix: sondage.prix }
                };
            },
            // Photos : 1) avant / après ou tel quel ?            // Photos : 1) avant / après ou tel quel ? 2) une photo + une petite description, 3) l'aperçu.
            'Photos': {
                messages: [
                    '🖼️ Mode photo activé !',
                    'Voulez-vous un montage avant / après avec votre photo, ou seulement la photo retouchée telle quelle ?'
                ],
                choix: [
                    { label: '↔️ Avant / Après', valeur: 'Avant / Après' },
                    { label: '🖼️ Laisser tel quel', valeur: 'Laisser tel quel' }
                ],
                etat: 'photos_format'
            },
            photos_format: texte => ['Avant / Après', 'Laisser tel quel'].includes(texte)
                ? {
                    messages: [(texte === 'Avant / Après' ? '↔️ C\'est noté, je préparerai un avant / après.' : '🖼️ C\'est noté, la photo sera publiée telle quelle.')
                        + '\n\n📸 Ajoutez maintenant votre photo (bouton 📎) avec une petite description de ce que vous voulez obtenir, puis envoyez.'],
                    fichier: 'image',
                    saisie: 'Décrivez ce que vous voulez (facultatif)',
                    // « remplir » préremplit la description : l'agence peut ensuite la modifier avant d'envoyer.
                    choix: [
                        { label: '🛋️ Rénover et meubler', remplir: 'Montre à quoi cette pièce pourrait ressembler après rénovation : modernise les murs, le plafond et le sol, puis ajoute quelques meubles pour la rendre chaleureuse et accueillante.' },
                        { label: '☀️ Plus lumineuse', remplir: 'Rends la photo plus lumineuse, avec un ciel bien bleu.' },
                        { label: '🌅 Coucher de soleil', remplir: 'Ajoute une lumière chaude de coucher de soleil.' }
                    ],
                    etat: 'photos_photo',
                    donnees: { avantApres: texte === 'Avant / Après' }
                }
                : { messages: ['Choisissez une des deux options.'], choix: [{ label: '↔️ Avant / Après', valeur: 'Avant / Après' }, { label: '🖼️ Laisser tel quel', valeur: 'Laisser tel quel' }], etat: 'photos_format' },
            photos_photo: (texte, d, fichier) => fichier
                ? {
                    messages: ['Voici votre photo retouchée' + (d.avantApres ? ', avec l\'avant / après' : '') + '. (Simulation : la photo n\'a pas été modifiée.)'],
                    apercu: {
                        titre: '',
                        texte: '✨ Transformez votre espace !\nDécouvrez comment moderniser votre pièce avec des couleurs chaleureuses et des meubles accueillants.\n📩 Contactez-nous pour un devis gratuit\n#Rénovation #Intérieur #Décoration #Maison #Aménagement #Confort',
                        // Avant / après : photo d'origine + photo retouchée + montage. Tel quel : la photo retouchée seule.
                        images: d.avantApres
                            ? [{ url: fichier.dataUrl, legende: 'Photo originale' }, { url: fichier.dataUrl, legende: 'Après' }, { url: fichier.dataUrl, legende: 'Avant / Après' }]
                            : [{ url: fichier.dataUrl, legende: '' }],
                        banniere: 'Sans bannière',
                        reseaux: ['Facebook', 'Instagram']
                    },
                    etat: 'validation'
                }
                : { messages: ['Il me faut une photo : cliquez sur 📎 pour l\'ajouter.'], fichier: 'image', saisie: 'Décrivez ce que vous voulez (facultatif)', etat: 'photos_photo' },
            'Événement': (texte, d) => ({
                messages: [
                    '📅 Mode ' + (d.format === 'video' ? 'vidéo' : 'photo') + ' ' + d.evenementNom + ' activé !',
                    '📸 Envoyez maintenant une photo du bien (bouton 📎), avec votre demande en légende.',
                    d.format === 'video' ? '✨ J\'en ferai une vidéo sur le thème ' + d.evenementNom + '.' : '✨ J\'ajouterai un thème ' + d.evenementNom + ' à votre photo.'
                ],
                fichier: 'image',
                saisie: 'Votre demande (facultatif), ex. : ajoute de la neige',
                etat: 'evenement_photo'
            }),
            evenement_photo: (texte, d, fichier) => fichier
                ? {
                    messages: ['Voici votre ' + (d.format === 'video' ? 'vidéo' : 'photo') + ' ' + d.evenementNom + '. (Simulation : la photo n\'a pas été retouchée.)'],
                    apercu: {
                        titre: d.icone + ' ' + d.evenementNom + ' à l\'agence',
                        texte: (d.voeux || 'Joyeuses fêtes ! ✨') + (texte ? '\n(Demande : ' + texte + ')' : ''),
                        images: [fichier.dataUrl],
                        banniere: 'Sans bannière',
                        reseaux: ['Facebook', 'Instagram']
                    },
                    etat: 'validation'
                }
                : { messages: ['Il me faut une photo du bien : cliquez sur 📎 pour l\'ajouter.'], fichier: 'image', saisie: 'Votre demande (facultatif)', etat: 'evenement_photo' },
            'Présentation': { messages: ['Quelle bannière faut-il mettre sur la publication ?'], choix: ['Nouveau', 'Nouveau (sans prix)', 'Vendu', 'Sans bannière'], etat: 'presentation_banniere' },
            // Demande complète du site : photos du bien + description (texte), bannière et meubles déjà choisis.
            presentation_photos: (texte, d, fichier) => {
                const ban = d.banniere || 'Sans bannière', meubles = d.meubles === 'Ajouter des meubles';
                const photos = fichier && fichier.photos ? fichier.photos.map(p => p.dataUrl) : [];
                return {
                    messages: ['Voici l\'aperçu de la présentation (' + photos.length + ' photos, bannière : ' + ban + ', ' + (meubles ? 'avec meubles ajoutés' : 'photos telles quelles') + '). Vérifiez-la, puis validez.'
                        + (meubles ? ' (Simulation : aucun meuble n\'a vraiment été ajouté.)' : '')],
                    apercu: {
                        titre: 'Présentation du bien',
                        texte: (ban === 'Vendu' ? '✅ Vendu !' : ban.startsWith('Nouveau') ? '🏡 Nouveau bien à vendre !' : '🏡 À vendre') + '\n' + (texte || '') + '\nContactez-nous pour en savoir plus.',
                        images: photos,
                        banniere: ban,
                        reseaux: ['Facebook', 'Instagram']
                    },
                    etat: 'validation'
                };
            },
            presentation_banniere: texte => ({
                messages: ['Bannière « ' + texte + ' » notée. Voulez-vous ajouter des meubles sur les photos (home staging virtuel) ou les laisser telles quelles ?'],
                choix: [
                    { label: '🛋️ Ajouter des meubles', valeur: 'Ajouter des meubles' },
                    { label: '📷 Laisser tel quel', valeur: 'Laisser tel quel' }
                ],
                etat: 'presentation_meubles',
                donnees: { banniere: texte }
            }),
            presentation_meubles: (texte, d) => {
                if (!['Ajouter des meubles', 'Laisser tel quel'].includes(texte)) {
                    return { messages: ['Choisissez une des deux options.'], choix: [{ label: '🛋️ Ajouter des meubles', valeur: 'Ajouter des meubles' }, { label: '📷 Laisser tel quel', valeur: 'Laisser tel quel' }], etat: 'presentation_meubles' };
                }
                const meubles = texte === 'Ajouter des meubles';
                const ban = d.banniere || 'Sans bannière';
                const sansPrix = ban !== 'Nouveau';
                const intro = ban === 'Vendu' ? '✅ Vendu !' : ban.startsWith('Nouveau') ? '🏡 Nouveau bien à vendre !' : '🏡 À vendre';
                return {
                    messages: ['Voici l\'aperçu de la présentation du bien ' + d.bienId + ' (bannière : ' + ban + ', ' + (meubles ? 'avec meubles ajoutés' : 'photos telles quelles') + '). Vérifiez-la, puis validez.'
                        + (meubles ? ' (Simulation : aucun meuble n\'a vraiment été ajouté.)' : '')],
                    apercu: {
                        titre: 'Maison 3 chambres avec jardin – Tournai',
                        texte: intro + '\nBelle maison familiale de 3 chambres, jardin exposé sud, quartier calme proche des écoles.' + (meubles ? '\n🛋️ Découvrez-la meublée et prête à vivre.' : '') + '\n📍 Tournai' + (sansPrix ? '' : ' · 💶 285 000 €') + '\nContactez-nous pour en savoir plus.',
                        images: [],
                        banniere: ban,
                        reseaux: ['Facebook', 'Instagram']
                    },
                    etat: 'validation',
                    donnees: { meubles }
                };
            },
            // Étape commune à tous les parcours : Publier / Modifier / Programmer / Rejeter.
            validation: (texte, d) => texte === 'Modifier'
                ? {
                    messages: ['C\'est noté : « ' + d.consigne + ' ». Voici la nouvelle version. (Simulation : le texte n\'a pas vraiment été réécrit.)'],
                    apercu: {
                        titre: d.apercuActuel.titre,
                        texte: d.apercuActuel.texte + '\n\n✏️ Modifié : ' + d.consigne,
                        banniere: d.banniere,
                        reseaux: ['Facebook', 'Instagram']
                    },
                    etat: 'validation'
                }
                : texte === 'Valider'
                ? { messages: ['C\'est publié ! (Simulation : rien n\'a été publié.)'], fin: true }
                : texte === 'Programmer'
                    ? { messages: ['C\'est programmé pour le ' + new Date(d.programmeLe).toLocaleString('fr-BE', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) + '. (Simulation : rien n\'a été programmé.)'], fin: true }
                    : { messages: ['Publication rejetée.'], fin: true }
        }
    }

    /* Modèle pour un futur agent en mode « test » (étapes animées + journal) :
    autre: {
        nom: 'Nom de l\'agent', icone: '🤖', intro: '…', webhookUrl: '',
        etapes: [{ cle: 'declenchement', icone: '▶️', titre: 'Déclenchement', detail: '…' }],
        simulation: ['ligne de journal fictive'], resultatSimulation: '…'
    } */
};

/* Valeur du temps gagné (statistiques) : taux horaire brut par défaut = salaire minimum d'un employé d'agence
   immobilière en Belgique (commission paritaire 323, classe 1, 0 an d'ancienneté) : 2 260,15 € brut / mois au 01/01/2026,
   pour un temps plein de 38 h / semaine (38 × 52 / 12 = 164,67 h / mois) → 13,73 € brut / heure.
   À mettre à jour à chaque indexation du barème. L'agence peut remplacer ce taux par le sien. */
export const TAUX_HORAIRE = { defaut: 13.73, mensuel: 2260.15, source: 'CP 323, classe 1, au 01/01/2026' };
