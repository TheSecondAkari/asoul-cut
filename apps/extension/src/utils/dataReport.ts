import axios from "axios";
import dayjs from "dayjs";
import { v4 as uuid } from 'uuid';
import { AppVersion, browserApp } from ".";
import { S3, PutObjectCommand } from "@aws-sdk/client-s3";
import { Cloud } from "laf-client-sdk";

const isReport = false // 免费的服务到期了，不能用了。 暂时也不想切换新的，先不管了

const host = 'https://4c39en.lafyun.com/'
const request = async (type: string, params: any) => {
    if (isReport && params.uuid)
        return await axios.post(host + type, params)
    else return {}
}

const config = {
    uuid: '',
    browser: browserApp,
    version: AppVersion
}

// 初始化
chrome.storage.sync.get(['uuid'], (result) => {
    if (!result.uuid) {
        const id = uuid();
        chrome.storage.sync.set({ uuid: id }, () => {
            config.uuid = id
            request('report_user', config)
        });
    }
    else {
        config.uuid = result.uuid
    }
})

export const dau_report = async (params: any) => {
    const lastDauTimeKey = 'as-vc-last-dau-time';
    const lastTime = localStorage.getItem(lastDauTimeKey);
    const today = dayjs().format('YYYY-MM-DD')
    if (lastTime !== today) {
        request('dau_report', { ...config, ...params })
        localStorage.setItem(lastDauTimeKey, today);
    }

}

export const action_report = async (params: any) => {
    request('action_report', { ...config, ...params });
}

export const check_latest = async () => {
    if (isReport) {
        const lastCheckTimeKey = 'as-vc-check-version-time';
        const lastTime = localStorage.getItem(lastCheckTimeKey);
        const today = dayjs().format('YYYY-MM-DD')
        if (lastTime !== today) {
            localStorage.setItem(lastCheckTimeKey, today);
            const { version } = config
            const res: any = await axios.post('https://4c39en.lafyun.com/check_latest', { version });
            return res.data?.data || {};
        }
    }
    return {}
}

export const share_theme = async (params: any) => {
    return await axios.post(host + 'share_theme', { ...params, uuid: config.uuid })
}

export const getSharedThemes = async (params: any) => {
    return await axios.post(host + 'get_themes', params)
}

// 图片上传服务
const APPID = "4c39en";

const cloud = new Cloud({
    baseUrl: `https://${APPID}.lafyun.com`,
    getAccessToken: () => localStorage.getItem("access_token") || '',
});

export const ImgUploadLaf = async (imgFile: File) => {
    if (imgFile && imgFile.name) {
        // 获取云存储临时令牌
        const { credentials, endpoint, region } = await cloud.invokeFunction(
            "get-oss-sts",
            {}
        );

        const s3 = new S3({
            endpoint: endpoint,
            region: region,
            credentials: {
                accessKeyId: credentials.AccessKeyId,
                secretAccessKey: credentials.SecretAccessKey,
                sessionToken: credentials.SessionToken,
                expiration: credentials.Expiration,
            },
            forcePathStyle: true,
        });

        // bucket name prefixed with appid
        const bucket = `${APPID}-imgs`;
        const cmd = new PutObjectCommand({
            Bucket: bucket,
            Key: imgFile.name,
            Body: imgFile, // 文件内容可以是二进制数据，也可以是文本数据， 或者是 File 对象
            ContentType: "multipart/form-data",
        });

        const res = await s3.send(cmd);
        if (res.$metadata.httpStatusCode === 200) {
            return `https://oss.lafyun.com/4c39en-imgs/${imgFile.name}`
        }
    }
    return ''
}