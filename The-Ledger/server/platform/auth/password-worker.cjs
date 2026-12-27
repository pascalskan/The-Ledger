"use strict";
// PA2-12, Phase 0 section 4.11.3(g): one password thread. It holds no state and no secret but the
// message in hand. A failure is answered with no text.
const { parentPort } = require("node:worker_threads");
const bcrypt = require("bcryptjs");

parentPort.on("message", ({ id, password, hash }) => {
  try {
    const result = hash === undefined ? bcrypt.hashSync(password, 12) : bcrypt.compareSync(password, hash) === true;
    parentPort.postMessage({ id, result });
  } catch {
    parentPort.postMessage({ id, failed: true });
  }
});
