/***
 * Copyright (C) 2018 Qli5. All Rights Reserved.
 *
 * @author qli5 <goodlq11[at](163|gmail).com>
 *
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 */

/**
 * A more powerful fetch with
 *   1. onprogress handler
 *   2. partial response getter
 */

/* eslint-disable */
// @ts-nocheck
import { recordDiagnostic, sanitizeUrl } from '../../../../../utils/diagnostics';

class DetailedFetchBlob {
  constructor(
    input,
    init = {},
    onprogress = init.onprogress,
    onabort = init.onabort,
    onerror = init.onerror,
    fetch = init.fetch || top.fetch
  ) {
    //! Fire in the Fox fix， 火狐如果需要使用，这里请对照着修改方法里的内容
    if (this.firefoxConstructor(input, init, onprogress, onabort, onerror))
      return;

    //! init.cacheLoaded 没有使用，如果要使用，请仔细检查这个方法的逻辑
    // 记录信息、初始化信息
    const { extra, ...config } = init;
    const { range, breakpointRetry, requirePartial, timeout } = extra || {};
    this.url = input;
    this.range = range;
    this.fetchConfig = config
    this.onprogress = onprogress;
    this.onabort = onabort;
    this.onerror = onerror;
    this.abort = null;
    this.loaded = init.cacheLoaded || 0; // 已下载长度
    this.total = 0; // 总长度
    this.lengthComputable = false; // 长度是否可以计算
    this.buffer = []; // 已下载缓存
    this.blob = null; // 已下载缓存生成的blob
    this.reader = null;
    this.finish = false;
    this.breakpointRetry = breakpointRetry || false;
    this.requirePartial = Boolean(requirePartial); // 是否强制要求 206 局部响应
    this.timeoutMs = Number(timeout) || 0;
    this.timedOut = false;
    this.judgeFinish = () => {
      const rangeSize = Number(this.range?.[1]) - Number(this.range?.[0]) + 1;
      const size1 = rangeSize > 0 ? rangeSize : 0
      const size2 = Number(this.total) > 0 ? Number(this.total) : 0
      const total = size2 || size1;
      return total > 0 && this.loaded >= total
    }

    // 执行请求
    this.handleRequestAction();
  }

  // 处理请求区间
  handleRangeFormat() {
    const range = this.range;
    const fetchConfig = this.fetchConfig
    let url = this.url;
    const start = range?.[0] >= 0 ? range[0] + this.loaded : ''
    if (start) url += `&bstart=${start}`;
    const headers = range
      ? { Range: `bytes=${start}-${range[1] >= 0 ? range[1] : ''}` }
      : {}// 设置请求区间的处理
    return {
      url,
      fetchConfig: {
        ...fetchConfig,
        headers: { ...(fetchConfig.headers || {}), ...headers }
      }
    }
  }

  // 只接受“从请求起点开始的局部响应”。CDN 忽略 Range 回 200 时会退化成整档下载，
  // 长视频必然在半路失败，所以这里直接拒绝，交给上层换下一个候选地址。
  assertPartialResponse(res) {
    const start = (Number(this.range?.[0]) || 0) + this.loaded;
    const end = Number(this.range?.[1]);
    const requested = end >= 0 ? end - start + 1 : 0;
    const contentRange = res.headers.get('Content-Range') || '';
    const matched = contentRange.match(/bytes\s+(\d+)-(\d+)/i);
    if (res.status === 206 && matched && Number(matched[1]) === start) return;
    // 整个文件本来就落在请求区间内时，服务器回 200 是合法的
    const length = Number(res.headers.get('Content-Length'));
    if (res.status === 200 && requested > 0 && length > 0 && length <= requested) return;
    try {
      const canceled = res.body?.cancel?.();
      if (canceled?.catch) canceled.catch(() => { });
    } catch (e) { }
    recordDiagnostic(
      'fetch',
      `${sanitizeUrl(this.url)} Range ${this.range?.[0]}-${this.range?.[1]} loaded=${this.loaded} HTTP ${res.status}${contentRange ? ' ' + contentRange : ''} 不是从 ${start} 开始的局部响应`
    );
    throw new Error(
      `CDN 未按 Range 返回（HTTP ${res.status}${contentRange ? '，Content-Range: ' + contentRange : ''}）`
    );
  }

