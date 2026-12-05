# Mobile / touch tests

Not part of the Vercel deployment and not needed for `npm test`.

    npm i --no-save playwright-core jsdom   # from the repo root (node_modules is git-ignored)
    cd test/mobile
    node unit.js                                  # jsdom: scaling math, gestures state machine, keyboard still works
    CHROME=/usr/bin/google-chrome node browser.js # headless Chrome: iPhone/iPad portrait+landscape touch emulation + desktop keyboard

`browser.js` serves the repo with the real leaderboard handler on an in-memory store and writes screenshots to `test/mobile/shots-out/` (or `$OUT`).
