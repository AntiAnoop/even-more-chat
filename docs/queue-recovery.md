# Synthetic inbound queue recovery drill

Run `node --test tests/queue-restore.test.ts` from the project root with dependencies installed. The drill creates a disposable embedded PostgreSQL database, stops writes, captures its data directory in memory, closes the source and restores into an independent instance. It never opens the persistent demo or any hosted database.

The fixture contains a completed opt-out, a leased text and a pending text. The drill must reject a truncated archive and mismatched job counts before accepting the intact copy. Replaying all three IDs must return duplicate. The queued message is processed first, then the abandoned lease is explicitly expired inside the test. The former worker cannot finish its obsolete claim. Expect three messages, zero pending and failed jobs, the opt-out preserved and no direct authenticated table access.

If the drill fails, retain the original, stop processing the suspect copy and diagnose from the sanitized assertion. Never force claims to expire in an operating system or reissue outbound requests during recovery. The simulated clock change applies only to the disposable test database.

This test assumes a trusted snapshot with no concurrent writers. Its checksum detects accidental damage. It does not verify authenticity, encrypted offsite retention, hosted Auth or media recovery, deletion replay, unknown outbound reconciliation or production recovery targets.