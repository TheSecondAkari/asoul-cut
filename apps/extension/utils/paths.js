const path = require('path');

const extensionRoot = path.resolve(__dirname, '..');

module.exports = {
  extensionRoot,
  extensionOutput: path.join(
    extensionRoot,
    'build/asoul-video-cut-v3'
  ),
};
