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

## Écarts identifiés avant la livraison suivante

- Urgences. Identité provisoire et fusion, orientation et salles, observation détaillée, sorties avec conclusion médicale, orchestration des admissions et transferts, ponts laboratoire/imagerie/pharmacie et gestion complète des ambulances.
- Comptabilité. Plan comptable de référence, journaux, contrepassations, comptabilisation des écritures validées et autres états financiers, clôtures, comptabilisation automatique, analytique et intégration multidevise. Les nouveaux brouillons portent leur devise USD ou CDF. Les écritures historiques sans devise restent consultables. Le tableau de bord compte les écritures et n’additionne pas leurs montants.
- Intégration. Un flux Executive cloisonné, les événements temps réel, la reprise durable des échecs de facturation et la recette métier sur PostgreSQL restent à mettre en place.

## Admission provisoire, issue du passage et comptabilisation

- Depuis la file des urgences, **Identité inconnue** crée un dossier provisoire avec une référence unique. Le dossier clinique garde le même identifiant après vérification des noms. Si un autre dossier correspond exactement aux nom, prénom et date de naissance, l’API bloque la régularisation et demande un rapprochement supervisé. La prestation d’urgence est proposée à la facturation après régularisation de l’identité.
- Un médecin habilité peut enregistrer la conclusion du passage. L’hospitalisation requiert un séjour actif du même patient et du même site. Un transfert réalisé requiert une destination. La conclusion et l’audit sont enregistrés ensemble. Le module documente le transfert réalisé. Son orchestration reste à intégrer.
- Pour comptabiliser, enregistrer d’abord les comptes dans **Finance → Comptabilité → Plan comptable** et ouvrir la période correspondante. Une personne habilitée distincte du préparateur comptabilise l’écriture déjà validée. La comptabilisation refuse un compte inconnu, une date sans période ouverte et une version obsolète. Le mouvement apparaît alors au grand livre et à la balance.
- Une clôture refuse les périodes avec brouillons, écritures soumises ou écritures validées en attente. Une période clôturée bloque les nouvelles écritures et les modifications sur ses dates. Les périodes d’une organisation ne peuvent pas se chevaucher.
- API ajoutées : `PATCH /api/v1/emergencies/:id/identify`, `PATCH /api/v1/emergencies/:id/disposition`, `POST /api/v1/accounting/entries/:id/post`, `GET/POST /api/v1/accounting/accounts`, `GET/POST /api/v1/accounting/periods`, `POST /api/v1/accounting/periods/:id/close`.
- Migrations de schéma supplémentaires : `1784740000000-AccountingPeriodsAndEmergencyIdentity` et `1784750000000-EmergencyDisposition`. Elles restent à appliquer.

### Contrepassation et reprise de la facturation

- Dans le détail d’une écriture comptabilisée, **Préparer une contrepassation** crée un brouillon lié à l’original, dans la même devise et avec débit et crédit inversés. Il faut fournir un motif et une date de période ouverte. Une contrainte garantit un seul brouillon lié, y compris en cas de requête répétée. Le brouillon suit la validation indépendante avant comptabilisation.
- Dans la file des urgences, **Facturation** affiche l’état dérivé des données enregistrées. Une prestation manquante reste détectable après actualisation et peut être relancée depuis la fiche. L’identifiant du passage sert de référence unique de facturation. Une prestation existante sans tarif se régularise dans la facturation.
- API ajoutées : `POST /api/v1/accounting/entries/:id/reversal` et `PATCH /api/v1/emergencies/:id/retry-billing`.
- Migration supplémentaire : `1784760000000-AccountingReversalLink`, à appliquer avant d’activer la contrepassation.

### Écarts restants après cette livraison

- Urgences : fusion supervisée de dossiers, orientation et salles, parcours d’observation détaillé, orchestration des transferts et des admissions, intégrations des examens, pharmacie, ambulances et relance automatique de la facturation en arrière-plan.
- Comptabilité : exercices et journaux spécialisés, numérotation réglementaire, comptabilisation automatique, rapprochements, auxiliaires, états financiers avancés, analytique, budgets, fiscalité et immobilisations.
- Transverse : événements temps réel, flux Executive et recette sur PostgreSQL.

## Registres de pilotage mobile

Dans **Finance → Comptabilité**, les registres Dépenses, Budget, Investissements et Qualité alimentent les mêmes modules dans Doclyn mobile. La saisie et les modifications sont journalisées. Les dépenses réglées requièrent une date et un justificatif et sont verrouillées. Le registre qualité est accessible aux administrateurs hospitaliers et n’accepte que des catégories structurées. Ces registres consignent des données déclarées. Ils ne déclenchent ni paiement ni écriture comptable.

Routes web : `GET/POST /api/v1/accounting/pilotage/:kind` et `GET/PATCH /api/v1/accounting/pilotage/:kind/:id`. Modification conditionnée à la version en cours. Appliquer la migration `1784780000000-ExecutiveRegisters` avant d’activer ces écrans.
