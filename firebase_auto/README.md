# Firebase Sign-in (automatic, prototype)

Signs in to Firebase **inside the add-on's own container**, where the browser's origin is
`http://localhost` - an authorised Firebase domain - so the reCAPTCHA/SMS step is accepted (unlike
a page served on your HA hostname, which Firebase rejects).

It is the **long-shot** approach: it uses an *invisible* reCAPTCHA, which runs automatically and,
on a low-risk residential connection, may pass with no interaction at all. If it passes, you sign in
with just a form (email, password, SMS code) and never see a browser. If Google decides to challenge
it, the attempt times out and says so, and we switch to the streamed (CDP screencast) version.

## How it works

The add-on runs a real Chromium (headful, under a virtual display) pointed at its own
`http://localhost:8099/signin`. A small form (served over ingress) collects your email, password and
SMS code and hands them to that browser. The browser does the Firebase sign-in and the invisible
reCAPTCHA; on success the refresh token is shown, written to the app log, and saved to
`/share/firebase_refresh_token.txt`.

Your password goes from the form to the add-on to Google only. It is not logged.

## Use

1. Install and start the app, then open its Web UI.
2. Enter your Pod Point email and password, press **Start sign-in**.
3. If a text arrives, enter the code and press **Verify**.
4. On success the refresh token is shown.

If it reports **"reCAPTCHA was challenged"**, the invisible long-shot did not work on your
connection; that is the signal to move to the streamed version.

## Notes

- Needs a fair bit of RAM (it runs Chromium). Best on HA OS / Supervised with some headroom.
- Requires internet from the HA box to Google (`gstatic.com`, `googleapis.com`), which it has by default.
- Pod Point project is hardcoded here for the experiment; it can be made configurable later.

## Security note

The refresh token is a long-lived account credential. The `/share` write is a convenience for this
prototype; a finished integration would take the token directly. Delete
`/share/firebase_refresh_token.txt` once used.
