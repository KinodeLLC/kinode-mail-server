# Install on Windows

[Guides](README.md) · [First-run setup](first-run.md)

Kinode Mail Server has one Windows installer for the mail service and webmail. It includes Node.js, the webmail service wrapper, and locked production packages. You do not need a separate Node.js or npm installation.

## Before you start

- Use a 64-bit PC running Windows 10 version 1607 or later, with administrator access.
- Keep TCP port `8080` free on the server for first-run setup. That page listens only on `127.0.0.1`.
- Decide which database hMailServer will use, and choose a strong hMailServer **Administrator** password. You will use that same identity to finish web setup and sign in to web administration.
- If this is an upgrade, back up your hMailServer data and `%ProgramData%\KinodeMail`. Upgrade in the existing install folder. The installer keeps webmail state during upgrades and uninstall.

## Run the installer

1. Run the Kinode Mail Server x64 setup executable from this project's tested build or release.
2. Complete the hMailServer database and Administrator password steps in the installer.
3. Let setup register and start the `hMailServer` and `KinodeMail` services. The interactive installer opens `http://127.0.0.1:8080/setup` when webmail is ready. For a silent install, open that address locally yourself.
4. Continue with [first-run setup](first-run.md) in a browser **on the server**.

The installed webmail lives under the hMailServer installation folder. Its private configuration lives under `%ProgramData%\KinodeMail`; the `KinodeMail` service runs as `LocalService` with a service-specific identity. The webmail service depends on `hMailServer`.

## After setup

The Start Menu **Kinode Mail** shortcut opens the chosen local webmail port. A public webmail address needs a trusted HTTPS reverse proxy in front of the local listener and a matching public origin in web administration. Keep the backend listener private.

![Studio sign-in page preview with password and passkey choices](../hmailserver/webmail/public/previews/logins/studio.webp)

*This is a demo capture of the Studio sign-in design after setup. The installer and first-run form are separate screens and are not pictured here.*

If the local setup page does not open, check that port `8080` is free and that the `hMailServer` and `KinodeMail` services are running. The webmail service log is under `%ProgramData%\KinodeMail\Logs`.
