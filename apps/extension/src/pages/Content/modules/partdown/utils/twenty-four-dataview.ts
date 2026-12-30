/* eslint-disable */

/***
 * Copyright (C) 2018 Qli5. All Rights Reserved.
 *
 * @author qli5 <goodlq11[at](163|gmail).com>
 *
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 */

/* eslint-disable */
// @ts-nocheck

class TwentyFourDataView {
  // 构造函数，接收可变参数arr
  constructor(...arr) {
    // 创建DataView对象
    const obj = new DataView(...arr);
    // 添加getUint24方法，用于获取24位无符号整数
    obj.getUint24 = function (byteOffset, littleEndian) {
      // 如果littleEndian为true，抛出异常
      if (littleEndian) throw 'littleEndian int24 not implemented';
      // 返回从byteOffset-1位置开始，无符号32位整数的低16位
      return this.getUint32(byteOffset - 1) & 0x00ffffff;
    };
    // 添加setUint24方法，用于设置24位无符号整数
    obj.setUint24 = function (byteOffset, value, littleEndian) {
      // 如果littleEndian为true，抛出异常
      if (littleEndian) throw 'littleEndian int24 not implemented';
      // 如果value大于0x00ffffff，抛出异常
      if (value > 0x00ffffff) throw 'setUint24: number out of range';
      // 获取value的高16位
      let msb = value >> 16;
      // 获取value的低16位
      let lsb = value & 0xffff;
      // 设置byteOffset位置的8位无符号整数为msb
      this.setUint8(byteOffset, msb);
      // 设置byteOffset+1位置的16位无符号整数为lsb
      this.setUint16(byteOffset + 1, lsb);
    };
    // 添加indexOf方法，用于查找指定字符串
    obj.indexOf = function (
      search,
      startOffset = 0,
      endOffset = this.byteLength - search.length + 1
    ) {
      // I know it is NAIVE
      // 如果search有charCodeAt方法，则使用charCodeAt方法
      if (search.charCodeAt) {
        // 从startOffset开始，遍历endOffset位置
        for (let i = startOffset; i < endOffset; i++) {
          // 如果当前字节不等于search的第一个字符，则继续遍历
          if (this.getUint8(i) != search.charCodeAt(0)) continue;
          // 初始化found为1
          let found = 1;
          // 遍历search的长度
          for (let j = 0; j < search.length; j++) {
            // 如果当前字节不等于search的j位置，则将found置为0，并跳出循环
            if (this.getUint8(i + j) != search.charCodeAt(j)) {
              found = 0;
              break;
            }
          }
          // 如果found为1，则返回当前字节的位置
          if (found) return i;
        }
        // 如果没有找到，则返回-1
        return -1;
      } else {
        // 如果search没有charCodeAt方法，则使用字符串
        for (let i = startOffset; i < endOffset; i++) {
          // 如果当前字节不等于search的第一个字符，则继续遍历
          if (this.getUint8(i) != search[0]) continue;
          // 初始化found为1
          let found = 1;
          // 遍历search的长度
          for (let j = 0; j < search.length; j++) {
            // 如果当前字节不等于search的j位置，则将found置为0，并跳出循环
            if (this.getUint8(i + j) != search[j]) {
              found = 0;
              break;
            }
          }
          // 如果found为1，则返回当前字节的位置
          if (found) return i;
        }
        // 如果没有找到，则返回-1
        return -1;
      }
    };

    // 返回obj
    return obj;
  }
}

// 导出TwentyFourDataView
export default TwentyFourDataView;