  // 处理请求生成、执行。（并添加停止等手动操作）
  handleRequestAction() {
    // Now I know why standardizing cancelable Promise is that difficult
    // PLEASE refactor me!

    // 使用 AbortController 去 手动停止fetch请求  
    const controller = new AbortController();  // 创建一个AbortController实例 
    const signal = controller.signal;  // 获取signal  
    const fetchStop = () => { try { controller?.abort?.(); } catch (e) { } }
    // 超时只给解析这类短请求用，命中后标记原因再 abort，避免上层只看到 AbortError
    const timer = this.timeoutMs
      ? setTimeout(() => {
        this.timedOut = true;
        recordDiagnostic(
          'fetch',
          `${sanitizeUrl(this.url)} Range ${this.range?.[0]}-${this.range?.[1]} loaded=${this.loaded} 超时 ${this.timeoutMs}ms`
        );
        fetchStop();
      }, this.timeoutMs)
      : null;
    const clearTimer = () => { if (timer) clearTimeout(timer); };
    const { url, fetchConfig } = this.handleRangeFormat()
    this.blobPromise = fetch(url, { ...fetchConfig, signal }).then(
      /** @param {Response} res */(res) => {
        if (this.reader == 'cancel')
          return res.body
            .getReader()
            .cancel()
            .then(() => null);
        if (!res.ok) {
          recordDiagnostic(
            'fetch',
            `${sanitizeUrl(this.url)} Range ${this.range?.[0]}-${this.range?.[1]} HTTP ${res.status} ${res.statusText}`
          );
          throw `HTTP Error ${res.status}: ${res.statusText}`;
        }
        if (this.requirePartial) this.assertPartialResponse(res);
        this.lengthComputable = res.headers.has('Content-Length');
        this.total = (this.loaded + parseInt(res.headers.get('Content-Length'))) || Infinity;
        if (this.lengthComputable) {
          this.reader = res.body.getReader();
          return (this.blob = this.consume());
        } else {
          if (this.onprogress)
            this.onprogress(this.loaded, this.total, this.lengthComputable);
          return (this.blob = res.blob());
        }
      }
    );
    this.blobPromise.then(() => {
      clearTimer();
      // 请求结果已完成，移除 停止、取消方法
      this.finish = this.judgeFinish(); // 标记请求是否完成获取全部数据
      this.abort = () => { }
      this.cancel = () => { }
    });
    this.blobPromise.catch((e) => { clearTimer(); this.onerror({ target: this, type: e }) });
    this.promise = this.blobPromise.catch((e) => {
      throw this.timedOut ? new Error(`请求超时（${this.timeoutMs}ms）`) : e;
    });
    this.abort = () => {
      if (this.reader) this.reader.cancel('abort').then(() => { this.reader = null; fetchStop(); });
      else { fetchStop() }
      this.onabort({ target: this, type: 'abort' });
    }
    this.cancel = () => {
      if (this.reader) this.reader.cancel().then(() => { this.reader = null; fetchStop(); });
      else { this.reader = 'cancel'; fetchStop() }
      this.onabort({ target: this, type: 'cancel' });
      this.buffer = [];
      this.blob = null;
    }
  }

  async retry() {
    // console.log('获取', '!this.judgeFinish():', !this.judgeFinish(), this.range[1] - this.range[0] + 1, this.loaded,)
    if (this.breakpointRetry) {
      if (this.range.length === 2 && !this.judgeFinish()) {
        this.handleRequestAction(); // 执行
      }
    }
    return this.promise;
  }

  getPartialBlob() {
    return new Blob(this.buffer);
  }

  async getBlob() {
    return this.promise;
  }

  // async 声明函数pump为异步函数
  async pump() {
    // 循环执行
    while (true) {
      // 读取文件内容，返回一个包含done和value的对象
      let { done, value } = await this.reader.read();
      // 如果done为true，返回加载的文件大小
      if (done) return this.loaded;
      // 加载的文件大小加上当前文件大小
      this.loaded += value.byteLength;
      // 将当前文件内容放入buffer数组中
      this.buffer.push(new Blob([value]));
      // 如果onprogress回调函数存在，则执行onprogress回调函数
      if (this.onprogress)
        this.onprogress(this.loaded, this.total, this.lengthComputable);
    }
  }

