# Security policy

Report vulnerabilities privately through [GitHub security advisories](https://github.com/avhn/depthbook/security/advisories/new) when private reporting is available. If unavailable, open a minimal issue requesting a private channel without disclosing the vulnerability. Do not include credentials, private traffic or personal data. Include the affected version, runtime, impact, a minimal offline reproduction and any mitigation.

Security fixes target the latest minor release during 0.x. Use the newest patch. The library handles public market data only. Treat all network responses as untrusted, restrict connections to intended public hosts and keep custom transports and adapters under your control. Report parser failures, integrity bypasses and unexpected resource growth. Do not test against production exchange infrastructure.

Missing instruments, regional restrictions and ordinary upstream outages belong in regular issues. See the [usage policy](docs/usage-policy.md) for limitations.
