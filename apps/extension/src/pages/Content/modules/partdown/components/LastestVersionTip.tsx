import { Tooltip } from '@arco-design/web-react';
import { IconQuestionCircle } from '@arco-design/web-react/icon';
import { useEffect, useState } from 'react';
import { check_latest } from '../../../../../utils/dataReport';

export const LastestVersionTip = (props: any) => {
  const { style } = props;
  const [latestVersionInfo, setLatestVersionInfo] = useState<any>(); // 最新版本信息

  const { isLatest, info } = latestVersionInfo || {};

  const getTips = async () => {
    setLatestVersionInfo(await check_latest());
  };

  useEffect(() => {
    if (!latestVersionInfo) {
      getTips();
    }
  }, []);

  return isLatest === false ? (
    <div style={{ fontSize: '13px', color: 'red', ...style }}>
      <Tooltip
        content={
          <div style={{ whiteSpace: 'pre-wrap' }}>
            {info?.tip || ''}
            {info?.uploadDoc ? (
              <div>
                <a
                  href={info?.uploadDoc}
                  target="_blank"
                  rel="noreferrer"
                  style={{ color: '#47e1ff' }}
                >
                  更新文档
                </a>
              </div>
            ) : null}
            {info?.downloadLink ? (
              <div>
                <a
                  href={info?.downloadLink}
                  target="_blank"
                  rel="noreferrer"
                  style={{ color: '#47e1ff' }}
                >
                  新版本下载
                </a>
              </div>
            ) : null}
            <div>
              采用本地加载的用户可前往更新，Edge商店的可等待商店审核通过后自动更新
            </div>
          </div>
        }
      >
        插件提醒,每天提醒一次
        <IconQuestionCircle style={{ color: 'red', marginLeft: 6 }} />
      </Tooltip>
    </div>
  ) : null;
};
