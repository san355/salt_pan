const path = require('path');
const multer = require('multer');
const ApiError = require('../utils/apiError');

const UPLOAD_ROOT = path.resolve(__dirname, '..', 'uploads', 'field-photos');

const uploadPhoto = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (!file.mimetype || !file.mimetype.startsWith('image/')) {
      return cb(new ApiError(400, 'Only image files (JPG, PNG, WEBP) are allowed'));
    }
    return cb(null, true);
  },
});

module.exports = { uploadPhoto, UPLOAD_ROOT };
