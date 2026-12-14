# Deterministic engineering recall

**Status:** Proposal, not implemented functionality. This repository reconstructs
a MASM thesis method for mining ordered multi-word aspects from supplied
microblog CSVs. It does not ingest engineering systems or provide recall.

## Design

Represent source records and derived excerpts with stable source/version
references, event and ingestion times, links, exact identifiers, content hashes,
and ACL metadata. Preserve the original excerpt and its parent record. MASM
motivates ordered sequence evidence, bounded gaps, and support across documents;
these are retrieval features, not a complete search or truth model. Do not
transfer MASM's sentiment gate, noun-only extraction, fixed gap, or
microblog-specific preprocessing.

Orchestrate each query as a deterministic pipeline: normalize query; establish
the caller's authorization scope; exact-match identifiers and quoted terms;
run lexical and semantic retrieval; build time- and link-aware event sequences;
rank, verify, and render cited evidence. Pin pipeline, model, index, and
normalization versions for a run. Where model inference is nondeterministic,
record its outputs so replay does not depend on rerunning it.

Treat recall as a chess-like state search. A state contains the query, selected
evidence, unresolved claims, temporal/entity links, authorization scope, and
remaining search budget. Candidate additions are legal moves only if authorized,
within budget, and traceable to source evidence. Expand a bounded beam of states
to assemble useful chains; stop at fixed depth, candidate, token, or time limits.
This analogy structures search; it does not imply adversarial game strategy or
optimality.

Apply hard constraints before scoring: ACL authorization; source validity and
deletion status; evidence provenance; configured search bounds; and no unsupported
claim in the answer. Rank feasible states using a versioned weighted score for
query coverage, exact-identifier match, lexical/semantic relevance, temporal
coherence, independent-source support, and evidence quality. Penalize
contradictions and unsupported transitions; do not treat frequency as truth.
Make ties deterministic: score, then exact-match count, temporal coherence,
source-independent support, and finally stable source/version ID order. Expose
weights and limits as configuration; scoring is a proposal requiring evaluation,
not a validated quality guarantee.

## Cache, permissions, and evidence

Cache only with keys covering normalized query, principal/authorization scope,
ACL-policy version, source/index version, pipeline configuration, and model
version. Recheck authorization on cache reads and before returning every
citation. ACL changes, revocation, edits, deletions, source refreshes, or policy
and pipeline changes invalidate affected entries; when impact is uncertain,
evict rather than serve stale results. Do not share personalized results across
authorization scopes. Minimize cached sensitive content, set bounded retention,
and audit access.

Before answer construction, verify each cited excerpt against the current
permitted source version, confirm its exact span and timestamp, and check that it
supports the attached claim. Label inference separately from source statements;
retain conflicts and qualify uncertain event ordering. If verification fails,
drop the claim or return an explicit evidence gap rather than fabricate a bridge.
Record a replay bundle containing query, authorized source/version references,
retrieval candidates and scores, state expansions, exclusions, configuration,
verification results, and final citations. Replay must enforce current ACLs;
historical replay must not restore revoked access.

## Generic worked example

Question: why did a service's retries rise after a cache change, and what
resolved them? A session excerpt reports retries and stale lease tokens; a Jira
issue records the incident and suspected renewal failure; a GitLab change
renews leases before retry and rejects expired tokens; a later session reports
recovery. Exact IDs and links connect records; timestamps order the chain.
Verification supports the reported symptom, recorded diagnosis, implemented
change, and reported outcome separately. The answer may summarize that chain
with citations, but must not assert the change caused recovery unless evidence
establishes deployment and causality. Missing deployment evidence remains an
explicit limitation.

## Pilot and evaluation

Pilot read-only on a permission-reviewed, limited sample of session, Jira, and
GitLab records. Compare against semantic top-k retrieval on identical data,
ACLs, and answer generation. Prepare representative cross-source questions and
adjudicated evidence before measurement; do not imply missing corpus data exists.
Measure evidence recall/precision at k, exact-ID resolution, citation and answer
correctness, temporal-order accuracy, conflict handling, freshness, latency,
and ACL leakage (zero tolerance). Test edits, deletion, ACL revocation, cache
invalidation, and replay. Review errors by source and question type. A small
pilot cannot establish production readiness; proceed only with measurable
evidence-quality improvement, acceptable latency, and no access violations.
