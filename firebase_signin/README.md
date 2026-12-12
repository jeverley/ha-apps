# Firebase Sign-in (prototype app)

A one-time, in-browser Firebase sign-in that produces an account **refresh token**. A refresh token
is exempt from two-step verification, so a client (such as the Pod Home integration) can refresh it
indefinitely without ever needing another SMS code.

The sign-in itself is generic Firebase Auth: pick the **Pod Point** preset (default) or choose
**Custom** and enter any Firebase project's `apiKey` / `authDomain` / `projectId` (none of which are
secret; they ship in every client). The downstream use of the token is what differs per app.

This is a prototype. It also doubles as a test: opened through Home Assistant ingress, the page
runs on your HA hostname, which tells us whether Firebase accepts a sign-in from a non-`localhost`
origin.

## Use

1. Open the app's web UI. Read the grey diagnostics box at the top first.
2. Leave the preset on **Pod Point** (or pick **Custom** and enter a Firebase project's values), then
   press **Continue**.
3. Enter your email and password, tick the reCAPTCHA box, and press **Sign in**.
4. If your account has two-step verification, a code is texted to you. Enter it and press **Verify**.
5. On success the page shows your refresh token. It is also written to the app log and to
   `/share/firebase_refresh_token.txt`.

## Reading the result

The diagnostics box reports the page's **origin hostname** and whether it is a **secure context**.

- **It reaches the SMS step and completes** -> Firebase accepts this origin. The sign-in can be
  folded straight into a consuming integration, served on your normal HA URL, no `localhost` needed.
- **It fails at "Requesting the SMS code" with a hostname / app-credential error** -> Firebase pins
  the sign-in to an authorised domain. Reach the app on `http://localhost` instead (the optional
  direct port plus a port-forward), obtain the token once, and the integration refreshes forever after.
- **"Not a secure context" warning** -> open HA over https, or reach the app on `http://localhost`.
  Firebase phone auth will not run on plain http to an IP address.

## Security note

The refresh token is a long-lived credential for the account. The write to `/share` is a convenience
for this prototype; a finished integration would take the token straight into its config entry and
write nothing to `/share`. Delete `/share/firebase_refresh_token.txt` once you have used it.
