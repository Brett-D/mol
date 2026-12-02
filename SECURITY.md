# MOL security design

MOL is built so the server (and anyone who gets into it) can't read your messages, pictures or files.
This document explains how, and what the server *can* still see.

## Keys

- **Password → keys.** Your browser runs Argon2id (64 MiB, 3 passes) on your password with a per-user
  salt and splits the result into a *login key* and a *wrapping key*. Only the login key is sent to
  the server, which stores a scrypt hash of it. The password and the wrapping key never leave your device.
- **Identity.** Each account has an X25519 key pair (encryption) and an Ed25519 key pair (signing).
  The private keys are encrypted with XChaCha20-Poly1305 under your wrapping key and stored on the
  server, so any device you sign in on can unlock them and read your full history.
- **Recovery code.** At sign-up you get a 160-bit recovery code. It encrypts a second copy of your
  private keys. "Forgot password" uses it to set a new password while keeping your history.
- **"Save password"** keeps your unlocked keys in the browser's IndexedDB, encrypted with a
  non-extractable WebCrypto key. Without it, keys live in memory only.

## Messages

- Each IM or chat room has **epoch keys** (random 256-bit keys). Every epoch key is sealed
  (`crypto_box_seal`) separately to each member's public key and **signed by the member who made it**,
  so members can tell the server didn't swap in its own key.
- Messages are encrypted with XChaCha20-Poly1305 under the current epoch key, with the conversation,
  epoch, message and sender IDs as associated data, and **signed by the sender** (Ed25519).
- The server only accepts a message if its epoch key was shared with *exactly* the current
  members. When someone leaves (or resets their keys), the next message rotates to a new epoch, so
  people who left can't read anything new.
- **Room history for new members:** when you invite someone, your browser re-seals the room's past
  epoch keys for them (after checking each key's creator signature).
- **Files and pictures** are encrypted with `crypto_secretstream` in 4 MiB chunks. The random file key
  travels inside the encrypted message. Files go straight from your browser to storage.
- **Rich text** is stored as a small structured format, never HTML, and is drawn without `innerHTML`.

## Joining rooms by link, and the auto-join Lounge

The server can't hand out room keys (it doesn't have them), so joining always goes through a member's browser:

- **Share links** look like `https://…/?room=<id>#<secret>`. The secret is in the `#fragment`, which
  browsers never send to the server. The person joining sends a proof: an HMAC of their user ID and
  public keys, keyed from the secret. Members learn the secret from an encrypted message posted in the
  room when the link was made. Any online member's browser checks the proof and, if it's valid,
  re-seals the room keys for the newcomer. Links expire (1–30 days) and can be turned off. A valid link
  also works as a sign-up invite (unless sign-ups are closed).
- **Auto-join rooms** (like the MOL Lounge): when someone signs up, the server queues a join request.
  The next member to come online lets them in automatically. **Tradeoff:** here members' browsers
  trust the server's word that the newcomer is a real new member (they only accept accounts less than
  two weeks old). Treat auto-join rooms as a public lobby, and use invites or share links for private rooms.

## Trust on first use

Your browser remembers each buddy's public keys the first time it sees them (in your encrypted
vault). If a buddy's keys change, MOL shows a warning and won't send to them until you review it.
**Get Info → Security** shows a safety number. Compare it with your friend in person or by phone to
rule out a man-in-the-middle.

## What the server can see

- Who is on MOL, screen names, profiles, buddy icons, away messages and idle time (these are public,
  like the original service), and warning levels.
- **Metadata:** who talks to whom and when, room names and members, message and file sizes, and IP addresses.
- Typing indicators and presence.

- **The MOL Library**: icons, pictures/GIFs and sounds people upload to share (or keep as "Only me") are stored readable by the server, like buddy icons. The upload screens say so. Photos are re-encoded in the browser and JPEG metadata is stripped on the server, so GPS/EXIF data isn't shared. Pictures you send *inside* an IM are still end-to-end encrypted. Items can be switched between shared and private by their owner (or an admin); private items are only served to their owner and are never cached by the browser.
- **Display names** are visible to the server and everyone, like profiles. Encryption keys and key pinning are tied to the account id, so renaming never changes who you're talking to; Get Info always shows the real screen name.
- **Server default sounds** the admin sets are served to everyone (like the built-in sounds). Picking a library sound stores a server-owned copy.
- **The shared desktop wallpaper**: which wallpaper is showing, who changed it and when (the last 50 changes), and thumbs-down votes are stored readable by the server and shown to everyone. Uploaded wallpapers are shared library pictures.

Your buddy list, groups, saved away messages and preferences (including which sounds you picked) are stored in an **encrypted vault**. If the vault ever fails to decrypt, MOL stops signing in rather than starting over with an empty list, so a tampered vault can't silently reset your trusted keys.

Signing out a device (or changing your password) also closes that device's live connection right away.

## Known limits

- **Web app code comes from the server.** If the server were compromised, it could serve modified
  JavaScript that steals keys. This is the accepted tradeoff for a nothing-to-install web app. A
  strict Content-Security-Policy limits what injected content can do.
- **An admin password reset without the recovery code** gives the user new keys. Messages from before
  the reset can't be decrypted anymore. Their buddies see a "security key changed" warning.
- **Deleted accounts:** messages from a deleted user stay readable only if your browser already has
  the keys; new devices may show them as unreadable.
- Push notifications go through the browser vendor's push service. They never include message text
  or sender names, only "You have a new IM".

## Reporting a problem

Open a GitHub issue (no secrets please), or contact the repository owner directly.
