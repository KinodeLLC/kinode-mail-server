# Finish first-run setup

[Guides](README.md) · [Install on Windows](install-windows.md) · [Administration](administration.md)

Open `http://127.0.0.1:8080/setup` in a browser on the server after the installer finishes. The setup page is local only and uses the hMailServer Administrator password created during installation.

1. Enter the native hMailServer **Administrator** password. This becomes the web administration identity; the webmail configuration does not store that password.
2. To create the first mailbox, enter a domain, its full mailbox address, and a mailbox password of at least 12 characters. Leave all three blank if hMailServer already has the domains and mailboxes you need.
3. Choose the local web port and public origin. The default local origin is `http://localhost:8080`. For access through a reverse proxy, use the exact public `https://` origin people will visit.
4. Confirm the IMAP and SMTP host, port, and security mode. The default hMailServer endpoints are loopback IMAP `127.0.0.1:143` and SMTP `127.0.0.1:25`. Plain connections are allowed only for loopback hosts. Use TLS or STARTTLS for remote mail endpoints.
5. Select **Finish setup**. Webmail switches to normal operation on the configured port. Open the Start Menu shortcut or the local address you chose, then sign in with a full mailbox address and its password.

Setup creates configuration once. To change connection details later, sign in to [web administration](administration.md); restart the webmail service after saving connection settings.

![Postmark sign-in design preview](../hmailserver/webmail/public/previews/logins/postmark.webp)

*This preview shows one possible sign-in layout after first-run setup. The actual first-run form is not pictured.*

![Console sign-in design preview](../hmailserver/webmail/public/previews/logins/console.webp)

*The same mailbox and passkey choices in another login design. An administrator can change the design later.*
