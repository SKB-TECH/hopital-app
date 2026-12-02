# Urgences et comptabilité dans le portail hospitalier

## Périmètre livré

- Urgences sous **Clinique**. Tableau de bord, file paginée ordonnée par priorité et heure d’arrivée, création d’un passage pour un patient identifié, suivi de la prise en charge, missions d’ambulance en consultation.
- Comptabilité sous **Finance**. Tableau de bord par état, registre consultable et formulaire de lignes débit/crédit pour les brouillons. L’API valide la date, les comptes saisis, l’équilibre et l’état de l’écriture avant l’enregistrement. Les écritures comptabilisées sont en lecture seule.
- Périmètre hospitalier dérivé de la session. La file et son tableau de bord appliquent le périmètre des patients. Les autorisations explicites par site limitent la file et le tableau de bord. Le registre comptable actuel est à l’échelle de l’organisation.
- Lors de la création d’un passage, l’enregistrement et l’affectation au dossier patient sont dans la même transaction. La tentative de tarification suit la transaction. Si la tarification échoue, l’interface indique que le passage est enregistré et que la facturation doit être régularisée.

## Triage et revue comptable

- Dans **Clinique → Urgences → File des urgences**, ouvrir le détail d’un passage actif. Le formulaire relève les constantes, les observations et la priorité choisie par le professionnel. Chaque triage et retriage conserve l’ancienne priorité, l’auteur et l’heure. L’API refuse les modifications concurrentes à partir d’une version obsolète.
- Dans **Finance → Comptabilité → Écritures comptables**, préparer un brouillon en USD ou CDF et le soumettre depuis sa fiche. Un autre utilisateur habilité le valide ou le renvoie avec un motif. Le changement d’état et son événement d’audit sont enregistrés dans une même transaction. **Validée** est un état avant comptabilisation.
- Le grand livre et la balance se basent sur les lignes numériques des écritures comptabilisées avec devise connue. Les écritures historiques sans devise restent visibles dans le registre. Les écritures au seul statut **Validée** ne figurent pas dans ces rapports.
- Migrations de schéma requises : `1784720000000-AccountingReview` et `1784730000000-EmergencyTriageHistory`. Elles n’ont pas été appliquées ici.

## Contrats utilisés

| Route API | Utilisation |
|---|---|
| GET /api/v1/emergencies/dashboard | Comptages des passages accessibles par état |
| GET et POST /api/v1/emergencies | File paginée et admission d’un patient identifié |
| GET et PATCH /api/v1/emergencies/:id | Consultation et mise à jour du passage |
| GET et PATCH /api/v1/emergencies/:id/triage | Historique paginé et enregistrement d’un triage |
| GET /api/v1/emergencies/ambulances | Consultation des missions |
| GET /api/v1/accounting/dashboard | Comptages des écritures par état |
| GET /api/v1/accounting/ledger et /api/v1/accounting/trial-balance | Mouvements comptabilisés exploitables, filtre de compte et dates, balance par devise |
| GET et POST /api/v1/accounting/entries | Registre et création d’un brouillon |
| GET et PATCH /api/v1/accounting/entries/:id | Consultation et modification d’un brouillon |
| POST /api/v1/accounting/entries/:id/{submit,validate,return} | Soumission, validation indépendante et retour motivé |

## Écarts au cahier des charges

- Urgences. Identité provisoire et fusion, orientation et salles, observation détaillée, sorties avec conclusion médicale, orchestration des admissions et transferts, ponts laboratoire/imagerie/pharmacie et gestion complète des ambulances.
- Comptabilité. Plan comptable de référence, journaux, contrepassations, comptabilisation des écritures validées et autres états financiers, clôtures, comptabilisation automatique, analytique et intégration multidevise. Les nouveaux brouillons portent leur devise USD ou CDF. Les écritures historiques sans devise restent consultables. Le tableau de bord compte les écritures et n’additionne pas leurs montants.
- Intégration. Un flux Executive cloisonné, les événements temps réel, la reprise durable des échecs de facturation et la recette métier sur PostgreSQL restent à mettre en place.
