# Doclyn Hospital Frontend

Frontend Next.js du système hospitalier Doclyn.

## Démarrage local

```bash
pnpm install
pnpm dev --port 3003
```

Application :

```txt
http://localhost:3003/fr
```

## Variables d’environnement

```env
NEXT_PUBLIC_APP_NAME=Doclyn
NEXT_PUBLIC_APP_URL=http://localhost:3003
HOSPITAL_API_URL=http://127.0.0.1:3000
```

En production :

```env
HOSPITAL_API_URL=https://votre-api.com
NEXT_PUBLIC_APP_NAME=Doclyn
```

Le front appelle l’API via :

```txt
/api/proxy/api/v1/*
```

Le proxy Next.js transmet vers `HOSPITAL_API_URL`, à renseigner avec l’origine de `hosto_api`, sans suffixe `/api/v1`.

Déployer la version de `hosto_api` qui prend en charge la rotation atomique et `POST /api/v1/auth/revoke` avant cette version du frontend. Le navigateur appelle le proxy sur la même origine. Le proxy écrit les jetons de session dans des cookies HttpOnly, en HTTPS en production.

Pour trois processus locaux, utiliser Minzoto sur le port 3003, `hosto_api` sur 3000 et `hopital-ai` sur 3002. Dans `hosto_api`, définir `DOCLYN_AI_URL=http://127.0.0.1:3002` et `DOCLYN_AI_API_KEY`. Dans `hopital-ai`, définir `PORT=3002`, la même clé serveur et `DOCLYN_API_URL=http://127.0.0.1:3000/api/v1`. Avec des conteneurs, remplacer les adresses de boucle locale par les adresses accessibles entre services.

Les actions IA cliniques passent par l’API hôpital. La clé reste dans les environnements serveur. Les points de santé sont `GET /api/v1/health/ready` sur l’API hôpital et `GET /health` sur le service IA.

## Connexion

Compte seed par défaut :

```txt
admin@hospital.local
ChangeMe123!
```

À changer immédiatement en production.

## Modules

Le menu affiche uniquement les modules autorisés pour l’utilisateur connecté.

Les permissions sont gérées ici :

```txt
Administration & Sécurité
→ Utilisateurs
→ Nouveau / Modifier
→ Permissions modules
```

L’éditeur de permissions filtre automatiquement les modules selon les rôles sélectionnés.

Exemple :

```txt
RECEPTIONIST
→ Patients
→ Réception
→ Rendez-vous
→ Hospitalisation
→ Assurance
```

## Configuration SMS métier

```txt
Administration & Sécurité
→ Plan vaccination SMS
→ Règles CPN SMS
→ Conseils postpartum SMS
```

Si rien n’est configuré, le backend utilise son plan automatique par défaut.

## Build

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm start
```

## Dépannage

Si l’interface affiche :

```txt
Connexion au serveur indisponible
```

regarder le détail affiché :

```txt
HTTP 500 · GET · /route — Internal server error
```

Puis vérifier côté API :

```bash
pnpm migration:run
```

et les variables :

```env
NEXT_PUBLIC_API_BASE_URL
HOSPITAL_API_URL
DATABASE_URL
REDIS_URL
```

## Documentation complète

Le guide complet API + front + Railway + SMS + permissions est dans :

```txt
/Users/macbookair/work/hospital/README.md
```
