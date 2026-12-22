# ADR 010 — single root package

Date: 22 December 2026
Status: as built, owner review pending
Requirement: build brief section 2 proposes apps/ and packages/ workspaces.
Context: the code since PR 1 uses one package.json with mobile/, web/, server/ and shared/. The original reason was not recorded.
Decision: keep the current layout during P1. Do not restructure alongside feature work.
Tradeoff: simpler installs and shared screens, but nothing stops client code importing server files. Reviewers must check imports until the split.
Revisit: before the first deployed worker in P2.
Rollback: moving to workspaces changes paths and tooling only, not the database.
