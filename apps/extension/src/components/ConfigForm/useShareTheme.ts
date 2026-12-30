import React from 'react';
import md5 from 'md5';
import { LocalImgModel } from '../../models/LocalImgModel';
import { ImgUploadLaf } from '../../utils/dataReport';


const useShareTheme = () => {
    const { userImgs } = LocalImgModel.useContainer();

    // 第一个参数dataUrl是一个base64的字符串。第二个参数是文件名可以随意命名
    const base64toFile = (dataurl, filename = 'file') => {
        let arr = dataurl.split(',');
        let mime = arr[0].match(/:(.*?);/)[1];
        // suffix是该文件的后缀
        let suffix = mime.split('/')[1];
        // atob 对经过 base-64 编码的字符串进行解码
        let bstr = atob(arr[1]);
        // n 是解码后的长度
        let n = bstr.length;
        // Uint8Array 数组类型表示一个 8 位无符号整型数组 初始值都是 数子0
        let u8arr = new Uint8Array(n);
        // charCodeAt() 方法可返回指定位置的字符的 Unicode 编码。这个返回值是 0 - 65535 之间的整数
        while (n--) {
            u8arr[n] = bstr.charCodeAt(n);
        }
        // new File返回File对象 第一个参数是 ArraryBuffer 或 Bolb 或Arrary 第二个参数是文件名
        // 第三个参数是 要放到文件中的内容的 MIME 类型
        return new File([u8arr], `${filename}.${suffix}`, {
            type: mime,
        });
    }

    const handleImg = (src?: string, base64ToFile?: boolean) => {
        if (!src) return undefined;
        if (/^https?:/.test(src) || src.startsWith('chrome-extension://')) {
            return src;
        } else {
            let dataUrl = userImgs.find((i) => i.name === src)?.src || src
            if (base64ToFile && /^data:image\/.*/.test(dataUrl)) {
                dataUrl = base64toFile(dataUrl, md5(dataUrl))
            }
            return dataUrl;
        }
    };

    const formatImgs = (config: any, base64ToFile?: boolean) => {
        const obj = JSON.parse(JSON.stringify(config));
        if (obj?.theme?.fanIcon) {
            obj.theme.fanIcon = handleImg(obj.theme.fanIcon, base64ToFile)
        }
        if (obj?.theme?.mainImg?.src) {
            obj.theme.mainImg.src = handleImg(obj.theme.mainImg.src, base64ToFile)
        }
        if (obj?.theme?.background?.src) {
            obj.theme.background.src = handleImg(obj.theme.background.src, base64ToFile)
        }
        return obj;
    };

    const uploadFormatImgs = async (config: any,) => {
        const obj = config;
        obj.key = 'shared_' + obj.key;
        const { fanIcon, mainImg, background } = obj.theme || {}
        if (typeof fanIcon === 'object') {
            const uploadUrl = await ImgUploadLaf(fanIcon);
            if (!uploadUrl) return;
            obj.theme.fanIcon = uploadUrl;
        }
        if (typeof mainImg?.src === 'object') {
            const uploadUrl = await ImgUploadLaf(mainImg.src);
            if (!uploadUrl) return;
            obj.theme.mainImg.src = uploadUrl
        }
        if (typeof background?.src === 'object') {
            const uploadUrl = await ImgUploadLaf(background.src);
            if (!uploadUrl) return;
            obj.theme.background.src = uploadUrl
        }
        return obj;
    }

    return { formatImgs, uploadFormatImgs }
}

export default useShareTheme;