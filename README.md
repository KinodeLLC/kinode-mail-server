# Kinode Mail Server

[![Windows build and installer tests](https://github.com/KinodeLLC/kinode-mail-server/actions/workflows/build.yml/badge.svg?branch=master)](https://github.com/KinodeLLC/kinode-mail-server/actions/workflows/build.yml) [![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/KinodeLLC/kinode-mail-server/badge)](https://scorecard.dev/viewer/?uri=github.com/KinodeLLC/kinode-mail-server) [![AGPLv3](https://img.shields.io/badge/license-AGPLv3-blue)](LICENSE)

## Free Windows SMTP, IMAP, and POP3 mail server with webmail

Kinode Mail Server brings [hMailServer](https://github.com/hmailserver/hmailserver) and [Kinode Mail](https://github.com/KinodeLLC/kinode-mail) into one source tree, one build, and one Windows installer. It runs the mail protocols, webmail, and web administration together as one installed product.

**Free forever.** The project is open source under GNU AGPLv3. There is no paid tier, subscription, or license key, and this project is committed to keeping the software free.

![Kinode Mail inbox with a message open in a fictional demo mailbox](hmailserver/webmail/docs/screenshots/inbox.png)

*Demo data uses fictional `example.test` accounts. The image shows the actual webmail interface.*

## What the installer includes

| Part | What it does |
| --- | --- |
| hMailServer | SMTP, IMAP, and POP3 services; domains, mailboxes, and mail storage. |
| Kinode Mail | Browser inbox, search, folders, composing, drafts, attachments, and administration. |
| One setup program | Installs both components, a pinned Node.js runtime, locked production packages, and the Windows service wrapper. It does not download webmail code during installation. |
| One administrator identity | First-run web setup and web administration use the hMailServer Administrator password. |

The installed product uses an `hMailServer` Windows service for mail protocols and a `KinodeMail` Windows service for the web interface. Both are built from this repository and installed together. The webmail service depends on the mail service.

## Screenshots and guided walkthroughs

| Compose | Web administration |
| --- | --- |
| ![Compose mail in Kinode Mail](hmailserver/webmail/docs/screenshots/compose.png) | ![Web administration connection settings](hmailserver/webmail/docs/screenshots/administration.png) |

The administration capture is from a standalone demo. The bundled edition also has **Domains and mailboxes** and keeps its web listener on loopback.

### Sign-in designs

| Studio | Postmark | Console |
| --- | --- | --- |
| ![Studio login design](hmailserver/webmail/public/previews/logins/studio.webp) | ![Postmark login design](hmailserver/webmail/public/previews/logins/postmark.webp) | ![Console login design](hmailserver/webmail/public/previews/logins/console.webp) |

### Mail themes

| Charcoal | Ocean | Parchment |
| --- | --- | --- |
| ![Charcoal mail theme](hmailserver/webmail/public/previews/themes/charcoal.webp) | ![Ocean mail theme](hmailserver/webmail/public/previews/themes/ocean.webp) | ![Parchment mail theme](hmailserver/webmail/public/previews/themes/parchment.webp) |

The screenshots and previews contain fictional accounts. The [full appearance gallery](hmailserver/webmail/docs/appearance.md) has every included theme and login design.

**Follow the guides:** [Windows installation](docs/install-windows.md) · [First-run setup](docs/first-run.md) · [Domains, mailboxes, and appearance](docs/administration.md) · [Reading and sending mail](docs/webmail.md). The [guide index](docs/README.md) is a short starting point.

## Install and first run

1. Use a 64-bit Windows 10 version 1607 or newer host. Keep local TCP port `8080` free for setup.
2. Run a tested Kinode Mail Server installer in the existing installation directory when upgrading. New installs complete the hMailServer database and Administrator password steps.
3. The installer starts both services and opens `http://127.0.0.1:8080/setup` locally. Enter the Administrator password, configure the web address and mail endpoints, and optionally create the first domain and mailbox.
4. Sign in to webmail with the full mailbox address and password. Use `/admin` with the hMailServer Administrator password for administration.

The first-run page listens only on loopback. For remote browser access, put a trusted HTTPS reverse proxy in front of the local web listener and set the matching public origin in web administration. The [installation guide](docs/install-windows.md) covers upgrades, the services, and troubleshooting.

No GitHub release has been published for this combined product yet. The build workflow produces a versioned installer and runs the Windows regression suite before publication. See [building from source](docs/build-from-source.md) for the build environment and current workflow.

## Security and maintenance

- Webmail runs as `LocalService` with a service-specific SID. Its private state is under `%ProgramData%\KinodeMail`, with access restricted to that service, SYSTEM, and Administrators.
- The installer grants that service the local hMailServer COM access it needs. Setup stops if it cannot apply the required data or COM permissions.
- Password and passkey sign-in, message parsing, and authentication attempts have limits in the webmail code. The webmail test suite checks these paths; the Windows regression workflow checks installation, first run, and service startup.
- Build scripts pin and verify the Node.js runtime and service wrapper and reject a stale or incomplete webmail payload.

The source and tests are open for review. A security score measures repository practices; it is not a guarantee against bugs. See the [security policy](SECURITY.md) for reporting a concern.

## One repository, two original projects

| Original project | Role and source | License in this tree |
| --- | --- | --- |
| hMailServer | [Original repository](https://github.com/hmailserver/hmailserver) · SMTP, IMAP, POP3, native Administrator | [AGPLv3 installer license](hmailserver/installation/License.rtf) and [third-party notices](hmailserver/licenses/) |
| Kinode Mail | [Original repository](https://github.com/KinodeLLC/kinode-mail) · webmail and web administration | [AGPLv3 webmail license](hmailserver/webmail/LICENSE) |

The original credits and license notices remain with both components. The native Administrator **About** dialog and webmail **Help & About** link back to each original project and to this combined source tree.

## Work on the source

The webmail code is tracked directly in [`hmailserver/webmail`](hmailserver/webmail). The mail service and Windows Administrator are in [`hmailserver/source`](hmailserver/source). Installer and staging logic live in [`hmailserver/installation`](hmailserver/installation) and [`build`](build). The [build guide](docs/build-from-source.md) preserves the native toolchain, dependency, debug, and test details.

Run the webmail tests from `hmailserver/webmail` with `npm ci --ignore-scripts` followed by `npm test`. Build the Windows installer on a clean machine or in the repository workflow: the native regression suite can alter an installed hMailServer instance and its test domains.
