// Do this as the first thing so that any code reading it knows the right env.
process.env.BABEL_ENV = 'production';
process.env.NODE_ENV = 'production';
process.env.ASSET_PATH = '/';
const isAnalyze = process.env.IsAnalyze === '1';

const Obfuscator = require('webpack-obfuscator');
const BundleAnalyzerPlugin =
  require('webpack-bundle-analyzer').BundleAnalyzerPlugin;

var webpack = require('webpack'),
  config = require('../webpack.config');

// 代码加密, 会大大加长编译时间，并且增大17MB
// !更严重的是，会导致某些专门的方法执行不了。估计是重命名了，导致变了。 不一定，需要测试
const encrypt = false && !isAnalyze; // 是否开启。 开启后，会导致商店审核无法通过
encrypt &&
  config.plugins.push(
    new Obfuscator(
      {
        // 选项
        sourceMap: false, // 是否生成source map文件，默认为true
        compact: true, // 是否压缩代码，默认为true
        controlFlowFlattening: true, // 是否对控制流进行扁平化，默认为true
        controlFlowFlatteningThreshold: 0.75, // 控制流扁平化的阈值，默认为0.75
        numbersToExpressions: true, // 是否将数字转换为表达式，默认为true
        selfDefending: true,
        simplify: true, // 是否简化代码，默认为true
        shuffleStringArray: true, // 是否打乱字符串数组，默认为true
        splitStrings: true, // 是否拆分字符串，默认为true
        splitStringsChunkLength: 10, // 拆分字符串时的块长度，默认为10
        stringArrayThreshold: 0.75, // 字符串数组的阈值，低于该值的字符串会被放入数组，默认为0.75
        unicodeEscapeSequence: false, // 是否使用unicode转义序列，默认为true

      },
      [
        '*.js', // 默认排除所有 JS 文件
        '!**/contentScript.bundle.js' // 但包含 xxxx.js（使用 ! 取反）
      ]
    )
  );

isAnalyze &&
  config.plugins.push(
    new BundleAnalyzerPlugin({
      analyzerMode: 'server', // 模式：server（启动服务）、static（生成HTML文件）、disabled（不启动）
      analyzerPort: 8888, // 默认端口
      openAnalyzer: true, // 完成后自动打开浏览器
      generateStatsFile: false, // 是否生成 stats.json 文件
    })
  );

delete config.chromeExtensionBoilerplate;

config.mode = 'production';

webpack(config, function (err, stats) {
  if (err) {
    console.error(err);
    process.exitCode = 1;
    return;
  }
  console.log(stats.toString({ all: false, errors: true, warnings: true, timings: true }));
  if (stats.hasErrors()) process.exitCode = 1;
});
