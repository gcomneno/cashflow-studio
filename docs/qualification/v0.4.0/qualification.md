# CashFlow Studio v0.4.0 — Release qualification

Date: 2026-12-27
Campaign: CF-REL-M001

## Release delta

Application identity updated from KISS Edition 0.3 to 0.4.
No functional source changes relative to the consolidated M004 baseline.
CI extended to execute the Python build tests.

## Results

- Reproducible build, normal and optimized Python: PASS.
- Node regression: 530/530.
- Python regression: 39/39.
- Total automated regression: 569/569.
- Browser campaign: 38 distinct PASS records.
- Specific R3 browser gates: 16.
- Artifact identity before and after qualification: PASS.

Automated regression counts are recorded from the observed E1
terminal summary; complete automated test logs were not retained.

The browser log is retained byte-for-byte.
The 38 records include gates and aggregate suite verdicts,
not 38 independent scenarios.

## Scope and limitations

Browser environment: Firefox 162.0, Linux,
GeckoDriver 0.37.1.

Browser coverage is partial and complementary to automated tests.
Other browsers, operating systems and physical clipboard
are not qualified.

M004 historical evidence remains unchanged and distinct.
No new independent audit was performed for this version-only delta.
No forensic memory-erasure guarantee is made.

Production Web hosting, HTTPS delivery and HTTP CSP
remain unqualified.

Technical qualification within the stated scope: PASS.
Public release authorization: pending.
