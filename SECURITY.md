# Security policy

## Reporting a vulnerability

Please report security problems privately, through GitHub: on this repo's **Security** tab, choose **Report a vulnerability**. Don't open a public issue or pull request for them.

Include what you found, how to reproduce it and which version or commit you tested. You'll get an answer within 7 days.

## Scope

Scorcio runs on your own computer and reads your own Notion workspace. Reports about these are in scope:

- the local app: the server on `127.0.0.1:4310`, its API routes, its Content-Security-Policy and Host checks
- how it handles the Notion token (read from the macOS Keychain, never sent to the browser)
- the `project-dashboard` launcher in `scripts/`
- the product page and the demo on GitHub Pages (static files, made-up data)

Out of scope: Notion itself and its API (report those to Notion), and problems that need someone who already controls your computer or your Notion account.

## Supported versions

Only the latest commit on `main` gets security fixes.
