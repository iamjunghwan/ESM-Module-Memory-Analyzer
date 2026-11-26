const path = require("node:path");
const { exclaim } = require("./util.cjs");

module.exports = (name) => `hello ${name}${path.sep.length > 0 ? "" : exclaim("?")}`;
