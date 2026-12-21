# Blob Brawl God bot trainer

Trains the God bot network by running the game headless and evolving the policy, for 14 days of training time. It runs as chained GitHub Actions jobs (about 5h40m each, restarted automatically) and uploads checkpoints to the game site.

- The upload token is **not** in this repo. It lives only in the encrypted repo secret `GOD_UPLOAD_TOKEN` (Settings, Secrets and variables, Actions).
- Training state is kept on the `state` branch (weights and clock only).
- Optional variable `SITE_URL` overrides the site address.
- Start it from the Actions tab (Run workflow). It then keeps itself going until the 14 days are done.
