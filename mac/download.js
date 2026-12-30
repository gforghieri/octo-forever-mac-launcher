// Repairs a download that aria2c can no longer continue. aria2c keeps its progress in a ".aria2" file. When
// that file is damaged, or belongs to another release, aria2c ends with error 1, on every Retry again.
// The downloaded files are fine, so: remove the progress file, let aria2c check the files, and continue.
"use strict";
const fs = require("fs");

// sync(opts) is Octo's function that runs aria2c once; the result is used in its place (tools/patch_main.py).
module.exports = ({ sync, exitCode, controlFile, log }) => async (opts) => {
  try {
    return await sync(opts);
  } catch (e) {
    const progress = controlFile(opts);
    if (exitCode(e) !== 1 || opts.signal?.aborted || !fs.existsSync(progress)) throw e;
    log("aria2c could not use its saved progress; checking the downloaded files instead");
    fs.rmSync(progress);
    return sync({ ...opts, checkIntegrity: true });
  }
};
