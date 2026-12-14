# Admin users (AFA Olaine, from database 1.0.0)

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
- There is one owner; the last enabled owner cannot be disabled. `reset` and `disable` sign the person out on every
  device; `reset` also lifts the lockout of that login (the 10 minutes of a blocked network address still run).
- «Iziet» signs the person out on every device, not only on the one used.
- Installing a snapshot over a running site brings back its older passwords and accounts: afterwards change
  `SESSION_SECRET` and repeat the resets and switch-offs made since.
- Signing in writes the time into the database: compare an installed database with its set's hash before the first
  sign-in.
- *Checked on the real hosting 2026-12-11 (test site):* five wrong passwords from one address, the sixth is refused with
  "Pārāk daudz mēģinājumu"; a phone on mobile data (another address) has its own counter and is refused only on its own
  sixth attempt. The address is taken from the last entry of `X-Forwarded-For`.
