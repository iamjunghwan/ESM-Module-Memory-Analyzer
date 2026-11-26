const path = require("node:path");

module.exports = (name) => `hello ${name}${path.sep.length > 0 ? "" : "?"}`;
