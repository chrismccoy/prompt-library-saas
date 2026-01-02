const multer = require("multer");
const path = require("path");
const crypto = require("crypto");
const config = require("../config");
const { AppError } = require("../utils/AppError");

const EXTENSIONS = Object.freeze({
  "image/jpeg": ".jpg",
  "image/png": ".png",
});

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, path.join(__dirname, "../public/uploads"));
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = crypto.randomBytes(8).toString("hex");
    cb(null, `${Date.now()}-${uniqueSuffix}${EXTENSIONS[file.mimetype]}`);
  },
});

const fileFilter = (req, file, cb) => {
  if (config.upload.allowedTypes.includes(file.mimetype) && EXTENSIONS[file.mimetype]) {
    cb(null, true);
  } else {
    cb(
      new AppError(
        "Invalid file type. Only JPEG and PNG are allowed.",
        400,
      ),
      false,
    );
  }
};

const upload = multer({
  storage: storage,
  limits: { fileSize: config.upload.maxSize },
  fileFilter: fileFilter,
});

module.exports = upload;
