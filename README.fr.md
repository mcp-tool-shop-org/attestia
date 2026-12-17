<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.md">English</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mcp-tool-shop-org/brand/main/logos/Attestia/readme.png" alt="Attestia" width="400">
</p>

<p align="center">
  <a href="https://github.com/mcp-tool-shop-org/Attestia/actions/workflows/ci.yml"><img src="https://github.com/mcp-tool-shop-org/Attestia/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://codecov.io/gh/mcp-tool-shop-org/Attestia"><img src="https://codecov.io/gh/mcp-tool-shop-org/Attestia/graph/badge.svg" alt="codecov"></a>
  <a href="https://mcp-tool-shop-org.github.io/attestia/"><img src="https://img.shields.io/badge/Landing_Page-live-blue" alt="Landing Page"></a>
  <a href="https://opensource.org/license/mit/"><img src="https://img.shields.io/badge/License-MIT-yellow" alt="MIT License"></a>
  <a href="https://scorecard.dev/viewer/?uri=github.com/mcp-tool-shop-org/attestia"><img src="https://api.scorecard.dev/projects/github.com/mcp-tool-shop-org/attestia/badge" alt="OpenSSF Scorecard"></a>
  <a href="https://www.bestpractices.dev/projects/17810"><img src="https://www.bestpractices.dev/projects/17810/badge" alt="OpenSSF Best Practices"></a>
</p>

<p align="center"><strong>Preuve qu’un événement, une transaction ou une transition d’état s’est produit, et qu’elle est liée à une chaîne.</strong></p>

---

## Mission

Nous pensons que l’argent — où qu’il se trouve, quelle que soit sa circulation — mérite le même niveau de rigueur que les systèmes qui l’ont créé. Les contrats intelligents s’exécutent. Les blockchains enregistrent. Mais personne n’en *atteste*.

Attestia propose cette couche pour l’argent : une gouvernance structurée, une comptabilité déterministe et une validation humaine des intentions, sur plusieurs chaînes, pour les organisations et les individus.

Nous ne déplaçons pas votre argent. Nous prouvons ce qui s’est passé, nous limitons ce qui peut se produire et nous rendons les données financières inviolables.

### Ce que nous défendons

- **La vérité avant la rapidité.** Chaque événement financier est enregistré en append-only, peut être rejoué et réconcilié. S’il ne peut pas être prouvé, il ne s’est pas produit.
- **Les humains approuvent, les machines vérifient.** L’IA conseille, les contrats intelligents s’exécutent, mais rien ne se passe sans une autorisation humaine explicite. Jamais.
- **Une gouvernance structurée, pas une gouvernance politique.** Nous ne votons pas sur ce qui est valide. Nous définissons des invariants qui s’appliquent inconditionnellement : l’identité est explicite, la lignée est ininterrompue, l’ordre est déterministe.
- **L’intention n’est pas l’exécution.** Déclarer ce que vous voulez et le faire sont des actes distincts avec des étapes distinctes. L’écart entre eux est l’endroit où réside la confiance.
- **Les chaînes sont des témoins, pas des autorités.** XRPL atteste. Ethereum valide. Mais l’autorité découle de règles structurelles, et non du consensus d’une chaîne.
- **Une infrastructure simple est gagnante.** Le monde n’a pas besoin d’un autre protocole DeFi. Il a besoin de la couche comptable sous-jacente, de l’infrastructure financière qui rend tout le reste fiable.

## Place dans le système

Attestia, Cognate et RepoMesh sont trois produits.

**Attestia** prouve qu’un événement, une transaction ou une transition d’état s’est produit, et lie cette preuve à une chaîne. Le domaine qu’il propose est la vérité financière : coffre-fort personnel, trésorerie d’entreprise et registre. Ses primitives de preuve sont un magasin d’événements en append-only et des preuves de Merkle.

**Cognate** est le domaine de gouvernance IA basé sur ces primitives : lignée des modèles, décisions de politique, capacités des agents et intégrité des invites et des résultats. Il ne conserve pas un deuxième magasin d’événements.

**RepoMesh** est le réseau de publication : événements signés, manifestes de nœuds et horloge de confiance ancrée sur XRPL. Il conserve son propre registre RFC 6962. Il n’utilise pas l’arbre de Merkle d’Attestia.

