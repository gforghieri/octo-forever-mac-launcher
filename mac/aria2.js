// The environment for the bundled aria2c. Its OpenSSL looks for legacy.dylib in the Homebrew folder of the
// Mac that built the app, and aria2c ends with error 1 without it: point it to the copy in aria2-lib.
// Only for aria2c: the game and Mach9 must not get this folder.
"use strict";
const path = require("path");

module.exports = (aria2c) => ({ ...process.env, OPENSSL_MODULES: path.join(path.dirname(aria2c), "aria2-lib") });