  // 异步函数consume，用于消费文件内容
  async consume() {
    // 执行pump函数，加载文件内容
    await this.pump();
    // 如果文件加载完成，则创建一个新的blob对象，并将buffer数组中的内容放入blob对象中
    if (this.judgeFinish()) {
      this.blob = new Blob(this.buffer);
      this.buffer = null;
      return this.blob;
    }
    // 如果文件加载未完成，则返回一个新的空blob对象
    else return new Blob([]);
  }

  firefoxConstructor(
    input,
    init = {},
    onprogress = init.onprogress,
    onabort = init.onabort,
    onerror = init.onerror
  ) {
    if (!top.navigator.userAgent.includes('Firefox')) return false;

    const firefoxVersionM = top.navigator.userAgent.match(/Firefox\/(\d+)/);
    const firefoxVersion = firefoxVersionM && +firefoxVersionM[1];
    if (firefoxVersion >= 65) {
      // xhr.responseType "moz-chunked-arraybuffer" is deprecated since Firefox 68
      // but res.body is implemented since Firefox 65
      return false;
    }

    this.onprogress = onprogress;
    this.onabort = onabort;
    this.onerror = onerror;
    this.abort = null;
    this.loaded = init.cacheLoaded || 0;
    this.total = init.cacheLoaded || 0;
    this.lengthComputable = false;
    this.buffer = [];
    this.blob = null;
    this.reader = undefined;
    this.blobPromise = new Promise((resolve, reject) => {
      let xhr = new XMLHttpRequest();
      xhr.responseType = 'moz-chunked-arraybuffer';
      xhr.onload = () => {
        resolve((this.blob = new Blob(this.buffer)));
        this.buffer = null;
      };
      let cacheLoaded = this.loaded;
      xhr.onprogress = (e) => {
        this.loaded = e.loaded + cacheLoaded;
        this.total = e.total + cacheLoaded;
        this.lengthComputable = e.lengthComputable;
        this.buffer.push(new Blob([xhr.response]));
        if (this.onprogress)
          this.onprogress(this.loaded, this.total, this.lengthComputable);
      };
      xhr.onabort = (e) => this.onabort({ target: this, type: 'abort' });
      xhr.onerror = (e) => {
        this.onerror({ target: this, type: e.type });
        reject(e);
      };
      this.abort = xhr.abort.bind(xhr);
      xhr.open(init.method || 'get', input);
      if (init.headers) {
        Object.entries(init.headers).forEach(([header, value]) => {
          xhr.setRequestHeader(header, value);
        });
      }
      xhr.send();
    });
    this.promise = this.blobPromise;
    this.then = this.promise.then.bind(this.promise);
    this.catch = this.promise.catch.bind(this.promise);
    return true;
  }
}

export default DetailedFetchBlob;

interface getFileDataParams {
  url: string;
  range?: [number, number];
  onProcess?: (loaded: any, total: any) => void;
  onError?: ({ target, type }?: any) => void;
  breakpointRetry?: boolean;
  fetchQuests?: any[];
  requirePartial?: boolean; // 强制要求 206 局部响应；忽略 Range 的节点直接失败
  timeout?: number; // 超时毫秒，0 表示不限
}

export const getFileData = async (params: getFileDataParams) => {
  const { url, range, onError, onProcess, breakpointRetry, fetchQuests, requirePartial, timeout } = params;
  let burl = url;
  const partialFLVFromCache: any = undefined;
  if (range?.[0] && range?.[1] && range?.[0] > range?.[1]) return;

  let opt: any = {
    fetch: window.fetch,
    method: 'GET',
    mode: 'cors',
    cache: 'default',
    referrerPolicy: 'no-referrer-when-downgrade',
    cacheLoaded: partialFLVFromCache ? partialFLVFromCache.size : 0,
    extra: { range, breakpointRetry, requirePartial, timeout },
  };
  opt.onprogress = (loaded: any, total: any) => {
    onProcess?.(loaded, total);
  };
  opt.onerror = opt.onabort = ({ target, type }: any) => {
    console.log('error', type);
    onError?.()
  };
  let fch = new DetailedFetchBlob(burl, opt);
  fetchQuests?.push(fch); // 存出去给外层调用
  let theBlob = await fch.getBlob();
  return theBlob;
};