Cognate appelle Attestia lorsqu’il a besoin d’une preuve, et RepoMesh lorsqu’il a besoin qu’une publication soit vérifiée.

---

## Architecture

Attestia est composé de trois systèmes, une seule vérité :

```
┌─────────────────────────────────────────────────────────┐
│                      ATTESTIA                           │
│                                                         │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐  │
│  │   Personal   │  │     Org      │  │              │  │
│  │    Vault     │  │   Treasury   │  │   Registrum  │  │
│  │              │  │              │  │              │  │
│  │  Observe.    │  │  Distribute. │  │  Govern.     │  │
│  │  Budget.     │  │  Account.    │  │  Attest.     │  │
│  │  Allocate.   │  │  Reconcile.  │  │  Constrain.  │  │
│  └──────┬───────┘  └──────┬───────┘  └──────┬───────┘  │
│         │                 │                 │           │
│         └────────────┬────┘                 │           │
│                      │                      │           │
│              ┌───────┴───────┐              │           │
│              │  Cross-System │◀─────────────┘           │
│              │ Reconciliation│                           │
│              └───────┬───────┘                           │
│                      │                                   │
│              ┌───────┴───────┐                           │
│              │ XRPL Witness  │                           │
│              │  (attestation)│                           │
│              └───────────────┘                           │
└─────────────────────────────────────────────────────────┘
```

| Système | Rôle | Origine |
|--------|------|--------|
| **Personal Vault** | Observation de portefeuille multi-chaînes, budgétisation d’enveloppes, déclaration d’intention | Évolué à partir de NextLedger |
| **Org Treasury** | Paie déterministe, distributions DAO, financement à double validation, grand livre à écriture comptable double | Évolué à partir de Payroll Engine |
| **Registrum** | Registre structurel — 11 invariants, validation à double témoin, attestation XRPL | Inchangé — couche constitutionnelle |

---

## Essayez-le en 2 minutes

Le moyen le plus rapide de comprendre Attestia est de regarder un paiement se dérouler entièrement. La démo interactive exécute le pipeline complet **Intention → Approbation → Exécution → Vérification → Attestation → Preuve** de bout en bout — chaque étape est calculée en temps réel par rapport aux packages de domaine réels (correspondance, hachage, attestation de type XRPL, preuve de Merkle), et non une simulation.

```bash
pnpm install   # Install all dependencies
pnpm build     # Build all packages
pnpm demo      # Walk the full pipeline (~10s, paced for readability)
```

Vous verrez un simple paiement de paie devenir une preuve cryptographique vérifiable de manière indépendante, étape par étape. Ajoutez `--fast` pour ignorer le rythme et l’exécuter instantanément : `pnpm demo --fast` (`pnpm demo --help` répertorie tous les indicateurs).

---

## Schéma de base

Chaque interaction suit un flux :

```
Intent → Approve → Execute → Verify
```

1. **Intention** — Un utilisateur ou un système déclare le résultat souhaité
2. **Approbation** — Registrum valide structurellement ; un humain signe explicitement
3. **Exécution** — La transaction sur la chaîne est soumise
4. **Vérification** — La réconciliation confirme ; XRPL atteste l’enregistrement

Aucune étape n’est facultative. Aucune étape n’est automatisée.

---

## Principes

| Principe | Implémentation |
|-----------|---------------|
| Enregistrements en append-only | Pas de MISE À JOUR, pas de SUPPRESSION — uniquement de nouvelles entrées |
| Fonctionnement en mode sécurisé | Le désaccord arrête le système, il ne se répare jamais silencieusement |
| Relecture déterministe | Les mêmes événements produisent toujours le même état |
| IA uniquement à titre consultatif | L’IA peut analyser, avertir, suggérer — mais ne peut jamais approuver, signer ou exécuter |
| Observation multi-chaînes | Ethereum, XRPL, Solana, L2s — couche de lecture agnostique de la chaîne |
| Identité structurelle | Explicite, immuable, unique — pas biométrique, mais constitutionnelle |

---

## État

Version 2.1.7. 15 packages d’espace de travail, 2 693 tests en CI plus 3 tests de validation de bundle (2 696 au total), 91,0 à 100 % de couverture des instructions par package, tout est vert. Construction en public.

