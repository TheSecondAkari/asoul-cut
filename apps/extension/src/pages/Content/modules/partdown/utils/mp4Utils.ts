import { getFileData } from "./detailed-fetch-blob";
import { recordDiagnostic } from "../../../../../utils/diagnostics";

const to3dim = (num: number) => Math.round(num * 1000) / 1000;

const toHttps = (url: string) => (url || '').replace(/^http:\/\//i, 'https://');

const getHost = (url: string) => {
    try {
        return new URL(url).host || url;
    } catch (e) {
        return url;
    }
};

// 轨道地址候选：B 站会按视频轮换 CDN（含第三方 PCDN），个别视频分到的节点对插件的
// Range 请求直接失败。只试首个地址就会让这些视频每次都解析失败，必须带 backup_url 一起试。
// 顺序沿用 B 站返回：base_url 在前、backup_url 依次在后，不额外判断"哪个 CDN 更好"。
const getCandidateUrls = (target: any) => {
    const list = [target?.base_url, target?.baseUrl];
    const backups = target?.backup_url || target?.backupUrl;
    if (Array.isArray(backups)) list.push(...backups);
    const urls: string[] = [];
    list.forEach((raw) => {
        if (typeof raw !== 'string' || !raw) return;
        const url = toHttps(raw); // http 地址在 https 页面会按混合内容被拦截
        if (!urls.includes(url)) urls.push(url);
    });
    return urls;
};

const mp4Utils = {
    // 因为该方法不完整。不使用。使用它的下面那个新的
    parseSidx: (dataView, offset) => {
        /* 
            注意：
            此方法只能解析sidx -> dash只需解析sidx就行
            以及header里面size不等于1和0的情况 -> 这里需要将来支持一下
            以及data部分version为0的情况 
         */

        let hex2a = function (hex) {
            var str = '';
            for (var i = 0; i < hex.length; i += 2)
                str += String.fromCharCode(parseInt(hex.substr(i, 2), 16));
            return str;
        };
        let trim1 = function (str) {
            return str.replace(/^\s\s*/, '').replace(/\s\s*$/, '');
        };
        const msg: any = {};
        msg.len = dataView.getUint32(offset); offset += 4;//获取header头size
        let type = dataView.getInt32(offset); offset += 4;
        msg.type = trim1(hex2a(type.toString(16)));//获取header头type

        msg.version = dataView.getUint8(offset); offset += 4;//获取version
        msg.reference_ID = dataView.getUint32(offset); offset += 4;//获取reference_ID
        msg.timescale = dataView.getUint32(offset); offset += 4;//timescale
        msg.earliest_presentation_time = dataView.getUint32(offset); offset += 4;//earliest_presentation_time
        msg.first_offset = dataView.getUint32(offset); offset += 4;//first_offset
        msg.reserved = dataView.getUint16(offset); offset += 2;//reserved
        msg.reference_count = dataView.getUint16(offset); offset += 2;//reference_count
        msg.entries = [];
        let reference_count = msg.reference_count;
        while (reference_count--) {
            let entry = {};
            let fourBytes = dataView.getUint32(offset); offset += 4;
            entry['reference_type'] = (fourBytes >> 31) & 1;
            entry['referenced_size'] = (fourBytes & 0x7fffffff);
            entry['subsegment_duration'] = dataView.getUint32(offset); offset += 4;
            fourBytes = dataView.getUint32(offset); offset += 4;
            entry['starts_with_SAP'] = (fourBytes >> 31) & 1;
            entry['SAP_type'] = (fourBytes >> 28) & 7;
            entry['SAP_delta_time'] = (fourBytes & 0x0fffffff);
            msg.entries.push(entry);
        }
        return msg;
    },
    parseSidxNew(dataView, offset) {
        const msg: any = {};
        const startOffset = offset;

        // 处理 size 字段
        const size = dataView.getUint32(offset); offset += 4;
        if (size === 1) {
            // 读取 largesize (64位)
            const high = dataView.getUint32(offset);
            const low = dataView.getUint32(offset + 4);
            msg.len = (BigInt(high) << BigInt(32)) | BigInt(low);
            offset += 8;
        } else {
            msg.len = size; // size=0 时可能需要外部处理
        }

        // 处理 type 字段（修复类型解析）
        const typeBytes = dataView.getUint32(offset);
        const typeStr = String.fromCharCode(
            (typeBytes >> 24) & 0xFF,
            (typeBytes >> 16) & 0xFF,
            (typeBytes >> 8) & 0xFF,
            typeBytes & 0xFF
        );
        msg.type = typeStr.trim();
        offset += 4;

        // 处理 version 和 flags (共4字节)
        msg.version = dataView.getUint8(offset); offset += 1;
        // eslint-disable-next-line no-mixed-operators
        const flags = dataView.getUint8(offset) << 16 | dataView.getUint16(offset + 1);
        offset += 3; // 跳过 flags 的3字节
        // 可选：将 flags 存入 msg
        msg.flags = flags;

        // 读取公共字段
        msg.reference_ID = dataView.getUint32(offset); offset += 4;
        msg.timescale = dataView.getUint32(offset); offset += 4;

        // 根据 version 处理时间和偏移
        if (msg.version === 0) {
            msg.earliest_presentation_time = dataView.getUint32(offset); offset += 4;
            msg.first_offset = dataView.getUint32(offset); offset += 4;
        } else if (msg.version === 1) {
            // 读取64位数值
            const eptHigh = dataView.getUint32(offset);
            const eptLow = dataView.getUint32(offset + 4);
            msg.earliest_presentation_time = (BigInt(eptHigh) << BigInt(32)) | BigInt(eptLow);
            offset += 8;

            const foHigh = dataView.getUint32(offset);
            const foLow = dataView.getUint32(offset + 4);
            msg.first_offset = (BigInt(foHigh) << BigInt(32)) | BigInt(foLow);
            offset += 8;
        } else {
            throw new Error(`Unsupported sidx version: ${msg.version}`);
        }

        // 保留字段和引用数量
        msg.reserved = dataView.getUint16(offset); offset += 2;
        msg.reference_count = dataView.getUint16(offset); offset += 2;

        // 处理每个引用条目
        msg.entries = [];
        for (let i = 0; i < msg.reference_count; i++) {
            let entry: any = {};
            let fourBytes = dataView.getUint32(offset); offset += 4;
            entry.reference_type = (fourBytes >> 31) & 0x1;
            entry.referenced_size = fourBytes & 0x7FFFFFFF;

            entry.subsegment_duration = dataView.getUint32(offset); offset += 4;

            fourBytes = dataView.getUint32(offset); offset += 4;
            entry.starts_with_SAP = (fourBytes >> 31) & 0x1;
            entry.SAP_type = (fourBytes >>> 28) & 0x7; // 修正位移
            entry.SAP_delta_time = fourBytes & 0x0FFFFFFF;

            msg.entries.push(entry);
        }

        // 计算实际读取的字节数，可用于验证
        msg.parsedSize = offset - startOffset;
        return msg;
    },
    handleDashVideoOrAudio: async (
        targetObj,
        label = '轨道',
        onProgress?: (info: { label: string; index: number; total: number }) => void
    ) => {
        const target = targetObj;
        if (target) {
            const {
                segment_base: { index_range },
            } = target;
            const [sidx_begin, sidx_end] = index_range
                .split('-')
                .map((i) => Number(i));
            const urls = getCandidateUrls(target);
            if (!urls.length) throw new Error(`${label}没有可用的地址`);
            for (let index = 0; index < urls.length; index++) {
                const base_url = urls[index];
                // 单个节点可能要等到超时，先把"正在试第几个"抛给 UI，避免用户以为卡死
                onProgress?.({
                    label,
                    index: index + 1,
                    total: urls.length,
                });
                try {
                    const fileHeadBlob = await getFileData({
                        url: base_url,
                        range: [0, sidx_end],
                        requirePartial: true, // 只取文件头，忽略 Range 的节点不能让它整档下载
                        timeout: 15000,
                    });
                    const targetMsg = mp4Utils.parseSidxNew(
                        new DataView(await fileHeadBlob.arrayBuffer()),
                        sidx_begin
                    );
                    // console.log('targetMsg', targetMsg, base_url);
                    const { first_offset = 0, entries, timescale, earliest_presentation_time } = targetMsg;

                    // 使用 earliest_presentation_time 作为起始时间(起始偏移值（单位：timescale）)，处理 BigInt 类型
                    const eptNumber = typeof earliest_presentation_time === 'bigint'
                        ? Number(earliest_presentation_time)
                        : (earliest_presentation_time || 0);

                    let currentTime = to3dim(eptNumber / timescale);
                    let currentOffset = sidx_end + Number(first_offset) + 1;
                    let cur_subsegment_duration = eptNumber; // 使用实际起始时间
                    const chunksMsg = entries.map((item) => {
                        const duration = to3dim(item.subsegment_duration / timescale);
                        const size = item.referenced_size;
                        const obj = { time: currentTime, offset: currentOffset, duration, size };
                        // 下面三个是下一个节点用的信息 
                        cur_subsegment_duration += item.subsegment_duration; // 累加subsegment_duration后再计算时间，避免提前算时间再加造成浮点误差
                        currentTime = to3dim(cur_subsegment_duration / timescale);
                        currentOffset += size;
                        return obj;
                    });
                    // 最后补一个节点
                    chunksMsg?.length && chunksMsg.push({
                        time: currentTime,
                        offset: currentOffset,
                        duration: 0,
                        size: 0,
                    });
                    return {
                        ...target,
                        base_url, // 后续下载必须沿用这次真正可用的地址
                        chunksMsg,
                        fileHeadLength: sidx_end + 1,
                        fileHeadBlob: fileHeadBlob,
                    };
                } catch (e: any) {
                    const reason = `${e?.message || e}`.slice(0, 120);
                    console.log('as_cut_candidate_error', getHost(base_url), reason);
                    recordDiagnostic('sidx', `${getHost(base_url)} ${reason}`);
                }
            }
            // 只有整池候选都失败才抛错。面板只告诉用户失败，
            // 每个域名各自的失败原因见诊断文件与控制台的 as_cut_candidate_error
            throw new Error(`${label}解析失败（已尝试 ${urls.length} 个地址）`);
        }
        return {}
    }
};

export { mp4Utils };