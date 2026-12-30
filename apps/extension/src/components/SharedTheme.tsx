import { useEffect, useState } from 'react';
import {
  Grid,
  Button,
  Input,
  Pagination,
  Spin,
  Form,
  Card,
  Message,
  Empty,
  Space,
  Result,
} from '@arco-design/web-react';
import { getSharedThemes } from '../utils/dataReport';
import { PreviewTheme } from './PreviewTheme';

interface IProps {
  onBack?: () => void;
}

const { Row, Col } = Grid;

function SharedThemeOld(props: IProps) {
  const [loading, setLoading] = useState(false);

  // 页面
  const [sharedThemes, setSharedThemes] = useState([]);
  const [filter, setFilter] = useState({});
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);

  //本地信息
  const [netWorkThemes, setNetWorkThemes] = useState<any[]>([]);

  const reflesh = () => {
    chrome.storage.sync.get(['NetWorkThemes'], function (result) {
      const { NetWorkThemes = [] } = result || {};
      setNetWorkThemes(NetWorkThemes);
    });
  };

  const saveNetWorkTheme = (config) => {
    const target = netWorkThemes.find((item) => item.key === config.key);
    if (target) {
      Message.warning('该主题已经保存到本地');
    } else {
      const list = [...netWorkThemes, config];
      chrome.storage.sync.set({ NetWorkThemes: list }, () => {
        setNetWorkThemes(list);
        Message.success('获取成功');
      });
    }
  };

  useEffect(() => {
    reflesh();
  }, []);

  const getThemes = async () => {
    setLoading(true);
    const { data } =
      (await getSharedThemes({ page, ...filter })) || ({} as any);
    const { list = [], total = 0 } = data?.data || {};
    setSharedThemes(list);
    setTotal(total);
    setLoading(false);
  };

  useEffect(() => {
    getThemes();
  }, [page]);

  return (
    <div style={{ background: '#f4f4f4', height: 'calc(100% - 40px)' }}>
      <Spin loading={loading} style={{ width: '100%' }}>
        <div
          style={{
            margin: 16,
            padding: 16,
            background: 'white',
            boxShadow: '0px 0px 4px 4px #bab8b8',
          }}
        >
          <Form layout="horizontal" onValuesChange={(v, vs) => setFilter(vs)}>
            <Row gutter={16}>
              <Col span={6}>
                <Form.Item
                  label="主题名称"
                  field="label"
                  style={{ marginBottom: 0 }}
                >
                  <Input allowClear></Input>
                </Form.Item>
              </Col>
              <Col span={6}>
                <Form.Item
                  label="主题作者"
                  field="author"
                  style={{ marginBottom: 0 }}
                >
                  <Input allowClear></Input>
                </Form.Item>
              </Col>
              <Col span={6}>
                <Form.Item style={{ marginBottom: 0 }}>
                  <Button type="primary" onClick={() => getThemes()}>
                    搜索
                  </Button>
                </Form.Item>
              </Col>
            </Row>
          </Form>
        </div>

        <div
          style={{
            margin: 16,
            padding: 16,
            background: 'white',
            boxShadow: '0px 0px 4px 4px rgb(212 205 205)',
          }}
        >
          <Space wrap>
            {sharedThemes.map((item: any) => {
              return (
                <Card
                  key={item.key}
                  title={item.label || ''}
                  hoverable
                  extra={
                    <Button
                      type="primary"
                      onClick={() => {
                        saveNetWorkTheme(item);
                      }}
                    >
                      获取
                    </Button>
                  }
                  style={{ width: 360 }}
                >
                  <div
                    style={{
                      height: 260,
                      width: '100%',
                      overflow: 'hidden',
                      position: 'relative',
                    }}
                  >
                    <PreviewTheme
                      theme={item}
                      style={{
                        bottom: -8,
                        left: -5,
                        transform: 'scale(0.55)',
                      }}
                    />
                    {item.author ? (
                      <div
                        style={{ position: 'absolute', bottom: 0, right: 0 }}
                      >
                        作者：{item.author}
                      </div>
                    ) : null}
                  </div>
                </Card>
              );
            })}
          </Space>
          {sharedThemes.length === 0 ? <Empty /> : null}
          <Pagination
            style={{ textAlign: 'center', marginTop: 16 }}
            current={page}
            showTotal
            total={total}
            hideOnSinglePage
            onChange={(v) => setPage(v)}
          />
        </div>
      </Spin>
    </div>
  );
}

function SharedTheme(props: IProps) {
  const { onBack } = props;
  return (
    <div style={{ height: 'calc(100% - 40px)' }}>
      <Result
        status="info"
        title="共享主题库已废弃(服务器过期了)"
        subTitle="请在选项中配置自定义主题使用"
        extra={
          <Button key="back" type="primary" onClick={onBack}>
            自定义主题
          </Button>
        }
      />
    </div>
  );
}

export default SharedTheme;
