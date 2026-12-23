# ADR 012 — the AI assistant is built early, in practice only

Date: 23 December 2026
Status: accepted for practice mode. A real AI service needs a new decision.
Requirement and decision owner: the owner asked for AI replies taught with the business's own material, before going live and without any account. BUILD_BRIEF.md section 15 planned this for later (P7).
Decision: build knowledge, settings, suggestions, checks and handing over now, behind a small provider interface. The only provider finds matching knowledge and quotes it. It has no network code, key or cost, and any other provider name is refused.
What stays from section 15: customer-owned AI service, no platform-paid fallback, no general assistant, workspace-only knowledge, text treated as untrusted, no tools or database for the model, the normal sending gates, hand over when unsure, a person always wins.
Alternatives and tradeoffs: waiting for a real service would leave the riskiest parts, checks and handing over, untested. The practice provider says nothing about the quality of real answers.
Cost and approval required: none now. Before a real provider: terms, privacy and data location, key storage in a vault, price limits, quality tests in Hindi and English, and the owner's approval.
Rollback: the setting is off by default. Turning it off drops waiting answers.
