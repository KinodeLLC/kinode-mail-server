# Use webmail

[Guides](README.md) · [Administration](administration.md)

Sign in with your full mailbox address and its password. Use a password that works for both IMAP and SMTP. If your provider requires an app password, use that mailbox password here.

![Mailbox inbox with a selected message](../hmailserver/webmail/docs/screenshots/inbox.png)

*Fictional demo mailbox: folders are on the left, the message list is in the center, and the opened message is on the right.*

## Read and organize

Choose a folder and open a message from the list. Use the message actions to reply, forward, archive, move, flag, mark unread, or delete. The **Home** ribbon has actions for the selected message; unavailable actions appear dimmed. The message list checks for updates while the tab is visible and when it regains focus.

External images remain blocked when you first open a message. Use **Show images** for a message only when you want its remote image host to receive a request. Embedded images can display without that request.

## Compose and save drafts

Choose **Compose**, enter recipients and a subject, then write the message. **Save draft** keeps a copy in Drafts; the composer also saves after a short pause. You can attach up to three files, each no larger than 4 MB. Choose **Send** when ready.

![Composer with fictional recipients and message](../hmailserver/webmail/docs/screenshots/compose.png)

*The demo composer shows To, Cc, and Bcc fields, formatting tools, attachments, and Send, Save draft, and Discard actions.*

## Sign in with a passkey

First sign in with the mailbox password. Open **Settings → Passkeys** to register a passkey or security key at the configured public web address. Later, enter the mailbox address on the login page and choose **Use a passkey or security key**. If the mailbox password changes, sign in once with the new password to restore passkey access.

![Mailbox login preview with passkey option](../hmailserver/webmail/public/previews/logins/studio.webp)

*The Studio login preview shows both password sign-in and the passkey button.*

Open **Help & About** in the mail ribbon for the in-app help and both original project credits. The [appearance gallery](../hmailserver/webmail/docs/appearance.md) shows every available color and login design.
