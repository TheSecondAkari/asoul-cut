import { useEffect, useState } from 'react';
import {
  Tooltip,
  Form,
  Checkbox,
  Space,
  Image,
  Typography,
  Button,
  Popconfirm,
} from '@arco-design/web-react';
import {
  IconDelete,
  IconEdit,
  IconImage,
  IconQuestionCircle,
  IconShareInternal,
} from '@arco-design/web-react/icon';
import {
  CustomThemes,
  ThemeConfig,
} from '../../pages/Content/modules/partdown/config';
import { PreviewTheme } from '../PreviewTheme';
import UploadThemeModal from './UploadThemeModal';

export const defaultThemeConfig = {
  type: 'auto',
  method: 'match',
  imgKeys: [],
};

const ThemeOptions = Object.keys(ThemeConfig).map((key) => {
  const { QIcon, label } = ThemeConfig[key];
  return {
    key,
    label,
    children: QIcon.map((item: any) => ({
      value: item.key,
      label: item.key,
      src: item.src,
    })),
  };
});

const infoTooltip = (text: string) => (
  <Tooltip content={text}>
    <IconQuestionCircle />
  </Tooltip>
);

const ThemeForm = (props: { type: 'popup' | 'options'; refleshFlag?: any }) => {
  const { type, refleshFlag } = props;
  const [form] = Form.useForm();
  const [themeConfig, setThemeConfig] = useState<any>({ imgKeys: [] });
  const [localThemes, setLocalThemes] = useState<any[]>([]);
  const [netWorkThemes, setNetWorkThemes] = useState<any[]>([]);
  const [uploadVisible, setUploadVisible] = useState(false);
  const [uploadTheme, setUploadTheme] = useState({});

  const reflesh = () => {
    chrome.storage.sync.get(
      ['LocalThemes', 'NetWorkThemes'],
      function (result) {
        const { LocalThemes = [], NetWorkThemes = [] } = result || {};
        setLocalThemes(LocalThemes);
        setNetWorkThemes(NetWorkThemes);
      }
    );
  };

  useEffect(() => {
    reflesh();
  }, [refleshFlag]);

  useEffect(() => {
    chrome.storage.sync.get(['themeConfig'], function (result) {
      const { themeConfig = defaultThemeConfig } = result || {};
      setThemeConfig(themeConfig);
      form.setFieldsValue(themeConfig);
    });
  }, []);

  const deleteLocalTheme = (key: string) => {
    const list = localThemes.filter((obj) => key !== obj.key);
    const newThemeConfig = {
      ...themeConfig,
      imgKeys: (themeConfig?.imgKeys || []).filter((i: string) => i !== key),
    };
    chrome.storage.sync.set(
      {
        LocalThemes: list,
        themeConfig: newThemeConfig,
      },
      () => {
        setLocalThemes(list);
        setThemeConfig(newThemeConfig);
        form.setFieldsValue(newThemeConfig);
      }
    );
  };

  const deleteNetWorkTheme = (key: string) => {
    const list = netWorkThemes.filter((obj) => key !== obj.key);
    const newThemeConfig = {
      ...themeConfig,
      imgKeys: (themeConfig?.imgKeys || []).filter((i: string) => i !== key),
    };
    chrome.storage.sync.set(
      {
        NetWorkThemes: list,
        themeConfig: newThemeConfig,
      },
      () => {
        setNetWorkThemes(list);
        setThemeConfig(newThemeConfig);
        form.setFieldsValue(newThemeConfig);
      }
    );
  };

  const labelUploadedTheme = (key: string) => {
    const list = [...localThemes];
    const target = list.find((obj) => key === obj.key);
    if (target) {
      target.isUpload = true;
      chrome.storage.sync.set({ LocalThemes: list }, () => {
        setLocalThemes(list);
      });
    }
  };

  return (
    <Form
      form={form}
      layout={type === 'popup' ? 'vertical' : undefined}
      labelCol={{ span: 4 }}
      wrapperCol={{ span: 20 }}
      onValuesChange={(_, vs) => {
        chrome.storage.sync.set({ themeConfig: vs });
        setThemeConfig(vs);
      }}
    >
      <Form.Item
        field="imgKeys"
        label={
          <div>
            主题图
            {infoTooltip('不选择，默认全部随机')}
          </div>
        }
      >
        <Checkbox.Group>
          {type === 'popup' ? (
            <Space wrap align="start">
              {ThemeOptions.map((item) => {
                const { key, label, children = [] } = item;
                return (
                  <div key={key} style={{ width: 120, marginTop: 5 }}>
                    <div>{label}</div>
                    {children.map((i: any) => (
                      <Checkbox
                        key={i.value}
                        value={i.value}
                        style={{ marginTop: 6 }}
                      >
                        {i.label}
                        <Tooltip
                          color="rgba(236, 236, 236, 0.44)"
                          content={
                            <Image
                              preview={false}
                              height={160}
                              src={i.src}
                              alt={i.value}
                            />
                          }
                        >
                          <IconImage />
                        </Tooltip>
                      </Checkbox>
                    ))}
                  </div>
                );
              })}
              {CustomThemes.map((group) => {
                const { key, label, list = [] } = group;
                return (
                  <div key={key} style={{ width: 120, marginTop: 5 }}>
                    <div>{label}</div>
                    {list.map((item) => {
                      const { key, label } = item;
                      return (
                        <Checkbox
                          key={key}
                          value={key}
                          style={{ marginTop: 6 }}
                        >
                          <div
                            style={{
                              display: 'inline-flex',
                              width: 75,
                              alignItems: 'center',
                            }}
                          >
                            <Typography.Paragraph
                              style={{ maxWidth: 58, margin: 0 }}
                              ellipsis={{ rows: 1, showTooltip: true }}
                            >
                              {label}
                            </Typography.Paragraph>
                            <Tooltip
                              color="rgba(236, 236, 236, 0.44)"
                              content={
                                <div
                                  style={{
                                    height: 240,
                                    width: 290,
                                    position: 'relative',
                                  }}
                                >
                                  <PreviewTheme
                                    theme={item}
                                    style={{
                                      bottom: -12,
                                      left: -12,
                                      transform: 'scale(0.55)',
                                    }}
                                  />
                                  {item.author ? (
                                    <div
                                      style={{
                                        position: 'absolute',
                                        bottom: 0,
                                        right: 0,
                                        color: 'black',
                                      }}
                                    >
                                      作者：{item.author}
                                    </div>
                                  ) : null}
                                </div>
                              }
                            >
                              <IconImage />
                            </Tooltip>
                          </div>
                        </Checkbox>
                      );
                    })}
                  </div>
                );
              })}
              <div style={{ width: 120, marginTop: 5 }}>
                <div>本地自定义</div>
                {localThemes.map((i: any) => (
                  <Checkbox key={i.key} value={i.key} style={{ marginTop: 6 }}>
                    <div
                      style={{ display: 'inline-flex', alignItems: 'center' }}
                    >
                      <Typography.Paragraph
                        style={{ maxWidth: 58, margin: 0 }}
                        ellipsis={{ rows: 1, showTooltip: true }}
                      >
                        {i.label}
                      </Typography.Paragraph>

                      <Tooltip
                        color="rgba(236, 236, 236, 0.44)"
                        content={
                          <div
                            style={{
                              height: 240,
                              width: 290,
                            }}
                          >
                            <PreviewTheme
                              theme={i}
                              style={{
                                bottom: -12,
                                left: -12,
                                transform: 'scale(0.55)',
                              }}
                            />
                          </div>
                        }
                      >
                        <IconImage />
                      </Tooltip>
                    </div>
                  </Checkbox>
                ))}
                <div
                  style={{
                    cursor: 'pointer',
                    color: '#3491FA',
                  }}
                  onClick={() => {
                    chrome.tabs.create({
                      url: chrome.runtime.getURL('./options.html?tab=create'),
                    });
                  }}
                >
                  自定义配置
                  <IconEdit />
                </div>
              </div>
              {/* 共享主题废弃了 */}
              {/* <div style={{ width: 120, marginTop: 5, display: 'none' }}>
                <div>共享主题引入</div>
                {netWorkThemes.map((i: any) => (
                  <Checkbox key={i.key} value={i.key} style={{ marginTop: 6 }}>
                    <div
                      style={{ display: 'inline-flex', alignItems: 'center' }}
                    >
                      <Typography.Paragraph
                        style={{ maxWidth: 58, margin: 0 }}
                        ellipsis={{ rows: 1, showTooltip: true }}
                      >
                        {i.label}
                      </Typography.Paragraph>

                      <Tooltip
                        color="rgba(236, 236, 236, 0.44)"
                        content={
                          <div
                            style={{
                              height: 240,
                              width: 290,
                            }}
                          >
                            <PreviewTheme
                              theme={i}
                              style={{
                                bottom: -12,
                                left: -12,
                                transform: 'scale(0.55)',
                              }}
                            />
                          </div>
                        }
                      >
                        <IconImage />
                      </Tooltip>
                    </div>
                  </Checkbox>
                ))}
                {!netWorkThemes.length ? (
                  <span
                    style={{
                      cursor: 'pointer',
                      color: '#3491FA',
                    }}
                    onClick={() => {
                      chrome.tabs.create({
                        url: chrome.runtime.getURL('./options.html?tab=shared'),
                      });
                    }}
                  >
                    获取共享主题
                  </span>
                ) : null}
              </div> */}
            </Space>
          ) : (
            <>
              {ThemeOptions.map((item) => {
                const { key, label, children = [] } = item;
                return (
                  <div key={key} style={{ marginTop: 5 }}>
                    <div>{label}</div>
                    {children.map((i: any) => (
                      <Checkbox
                        key={i.value}
                        value={i.value}
                        style={{ marginTop: 6 }}
                      >
                        {({ checked }) => {
                          return (
                            <Space
                              align="start"
                              className={`custom-checkbox-card ${
                                checked ? 'custom-checkbox-card-checked' : ''
                              }`}
                            >
                              <div className="custom-checkbox-card-mask">
                                <div className="custom-checkbox-card-mask-dot"></div>
                              </div>
                              <div>
                                <div className="custom-checkbox-card-title">
                                  {' '}
                                  {i.label}
                                </div>
                                <Typography.Text type="secondary">
                                  <Image
                                    preview={false}
                                    height={200}
                                    src={i.src}
                                    alt={i.value}
                                  />
                                </Typography.Text>
                              </div>
                            </Space>
                          );
                        }}
                      </Checkbox>
                    ))}
                  </div>
                );
              })}
              {CustomThemes.map((group) => {
                const { key, label, list = [] } = group;
                return (
                  <div key={key} style={{ marginTop: 5 }}>
                    <div>{label}</div>
                    {list.map((i) => (
                      <Checkbox
                        key={i.key}
                        value={i.key}
                        style={{ marginTop: 6 }}
                      >
                        {({ checked }) => {
                          return (
                            <Space
                              align="start"
                              className={`custom-checkbox-card ${
                                checked ? 'custom-checkbox-card-checked' : ''
                              }`}
                            >
                              <div className="custom-checkbox-card-mask">
                                <div className="custom-checkbox-card-mask-dot"></div>
                              </div>
                              <div>
                                <div className="custom-checkbox-card-title">
                                  {' '}
                                  <Typography.Paragraph
                                    style={{ maxWidth: 120, margin: 0 }}
                                    ellipsis={{ rows: 1, showTooltip: true }}
                                  >
                                    {i.label}
                                  </Typography.Paragraph>
                                  <div
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      e.preventDefault();
                                    }}
                                  ></div>
                                </div>
                                <Typography.Text type="secondary">
                                  <div
                                    style={{
                                      height: 240,
                                      width: 290,
                                      position: 'relative',
                                    }}
                                  >
                                    <PreviewTheme
                                      theme={i}
                                      style={{
                                        bottom: -8,
                                        left: -25,
                                        transform: 'scale(0.55)',
                                      }}
                                    />
                                    {i.author ? (
                                      <div
                                        style={{
                                          position: 'absolute',
                                          bottom: 0,
                                          right: 0,
                                        }}
                                      >
                                        作者：{i.author}
                                      </div>
                                    ) : null}
                                  </div>
                                </Typography.Text>
                              </div>
                            </Space>
                          );
                        }}
                      </Checkbox>
                    ))}
                  </div>
                );
              })}
              <div style={{ marginTop: 5 }}>
                <div>本地自定义</div>
                {localThemes.map((i: any) => (
                  <Checkbox key={i.key} value={i.key} style={{ marginTop: 6 }}>
                    {({ checked }) => {
                      return (
                        <Space
                          align="start"
                          className={`custom-checkbox-card ${
                            checked ? 'custom-checkbox-card-checked' : ''
                          }`}
                        >
                          <div className="custom-checkbox-card-mask">
                            <div className="custom-checkbox-card-mask-dot"></div>
                          </div>
                          <div>
                            <div className="custom-checkbox-card-title">
                              {' '}
                              <Typography.Paragraph
                                style={{ maxWidth: 120, margin: 0 }}
                                ellipsis={{ rows: 1, showTooltip: true }}
                              >
                                {i.label}
                              </Typography.Paragraph>
                              <div
                                onClick={(e) => {
                                  e.stopPropagation();
                                  e.preventDefault();
                                }}
                              >
                                <Space
                                  style={{
                                    position: 'absolute',
                                    zIndex: 5,
                                    right: 8,
                                    bottom: 8,
                                  }}
                                >
                                  {!i.isUpload ? (
                                    <Button
                                      icon={<IconShareInternal />}
                                      type="text"
                                      size="small"
                                      onClick={() => {
                                        setUploadTheme(i);
                                        setUploadVisible(true);
                                      }}
                                    />
                                  ) : null}
                                  <Popconfirm
                                    title="确认删除该主题吗?"
                                    style={{ width: 180 }}
                                    getPopupContainer={(node) =>
                                      node.parentNode as any
                                    }
                                    onOk={(e) => {
                                      deleteLocalTheme(i.key);
                                    }}
                                    okButtonProps={{ status: 'danger' }}
                                  >
                                    <Button
                                      icon={<IconDelete />}
                                      type="text"
                                      size="small"
                                    />
                                  </Popconfirm>
                                </Space>
                              </div>
                            </div>
                            <Typography.Text type="secondary">
                              <div style={{ height: 240, width: 290 }}>
                                <PreviewTheme
                                  theme={i}
                                  style={{
                                    bottom: -8,
                                    left: -25,
                                    transform: 'scale(0.55)',
                                  }}
                                />
                              </div>
                            </Typography.Text>
                          </div>
                        </Space>
                      );
                    }}
                  </Checkbox>
                ))}
              </div>
              {/* <div style={{ marginTop: 5 }}>
                <div>共享主题引入</div>
                {netWorkThemes.map((i: any) => (
                  <Checkbox key={i.key} value={i.key} style={{ marginTop: 6 }}>
                    {({ checked }) => {
                      return (
                        <Space
                          align="start"
                          className={`custom-checkbox-card ${checked ? 'custom-checkbox-card-checked' : ''
                            }`}
                        >
                          <div className="custom-checkbox-card-mask">
                            <div className="custom-checkbox-card-mask-dot"></div>
                          </div>
                          <div>
                            <div className="custom-checkbox-card-title">
                              {' '}
                              <Typography.Paragraph
                                style={{ maxWidth: 120, margin: 0 }}
                                ellipsis={{ rows: 1, showTooltip: true }}
                              >
                                {i.label}
                              </Typography.Paragraph>
                              <div
                                onClick={(e) => {
                                  e.stopPropagation();
                                  e.preventDefault();
                                }}
                              >
                                <Space
                                  style={{
                                    position: 'absolute',
                                    zIndex: 5,
                                    right: 8,
                                    bottom: 8,
                                  }}
                                >
                                  <Popconfirm
                                    title="确认删除该主题吗?"
                                    style={{ width: 180 }}
                                    getPopupContainer={(node) =>
                                      node.parentNode as any
                                    }
                                    onOk={(e) => {
                                      deleteNetWorkTheme(i.key);
                                    }}
                                    okButtonProps={{ status: 'danger' }}
                                  >
                                    <Button
                                      icon={<IconDelete />}
                                      type="text"
                                      size="small"
                                    />
                                  </Popconfirm>
                                </Space>
                              </div>
                            </div>
                            <Typography.Text type="secondary">
                              <div style={{ height: 240, width: 290 }}>
                                <PreviewTheme
                                  theme={i}
                                  style={{
                                    bottom: -8,
                                    left: -25,
                                    transform: 'scale(0.55)',
                                  }}
                                />
                              </div>
                            </Typography.Text>
                          </div>
                        </Space>
                      );
                    }}
                  </Checkbox>
                ))}
              </div> */}
            </>
          )}
        </Checkbox.Group>
      </Form.Item>
      <UploadThemeModal
        visible={uploadVisible}
        themeConfig={uploadTheme}
        success={(theme) => {
          theme?.key && labelUploadedTheme(theme.key.slice(7));
          setUploadVisible(false);
        }}
        close={() => {
          setUploadVisible(false);
        }}
      />
    </Form>
  );
};

export default ThemeForm;
