/* EuphorIA — agents testables depuis l'espace client (V3)
   ------------------------------------------------------------------
   Chaque agent a sa page : agent.html?agent=<clé>.
   webhookUrl : URL de PRODUCTION du nœud Webhook n8n de l'agent.
                Vide = mode simulation (journal fictif, aucun appel).
   Réponse attendue de n8n (JSON) :
     { "ok": true,
       "journal": ["ligne 1", "ligne 2", ...],          // facultatif
       "etapes": [{ "cle": "analyse", "message": "..." }],  // facultatif
       "resultat": "Texte final affiché sous le journal" }
*/
export const AGENTS = {
    reseaux: {
        nom: 'Agent réseaux sociaux',
        icone: '📣',
        intro: 'Lancez un test : l\'agent prend un bien, rédige une publication adaptée à chaque réseau et prépare sa diffusion. En mode test, rien n\'est publié.',
        webhookUrl: 'https://goran-ia.app.n8n.cloud/webhook/581a6753-192e-40d7-91f6-18cb163a537d', // URL de production (workflow actif)
        etapes: [
            { cle: 'declenchement', icone: '▶️', titre: 'Déclenchement', detail: 'Test lancé depuis votre espace' },
            { cle: 'donnees', icone: '🏠', titre: 'Récupération du bien', detail: 'Informations et photos du bien' },
            { cle: 'analyse', icone: '🧠', titre: 'Analyse IA', detail: 'Points forts et public cible' },
            { cle: 'redaction', icone: '✍️', titre: 'Rédaction des posts', detail: 'Facebook, Instagram, LinkedIn' },
            { cle: 'diffusion', icone: '📤', titre: 'Préparation de la diffusion', detail: 'Planification (mode test)' },
            { cle: 'rapport', icone: '📋', titre: 'Rapport', detail: 'Résultat dans le journal' }
        ],
        simulation: [
            'Bien sélectionné : maison 3 chambres à Tournai (fictif).',
            'Points forts repérés : jardin, quartier calme, proche des écoles.',
            'Post Facebook rédigé (412 caractères).',
            'Post Instagram rédigé avec 8 hashtags.',
            'Post LinkedIn rédigé, ton professionnel.',
            'Diffusion planifiée demain à 18h00 (non publiée : mode test).'
        ],
        resultatSimulation: 'Test terminé : 3 publications prêtes, aucune n\'a été publiée.'
    },

    // Prêt pour plus tard : renseigner webhookUrl et ajouter une tuile dans espace.html
    // (lien : agent.html?agent=prospection).
    prospection: {
        nom: 'Agent de prospection',
        icone: '🎯',
        intro: 'Lancez un test : l\'agent recherche des propriétaires susceptibles de vendre, les qualifie et prépare un premier message. En mode test, rien n\'est envoyé.',
        webhookUrl: '',
        etapes: [
            { cle: 'declenchement', icone: '▶️', titre: 'Déclenchement', detail: 'Test lancé depuis votre espace' },
            { cle: 'recherche', icone: '🔎', titre: 'Recherche de prospects', detail: 'Sources définies avec l\'agence' },
            { cle: 'qualification', icone: '🧠', titre: 'Qualification IA', detail: 'Score et priorité' },
            { cle: 'message', icone: '✍️', titre: 'Rédaction du message', detail: 'Premier contact personnalisé' },
            { cle: 'envoi', icone: '📤', titre: 'Envoi', detail: 'Mode test : aucun envoi' },
            { cle: 'rapport', icone: '📋', titre: 'Rapport', detail: 'Résultat dans le journal' }
        ],
        simulation: [
            '12 prospects trouvés (fictifs).',
            '4 prospects qualifiés « priorité haute ».',
            '4 messages de premier contact rédigés.',
            'Aucun message envoyé : mode test.'
        ],
        resultatSimulation: 'Test terminé : 4 prospects prioritaires et leurs messages sont prêts.'
    }
};
