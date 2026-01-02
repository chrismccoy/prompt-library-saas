const fs = require("fs/promises");
const path = require("path");
const logger = require("./logger");

const UPLOAD_DIR = path.join(__dirname, "..", "public", "uploads");

const removeUploads = async (filenames) => {
  for (const name of filenames) {
    if (!name) continue;
    const file = path.join(UPLOAD_DIR, path.basename(String(name)));
    try {
      await fs.unlink(file);
    } catch (err) {
      if (err.code !== "ENOENT") {
        logger.warn({ err, file }, "UPLOAD_REMOVE_FAILED");
      }
    }
  }
};

module.exports = { UPLOAD_DIR, removeUploads };
