# Recette hors connexion de Doclyn sur Windows

Utiliser un poste Windows avec la version candidate de l’installateur et un environnement de test peuplé de données fictives. Relever la version et le commit de l’installateur, le profil de droits et l’heure de chaque essai.

1. Installer Doclyn, ouvrir une session et laisser la préparation automatique aboutir. Prévoir un dossier autorisé jamais ouvert et un dossier inaccessible au compte.
2. Couper le réseau, fermer Doclyn, puis le relancer. Vérifier l’indication « Mode hors connexion » et exécuter les scénarios depuis les écrans habituels. Relancer Doclyn avant de reconnecter le poste pour vérifier la persistance des saisies.
3. Rétablir le réseau sans cliquer sur une action de synchronisation. Vérifier les confirmations et le résultat côté serveur. Répéter une fois avec une coupure au milieu de l’envoi. Pour chaque ligne, relever séparément la lecture, l’enregistrement local et le résultat après reconnexion.

| Écran | Lecture ou saisie hors connexion | À vérifier après reconnexion |
| --- | --- | --- |
| Patients et dossier | Ouvrir le dossier jamais consulté. Parcourir identité, consultations, prescriptions, rendez-vous, admissions et spécialités. Vérifier que le dossier non autorisé est inaccessible. | Vérifier la mise à jour du dossier et le retrait de la copie locale si le droit est révoqué. |
| Réception et rendez-vous | Enregistrer une arrivée. Préparer le prochain appel et vérifier que le ticket reste en attente. | Contrôler l’arrivée et confirmer l’appel. Refaire le test avec un changement du prochain ticket pendant la coupure. |
| Consultations et hospitalisation | Ouvrir une consultation éligible, préparer une admission et tester la sortie sur un autre séjour. | Vérifier les dossiers correspondants et l’affichage des refus en cas de modification concurrente. |
| Soins infirmiers | Préparer une note, une tâche et une transmission. Scanner le lot d’une administration planifiée. | Vérifier la reprise des actions et confirmer l’administration après contrôle du lot. Refaire le scan si la version a changé. |
| Laboratoire | Traiter un prélèvement, saisir un résultat puis préparer une validation sur une demande éligible. | Vérifier le prélèvement, la valeur et le statut de validation dans le dossier. |
| Imagerie et PACS | Consulter une image préparée, joindre une image et préparer une signature. | Vérifier que l’image est jointe et que le PACS confirme la signature. Sur un compte rendu modifié pendant la coupure, vérifier l’apparition de la demande de révision. |
| Documents et caisse | Ouvrir un PDF préparé, ajouter une pièce jointe, ouvrir une facture et enregistrer un paiement de test éligible. | Comparer le fichier joint et vérifier le reçu et le solde, avec un seul encaissement. |
| Banque de sang | Préparer une réservation et, pour des poches de test aux étapes appropriées, préparer une délivrance et une administration. | Contrôler la réservation et confirmer les deux étapes sur le serveur. Vérifier qu’un changement de poche invalide le brouillon. |
| Tâches, calendrier et messagerie | Modifier une tâche, vérifier son échéance, créer un canal et envoyer un message. | Contrôler l’attribution, la date, le canal et la présence d’un seul exemplaire du message. |
| Autres écrans activés | Pour chaque écran, relever les données consultables après redémarrage et essayer chaque action autorisée. | Vérifier chaque résultat côté serveur et noter les actions qui exigent encore une connexion. |

La suite SQLite et le contrôle des routes embarquées sont des vérifications automatisées complémentaires. Consigner la recette Windows par écran et par action avant de considérer un module entièrement utilisable hors connexion.
