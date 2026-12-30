# 本地媒体样本

`audio.m4a` 为自行生成的 2 秒、48 kHz、单声道静音 AAC/MP4（4480 字节），
不含外部素材。由全零 16-bit PCM WAV 经 macOS
`afconvert -f m4af -d aac input.wav audio.m4a` 生成。

仅 Rust 本地 smoke 使用，不进入 release。精简 vendor FFmpeg 不带 WAV
demuxer，因此用与真实媒体一致的 MP4 容器验证转码、发布和取消。
