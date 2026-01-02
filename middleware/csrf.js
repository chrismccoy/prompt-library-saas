const csurf = require("csurf");

module.exports = csurf({
  value: (req) => {
    return (
      req.headers["x-csrf-token"] ||
      req.headers["csrf-token"] ||
      req.body?._csrf ||
      req.query?._csrf
    );
  },
});
