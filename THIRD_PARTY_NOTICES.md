# Third-Party Notices — Image Prompt Vault

> Source-only release notice summary. The exact published `package-lock.json` and any bundled or vendored files must be checked before publication or redistribution. This summary does not replace complete original license and copyright notices where required.

## Project and scope

Image Prompt Vault's original project code and project-authored documentation are released under the root [MIT License](LICENSE), subject to the rights of their respective copyright holders. Third-party software, icons, and other material remain under their original licenses, not the project's MIT license.

This repository is intended as a **source-only** release. It must not include `node_modules`, `dist`, private media, database records, browser profiles, or the old `.git` history. File-manifest and content checks are required against the final export.

## Direct runtime dependencies

These versions are from the lockfile reviewed for this release candidate; the actual exported `package-lock.json` must be compared before the first public push:

| Package | Locked version | Declared license |
| --- | --- | --- |
| `@supabase/supabase-js` | 2.117.3 | MIT |
| `lucide-react` | 0.468.0 | ISC |
| `react` | 18.3.1 | MIT |
| `react-dom` | 18.3.1 | MIT |
| `react-router-dom` | 7.18.4 | MIT |

There are additional transitive runtime dependencies and development/build dependencies recorded in `package-lock.json`. Their individual licenses and copyright notices remain applicable to those packages. Installing dependencies from npm does not relicense them as Image Prompt Vault code.

## Icon attribution: Lucide / Feather

The project uses Lucide icons through `lucide-react`. Lucide is distributed under the ISC License; certain icons are derived from Feather and remain subject to Feather's MIT License and copyright notice.

- Lucide Icons and Contributors — ISC License: https://lucide.dev/license
- Feather icons — MIT License, copyright Cole Bemis: https://lucide.dev/license

For any distribution that includes Lucide/Feather icon code or bundled icon assets, retain the applicable complete original copyright and permission notices from the exact installed package/version. A URL or abbreviated summary alone is not a replacement when the full notices are required.

## Distribution note

This notice lists major dependencies and attribution sources for the GitHub source snapshot; it does **not** claim that all license texts or all package copyrights have been independently audited. If publishing bundled JavaScript, vendored assets, `node_modules`, or binary distributions, inspect the exact distributed files and accompany them with the necessary original notices. Review build-time dependency licenses where their code or assets are redistributed.

The owner-supplied Gallery data, private prompts, pictures, credentials, backups and third-party trademarks are not part of the planned source release.
