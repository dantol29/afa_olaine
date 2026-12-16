# Admin users (AFA Olaine)

Each person signs in with an own login and password. The owner manages the others on the admin screen «Lietotāji»
(create, name and e-mail, switch off and on, reset the password). `scripts/admin-user.mjs` is for creating the first
owner and for emergencies, such as when nobody can sign in. In the site's activated environment, in the application
folder (`docs/hosting.md` has the activation lines and the other server commands):

```bash
npm run admin:user -- list
npm run admin:user -- create <login> "<name>" --owner   # without --owner: an ordinary admin
npm run admin:user -- reset <login>
npm run admin:user -- disable <login>                  # and: enable <login>
```

- It first runs the same environment check as the other commands and prints the site and the database file it works on;
  it refuses a database that is not schema 1.0.0.
- `create` and `reset` print a temporary password once; it has to be changed at the first sign-in. No password is ever
  typed on the command line.
- There is one owner. The owner is made only by the server command (`create … --owner`, which refuses a second one); the
  screen «Lietotāji» cannot create an owner. The last enabled owner cannot be disabled. `reset` and `disable` sign the person out on every
  device; `reset` also lifts the lockout of that login (the 10 minutes of a blocked network address still run).
- «Iziet» signs the person out on every device, not only on the one used.
- Installing a snapshot over a running site brings back its older passwords and accounts: afterwards change
  `SESSION_SECRET` and repeat the resets and switch-offs made since.
- Signing in writes the time into the database: compare an installed database with its set's hash before the first
  sign-in.
- **Login and password rules** (`src/lib/admin-credentials.mjs`): a login is lower-case letters, digits, `.`, `_`, `-`, up to
  64 characters. A password has 12 to 128 characters with at least one capital letter, one digit and one symbol (not a
  letter, digit or space); it may not equal the login and may not contain `olain`, `stadion`, `afa`, `futbol`,
  `football` (or their Cyrillic forms), in any letter case.
- **Session** (`src/lib/auth.ts`, `src/lib/admin-session.ts`): the cookie `afa_admin_session` lives 7 days, is `httpOnly`,
  `sameSite=lax` and, in production, `secure`. It carries the person, a session version and the expiry, signed with
  `SESSION_SECRET`; the proxy checks the signature without the database, and every admin page and action then checks
  that the person is still enabled and the version is current. Changing `SESSION_SECRET` signs everybody out.
- **Attempt limits** (`src/lib/rate-limit.ts`): in a window of 10 minutes one network address may fail 5 times (the
  sixth is refused), and one login 10 times from any addresses. The same counters guard changing one's own password.
- Sign-ins, sign-outs, changes of users and the attempt counters are not written to the change journal («Žurnāls»), which
  holds changes of club data and sync actions.
- *Checked on the real hosting 2026-12-11 (test site):* five wrong passwords from one address, the sixth is refused with
  "Pārāk daudz mēģinājumu"; a phone on mobile data (another address) has its own counter and is refused only on its own
  sixth attempt. The address is taken from the last entry of `X-Forwarded-For`.
