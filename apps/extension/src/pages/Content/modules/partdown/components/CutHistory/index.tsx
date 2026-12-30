import {
  CSSProperties,
  forwardRef,
  useImperativeHandle,
  useMemo,
  useState,
} from 'react';
import { Empty, Input, List, Space, Typography } from '@arco-design/web-react';
import { IconClose, IconDelete, IconLink } from '@arco-design/web-react/icon';
import { deleteLocalHistoryItem, getLocalHistory } from './utils';
import { debounce } from 'lodash';
import './index.css';
interface CutHistoryProps {
  wrapperStyle?: CSSProperties;
  styleKey?: string;
}

export interface HistoryItem {
  key: string;
  v_id: string;
  v_title: string;
  v_start: string;
  v_end: string;
  v_p?: number;
  c_time: string;
  urlPath: string;
}

export const CutHistory = forwardRef((props: CutHistoryProps, ref) => {
  const { wrapperStyle, styleKey = 'as_cut' } = props;
  const [visible, setVisible] = useState(false);
  const [listData, setListData] = useState(() => getLocalHistory());
  const [searchValue, setSearchValue] = useState('');
  const [showList, setShowList] = useState<HistoryItem[]>(() =>
    getLocalHistory()
  );

  const reFetchHistory = () => {
    const list = getLocalHistory();
    setListData(list);
    getfilterList(list, searchValue, true);
  };

  useImperativeHandle(ref, () => ({
    setVisible: (value) => {
      if (typeof value === 'boolean') setVisible(value);
      else setVisible((v) => !v);
    },
    reFetchHistory,
  }));

  const getfilterList = useMemo(() => {
    const debounceAction = debounce((list: HistoryItem[], search?: string) => {
      if (search) {
        const v = search.toLocaleLowerCase();
        setShowList(
          list.filter((item) => item.v_title.toLocaleLowerCase().includes(v))
        );
      } else setShowList(list);
    }, 500);
    const action = (list: HistoryItem[], search?: string) => {
      if (search) {
        const v = search.toLocaleLowerCase();
        setShowList(
          list.filter((item) => item.v_title.toLocaleLowerCase().includes(v))
        );
      } else setShowList(list);
    };
    return (list: HistoryItem[], search?: string, immediately?: boolean) => {
      if (immediately) action(list, search);
      else debounceAction(list, search);
    };
  }, []);

  return visible ? (
    <div className="as_cut_history_wrapper" style={wrapperStyle}>
      <IconClose
        style={{
          strokeWidth: 5,
          position: 'absolute',
          top: 2,
          right: 2,
          zIndex: 10,
        }}
        className={`${styleKey}-text-button`}
        onClick={() => setVisible(false)}
      />
      <Input.Search
        value={searchValue}
        onChange={(v) => {
          setSearchValue(v);
          getfilterList(listData, v);
        }}
        placeholder="输入视频标题搜索"
        style={{ height: 36 }}
      />
      <div className="as_cut_history_content">
        {showList?.length ? (
          <List
            className="as_cut_history-list"
            pagination={{ pageSize: 10, size: 'mini', hideOnSinglePage: true }}
            dataSource={showList}
            render={(item: HistoryItem, index) => (
              <List.Item
                key={item.key + index}
                style={{ padding: '4px 12px' }}
                actionLayout="vertical"
              >
                <div
                  style={{ display: 'flex', justifyContent: 'space-between' }}
                >
                  <Typography.Paragraph
                    style={{ fontWeight: 550, margin: 0 }}
                    ellipsis={{ rows: 1, showTooltip: true }}
                  >
                    {item.v_title}
                  </Typography.Paragraph>
                  <Space>
                    <IconLink
                      style={{ strokeWidth: 5 }}
                      className={`${styleKey}-text-button`}
                      onClick={() =>
                        window.open(
                          `https://www.bilibili.com${item.urlPath}${
                            item.v_p ? `?p=${item.v_p}` : ''
                          }`
                        )
                      }
                    />
                    <IconDelete
                      style={{ strokeWidth: 5 }}
                      className={`${styleKey}-text-button`}
                      onClick={() => {
                        deleteLocalHistoryItem(item);
                        reFetchHistory();
                      }}
                    />
                  </Space>
                </div>

                <div
                  style={{
                    fontSize: '12px',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                  }}
                >
                  <div>
                    <span>
                      片段：{item.v_start} ~ {item.v_end}
                    </span>
                    {item.v_p ? (
                      <span style={{ marginLeft: 8 }}>剧集：p{item.v_p}</span>
                    ) : null}
                  </div>
                  <div>{item.c_time}</div>
                </div>
              </List.Item>
            )}
          />
        ) : (
          <Empty style={{ marginTop: 88 }} />
        )}
      </div>
    </div>
  ) : null;
});