| Package | Tests | Objectif |
|---------|-------|---------|
| `@attestia/types` | 75 | Types de domaine partagés (zéro dépendance) |
| `@attestia/registrum` | 423 | Gouvernance constitutionnelle — 11 invariants, double témoin |
| `@attestia/ledger` | 157 | Moteur d’écriture comptable double en append-only |
| `@attestia/chain-observer` | 306 | Observation multi-chaînes en lecture seule (EVM + XRPL + Solana + L2s) |
| `@attestia/vault` | 93 | Coffre-fort personnel — portefeuilles, budgets, intentions |
| `@attestia/treasury` | 109 | Trésorerie d’entreprise — paie, distributions, étapes de financement |
| `@attestia/reconciler` | 104 | Correspondance croisée 3D + attestation Registrum |
| `@attestia/witness` | 299 | Attestation XRPL sur la chaîne, gouvernance multi-signatures à fonctionnement sécurisé, nouvelle tentative |
| `@attestia/verify` | 273 | Vérification de relecture, preuve de conformité, application des SLA |
| `@attestia/event-store` | 263 | Persistance d’événements en append-only, JSONL, chaîne de hachage, 34 types d’événements |
| `@attestia/proof` | 99 | Arbres de Merkle (RFC 6962), preuves d’inclusion, formatage des preuves d’attestation |
| `@attestia/sdk` | 116 | SDK client HTTP typé avec signature de requête Ed25519 (`attestia-request-v1`) |
| `@attestia/node` | 376 | API REST Hono — persistance durable, requêtes signées Ed25519, authentification, multi-tenant, OpenAPI |
| `@mcptoolshop/attestia` | 3 | Le paquet npm publié : toutes les bibliothèques ci-dessus dans un seul ensemble, avec des exportations de sous-chemin (tests de validation, exécutés par `pnpm test` ; l’exécution de couverture de CI ne les inclut pas) |
| `@attestia/demo` | — | Démo interactive en ligne de commande — présentation complète du pipeline Attestia (privé, sans tests) |

### Nouveautés de la version 2.1

- **2.1.7 : Ed25519, requêtes signées, multi-signature à sécurité renforcée, TLS Compose et gouvernance SPDX.** Ajout d’une signature asymétrique `attestia-request-v1` Ed25519 pour les requêtes sur `@attestia/node` (`ED25519_KEYS`, `SIGNED_REQUESTS_MODE`, vérification du corps canonique JCS, fenêtre de relecture, liaison de l’acteur) et `@attestia/sdk`, configuration de `MultiSigWitness` pour qu’il se ferme en cas d’échec avec `MultiSigRequiredError` en production, sauf si `governance` est configuré, ajout d’une sécurité renforcée pour `docker-compose.tls.yml` + `Caddyfile.tls`, liaison dynamique de `site-config.ts` à `package.json` (`scripts/check-site-version.mjs`), et ajout d’en-têtes SPDX par fichier appliqués par CI (`scripts/check-spdx.mjs`, `MAINTAINERS.md` et `GOVERNANCE.md`).
- **2.1.6 : OpenSSF, amélioration du Scorecard et du fuzzing.** Renforcement de tous les flux de travail GitHub Actions (`permissions: {}`, actions avec SHA fixe, `Dockerfile` avec hachage fixe), extension des suites de fuzz `fast-check` sur `proof`, `vault`, `reconciler`, `node` et `ledger`, et ajout des badges OpenSSF Scorecard + Bonnes pratiques (`#17810`).
- **2.1.2 : récupération en cas de plantage pour le journal des événements.** Si un processus d’écriture est interrompu en cours d’écriture d’une ligne, `JsonlEventStore` ignore la dernière ligne incomplète lors de la réouverture, et sa première écriture en annexe ajoute un saut de ligne afin que les nouveaux événements commencent sur une nouvelle ligne. Le fragment incomplet reste dans le fichier et est ignoré à chaque chargement. Les événements dont `append()` a été renvoyé se trouvent sur le disque. Un événement endommagé au milieu du journal empêche toujours l’ouverture du magasin (`INTEGRITY_VIOLATION`, avec la valeur par défaut `verifyOnLoad: true`). Le fichier README du magasin d’événements indique [ce qui est conservé après une reprise](packages/event-store/README.md).
- **2.1.1 : Zod 4.** La validation s’effectue désormais avec Zod 4.6.7. La formulation des messages de validation intégrés dans `details.issues[].message` et dans `ConfigError` a été modifiée (par exemple, `"Required"` est maintenant `"Invalid input: expected <type>, received undefined"`). Les codes d’erreur, les chemins des problèmes, l’enveloppe d’erreur HTTP et les propres messages d’affinage d’Attestia n’ont pas changé, il faut donc comparer les codes et les chemins, et non le texte des messages.
- **2.1.0 : un journal d’événements durable pour le service.** `ATTESTIA_EVENTS_FILE` ouvre ce fichier en tant que journal d’événements du propriétaire configuré. Si ce n’est pas le cas, le service reste en mémoire. Une entrée `API_KEYS` malformée n’ajoute plus la clé à l’erreur de démarrage.

