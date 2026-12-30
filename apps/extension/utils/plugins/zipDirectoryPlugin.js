const path = require('path');
const fs = require('fs');
const archiver = require('archiver');

class ZipDirectoryPlugin {
    constructor(options) {
        // 默认配置
        this.options = Object.assign({
            sourceDir: 'src/assets',   // 需要压缩的源目录
            outputPath: 'static',      // 输出到构建目录的子目录
            zipName: 'assets.zip'      // 生成的 ZIP 文件名
        }, options);
    }

    apply(compiler) {
        compiler.hooks.afterEmit.tapAsync('ZipDirectoryPlugin', (compilation, callback) => {
            const outputPath = path.resolve(
                compiler.options.output.path,
                this.options.outputPath
            );

            // 创建输出目录
            if (!fs.existsSync(outputPath)) {
                fs.mkdirSync(outputPath, { recursive: true });
            }

            const output = fs.createWriteStream(
                path.join(outputPath, this.options.zipName)
            );

            const archive = archiver('zip', {
                zlib: { level: 9 } // 最高压缩级别
            });

            output.on('close', () => {
                console.log(`ZIP 文件已生成，大小：${archive.pointer()} bytes`);
                callback();
            });

            archive.on('warning', (err) => {
                if (err.code === 'ENOENT') {
                    console.warn(err);
                } else {
                    throw err;
                }
            });

            archive.on('error', (err) => {
                throw err;
            });

            archive.pipe(output);

            // 添加目录内容
            const sourcePath = path.resolve(this.options.sourceDir);
            if (!fs.existsSync(sourcePath)) {
                throw new Error(`源目录不存在：${sourcePath}`);
            }

            archive.directory(sourcePath, false);

            archive.finalize();
        });
    }
}

module.exports = ZipDirectoryPlugin;