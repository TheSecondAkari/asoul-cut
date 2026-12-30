import React, { useState } from 'react';
import { Modal, Button, Input, Alert, Message } from '@arco-design/web-react';
import useShareTheme from './useShareTheme';
import { share_theme } from '../../utils/dataReport';

interface IProps {
  visible: boolean;
  themeConfig: any;
  success?: (theme: any) => void;
  close?: () => void;
}

function UploadThemeModal(props: IProps) {
  const { visible, themeConfig, success, close } = props;
  const [sharedAuthor, setSharedAuthor] = useState('');
  const [uploading, setUploading] = useState(false);
  const { formatImgs, uploadFormatImgs } = useShareTheme();

  const shareTheme = async (theme) => {
    setUploading(true);
    const formatTheme = formatImgs(theme, true);
    const uploadedTheme = await uploadFormatImgs(formatTheme);
    if (uploadedTheme?.key) {
      const params = {
        ...uploadedTheme,
        author: sharedAuthor,
        isUpload: undefined,
      };
      const res = await share_theme(params);
      if (res?.data?.code === 0) {
        Message.success('真心感谢你的分享，审核通过需要一些时间');
        success?.(params);
      } else {
        Message.error(res?.data?.message || '分享失败');
      }
    }
    setUploading(false);
  };

  return (
    <div>
      <Modal
        title={`分享主题`}
        visible={visible}
        onOk={() => {
          shareTheme(themeConfig);
        }}
        okText="分享"
        okButtonProps={{
          disabled: !/\S/.test(sharedAuthor),
          loading: uploading,
        }}
        cancelButtonProps={{
          disabled: uploading,
        }}
        onCancel={() => {
          close?.();
        }}
        autoFocus={false}
        focusLock={true}
      >
        <div>当前选中主题：{`[${themeConfig.label}]`}</div>
        <Input
          style={{ margin: '8px 0 -8px' }}
          placeholder="请输入分享者名称,b站名称(随意都可以，最好能识别身份)"
          value={sharedAuthor}
          onChange={(v) => setSharedAuthor(v)}
        ></Input>
        <Alert
          style={{ marginTop: 16 }}
          content="感谢你的分享ヾ(≧▽≦*)o，请尽量保证当前主题是最终版"
        />
      </Modal>
    </div>
  );
}

export default UploadThemeModal;