Consultez [CHANGELOG.md](CHANGELOG.md) pour la liste complète.

### Développement

```bash
pnpm install          # Install all dependencies
pnpm build            # Build all packages
pnpm test             # Run all tests (2,696)
pnpm test:coverage    # Run with coverage reporting
pnpm typecheck        # Type-check all packages
pnpm bench            # Run benchmarks
```

### Tests d’intégration XRPL

Un nœud `rippled` autonome s’exécute dans Docker pour des tests d’intégration déterministes sur la chaîne — pas de dépendance sur un réseau de test, pas de robinet, temps de fermeture du registre inférieur à une seconde.

```bash
docker compose up -d              # Start standalone rippled
pnpm --filter @attestia/witness run test:integration  # Run on-chain round-trip tests
docker compose down               # Stop rippled
```

### Documentation

| Document | Objectif |
|----------|---------|
| [HANDBOOK.md](HANDBOOK.md) | Présentation générale et référence complète du paquet |
| [ROADMAP.md](ROADMAP.md) | Feuille de route du projet, étape par étape |
| [DESIGN.md](DESIGN.md) | Décisions architecturales |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Graphique du paquet, flux de données, modèle de sécurité |
| [REFERENCE_ARCHITECTURE.md](REFERENCE_ARCHITECTURE.md) | Pile à 5 couches, modèles de déploiement, limites de confiance |
| [INTEGRATION_GUIDE.md](INTEGRATION_GUIDE.md) | Intégration de l’API avec des exemples curl + utilisation du SDK |
| [VERIFICATION_GUIDE.md](VERIFICATION_GUIDE.md) | Guide de relecture étape par étape pour les auditeurs |
| [THREAT_MODEL.md](THREAT_MODEL.md) | Analyse STRIDE par composant |
| [CONTROL_MATRIX.md](CONTROL_MATRIX.md) | Mappages menace → contrôle → fichier → test |
| [SECURITY.md](SECURITY.md) | Politique de divulgation responsable |
| [INSTITUTIONAL_READINESS.md](INSTITUTIONAL_READINESS.md) | Liste de contrôle de préparation à l’adoption |
| [PERFORMANCE_BASELINE.md](PERFORMANCE_BASELINE.md) | Benchmarks enregistrés |

---

## Sécurité et portée des données

- **Données auxquelles on accède :** Lecture et écriture des entrées du registre financier, des enregistrements d’attestation et des preuves cryptographiques. Le service écrit son journal d’événements dans le fichier nommé par `ATTESTIA_EVENTS_FILE` lorsqu’il est défini. Se connecte aux nœuds de la blockchain (XRPL) lorsque le module témoin est actif.
- **Données auxquelles on n’accède PAS :** Pas de télémétrie. Pas de stockage des informations d’identification de l’utilisateur. Pas d’analyse tierce.
- **Intégrité sur le disque :** le journal des événements est en append-only et à chaînes de hachage. Une dernière ligne interrompue en cas d’incident est ignorée et le journal reprend ; tout dommage qui rompt la chaîne empêche le stockage de s’ouvrir par défaut.
- **Autorisations requises :** Accès en lecture/écriture aux répertoires de données locaux. Accès réseau uniquement pour l’attestation de la blockchain. Consultez [THREAT_MODEL.md](THREAT_MODEL.md) pour l’analyse STRIDE complète.

## Scorecard

| Porte | État |
|------|--------|
| A. Base de sécurité | PASS |
| B. Gestion des erreurs | PASS |
| C. Documentation pour les opérateurs | PASS |
| D. Hygiène de livraison | PASS |
| E. Identité | PASS |

## Licence

[MIT](LICENSE)

---

Créé par <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
