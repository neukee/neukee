Run after v0.1.0 launch, in three passes. Cap each pass at the top 15 items; list the rest as one-line 'later' entries.

Act as Neukee's Principal Architect, principal reviewer and product engineer.

Your task is to evaluate and improve Neukee's final architecture, scanner,
catalog, CLI, CI integrations and future engine without blindly copying
competitors.

Do not begin implementation during this turn.
Produce a prioritized design and implementation plan, with exact acceptance
criteria and compatibility constraints.

Read first:

- CLAUDE.md
- docs/BRIEF.md
- docs/ARCHITECTURE.md
- docs/SPEC-SCANNER.md
- docs/SPEC-ENGINE.md
- docs/TASKS.md
- docs/PROGRESS.md
- docs/DECISIONS.md
- docs/REVIEW-QUEUE.md
- docs/VALIDATION.md
- README.md
- all existing package manifests and public exports

Objective:

Make Neukee a scalable, independent upgrade-verification platform that can
expand across Node.js, Next.js, frameworks and languages without becoming:

- an AI fixer,
- a generic vulnerability scanner,
- a dashboard-only service,
- a hosted source scanner,
- an auto-fix/codemod service,
- a reimplementation of every competing tool.

Neukee must preserve this product promise:

> Neukee gives repeatable, sourced, local-first evidence about what may break
> in a real upgrade and whether observed behavior changed.

Required review areas:

1. Static upgrade analysis

- Runtime declarations and disagreement.
- Lockfile resolution and package ranges.
- Native-addon compatibility evidence.
- Framework APIs and configuration.
- Source parsing isolation.
- Workspace and monorepo behavior.
- Incremental and fleet scanning.
- Unknown and unsupported states.

2. Evidence quality

- Official source requirements.
- Rule confidence and applicability.
- Positive and negative fixtures.
- Precision and recall measurement.
- False-positive reduction.
- Baseline and suppression management.
- Stable rule IDs.
- Versioned catalog and rule compatibility.

3. Report and audit evidence

- Deterministic JSON.
- Terminal and Markdown reports.
- SARIF integration.
- Dated report evidence.
- Historical report comparison.
- Signed reports.
- Evidence retention options.
- Organization policy enforcement.
- Clear wording for action required, warning, info, unknown and unverified.

4. CI and organization integration

- GitHub Actions.
- GitHub Enterprise Server.
- GitLab.
- Azure DevOps.
- Bitbucket.
- Pull-request comments and required checks.
- Fleet configuration.
- Private package and private registry behavior.
- Offline operation.
- Least-privilege permissions.

5. Catalog and knowledge

- Catalog freshness.
- Catalog versioning.
- Official-source provenance.
- Rule release metadata.
- Conflicts between sources.
- Deprecation versus removal.
- Package compatibility evidence.
- Framework-to-framework interactions.
- Unknown framework or language behavior.

6. Behavioral engine

- Old/new runtime isolation.
- Old/new dependency isolation.
- Customer-owned test execution.
- Behavioral snapshots.
- Environment and external-service boundaries.
- Flaky-test treatment.
- Evidence classification:
  expected,
  action required,
  unexpected,
  insufficient coverage.
- Replay and traffic evidence.
- Performance, memory and concurrency evidence.
- Clear separation from static findings.

7. Scaling

- Framework-neutral detector interfaces.
- Language-neutral discovery and reporting.
- Package-manager-specific resolvers.
- AST parser adapters.
- Rule registry.
- Batch and incremental execution.
- Memory and time budgets.
- Concurrent repository limits.
- Public, private and customer-specific catalog namespaces.
- No core package/schema break unless an ADR explicitly approves it.

Do not blindly copy rivals.

For every proposed feature, state:

- customer problem,
- why Neukee should solve it,
- what Neukee's independently identifiable advantage is,
- whether it belongs in launch, later, or never,
- implementation area,
- compatibility risk,
- tests,
- fixtures,
- dependencies,
- schema changes,
- security and privacy effects,
- measurable acceptance criterion.

Competitive study rules:

