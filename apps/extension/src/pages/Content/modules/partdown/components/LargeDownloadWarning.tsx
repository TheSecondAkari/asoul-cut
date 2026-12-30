import { Tooltip } from '@arco-design/web-react';
import { IconQuestionCircle } from '@arco-design/web-react/icon';

/** DASH / FLV 共用的大切片提醒；1000 MB 沿用原提示阈值，并非已实测的下载上限。 */
export function LargeDownloadWarning({
  sizeMB,
  children,
}: {
  sizeMB: number;
  children: string;
}) {
  if (!(sizeMB > 1000)) return null;

  return (
    <span style={{ display: 'block', color: 'red', fontSize: 12 }}>
      {children}
      <Tooltip content="未具体测试上限多少，1GB是暂时的推断。">
        <IconQuestionCircle
          style={{ marginLeft: 4, verticalAlign: 'middle' }}
        />
      </Tooltip>
    </span>
  );
}
