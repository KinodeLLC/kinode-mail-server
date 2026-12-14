# Administer Kinode Mail Server

[Guides](README.md) · [First-run setup](first-run.md) · [Webmail](webmail.md)

Open `/admin` on your configured webmail address and sign in with the native hMailServer **Administrator** password. The bundled installation uses that one administrator identity for both native hMailServer and web administration.

## Domains and mailboxes

Open **Domains and mailboxes** to add a domain or mailbox, change a mailbox password, or remove a mailbox. A mailbox address must belong to a configured domain. Deleting a mailbox also deletes its stored messages, so confirm the full address before using **Remove mailbox**. After a mailbox password change, sign in to webmail with the new password to refresh passkey access.

## Connection settings

Open **Connection settings** to review the web port, public origin, and IMAP/SMTP endpoints. Save changes, then restart the `KinodeMail` service for connection changes to take effect. The bundled web server listens on `127.0.0.1`; use a trusted HTTPS reverse proxy for remote web access. **Router and DNS** shows settings for your configured host.

![Web administration connection settings demo](../hmailserver/webmail/docs/screenshots/administration.png)

*This capture shows the standalone demo's connection settings, including a public origin and TLS mail endpoints. The bundled admin also has a Domains and mailboxes page and keeps its web listener on loopback.*

## Appearance and source link

Open **Appearance** to choose a mail color, login design, site name, logo, and source code URL. The source link for a fresh combined installation points to this combined repository; change it if you publish a modified build elsewhere. Appearance changes take effect on the next page load.

| Charcoal | Ocean | Parchment |
| --- | --- | --- |
| ![Charcoal mail theme demo](../hmailserver/webmail/public/previews/themes/charcoal.webp) | ![Ocean mail theme demo](../hmailserver/webmail/public/previews/themes/ocean.webp) | ![Parchment mail theme demo](../hmailserver/webmail/public/previews/themes/parchment.webp) |

*The three captures show the same fictional inbox in different real mail themes.*

![Studio login design preview](../hmailserver/webmail/public/previews/logins/studio.webp)

*Studio is one of the selectable login designs; a color theme can be paired with any login design.*

The native Administrator program also has an **About** dialog, and webmail has **Help & About**. Both credit hMailServer and Kinode Mail. See the [root README](../README.md) for the original projects and license files.