- Use public feature descriptions and official documentation only.
- Do not copy competitor names, labels or implementation details as unknown
  or assumptive facts.
- Identify the real customer problem, not merely the competitor's UI.
- Explain where a competitor is strong and whether Neukee should complement,
  not copy or replace, it.
- Do not reproduce proprietary prompts, datasets or interfaces.

Known competitive areas to analyze honestly:

- Renovate
- Dependabot
- coding agents
- codemods
- NodeSource Upgrade Advisor
- AWS Transform
- Moderne
- Sonar
- Semgrep
- Snyk
- Socket
- Speedscale
- Tusk Drift
- Keploy
- MergeWarden
- platform-native migration tools

For every area, answer:

- What does it solve well?
- What does Neukee solve differently?
- What gap can an agent or tool be trusted to solve without Neukee?
- What evidence is Neukee uniquely positioned to provide?
- What is a post-launch feature?
- What must exist before companies can pay for it?
- What must remain forbidden or explicitly out of scope?

Priority model:

Rank work by:

1. crash or security risk,
2. false positive or false negative risk,
3. launch usefulness,
4. measurable evidence quality,
5. real customer demand,
6. implementation burden,
7. dependency and schema risk,
8. long-term moat.

Use this priority:

- P0: no crashes, no source leaks, no false claims, local/no-network integrity.
- P1: accurate launch findings and real-repository validation.
- P2: report, CI and release reliability.
- P3: repeatability, fleet, baselines and audit evidence.
- P4: behavioral engine and broader ecosystem expansion.

Do not propose:

- generic AI fixer behavior,
- automatic repository modification,
- mandatory hosted accounts,
- mandatory source-code uploads,
- automatic telemetry,
- plugin abstractions until at least two real implementations use them,
- runtime dependencies until a decision record is created,
- a core/report schema break without founder approval,
- package-level work unrelated to the selected launch task,
- broad folder reorganization during feature design.

Compatibility gates:

- Preserve action -> cli -> scanner -> core.
- core imports nothing internal.
- Preserve public workspace package names and exports.
- Preserve @neukee/source test/type resolution.
- Preserve repo-relative report paths.
- Preserve CLI commands and exit codes unless explicitly introduced by an ADR.
- Preserve deterministic findings.
- Preserve catalog and fixture ownership.
- Keep all scanned-project code unexecuted.
- Preserve local-first/no-network behavior.
- Keep CLAUDE.md and .claude/ changes prohibited unless explicitly approved.
- Keep task PR boundaries and docs-sync rules.

Output a plan with these sections:

A. Executive verdict

- Where Neukee is strong.
- Where the model is incomplete.
- The smallest set of features required to make V0.1 credible.
- The features that create a defensible moat.
- Features that should wait or remain out of scope.

B. Gap matrix
Columns:

- customer problem,
- Neukee now,
- missing capability,
- rationale,
- priority,
- suggested package/file area,
- schema or dependency impact,
- acceptance test,
- competitive solution and whether Neukee complements or differs.

C. Scaling architecture

- How to add frameworks.
- How to add languages.
- How to add package managers.
- How to add parsers.
- How to add rule namespaces.
- How to add behavioral evidence.
- What stays in core, scanner, CLI and future engine.
- What must remain an external or customer-controlled component.

D. Task sequence

- T-050/T-051 readiness.
- Launch blockers.
- P0/P1 improvements.
- P2/P3 roadmap.
- Explicit stop points.
- Decisions requiring Sreeram.

E. Non-negotiable guardrails

- No copy of rival workflows.
- No automatic network or telemetry.
- No unverified claims.
- No source or machine-path leakage.
- No unsafe behavior or crash.
- No core contract change without approval.
- No implementation before tests and acceptance criteria exist.

After producing the plan, stop. Do not edit files.
Do not create branches.
Do not modify documentation.
Do not add dependencies.
Do not run package-manager installation or build commands.
Ask for approval only for decisions that change core types, schema, CI,
permissions, dependencies, public CLI behavior, release scope or architecture.
